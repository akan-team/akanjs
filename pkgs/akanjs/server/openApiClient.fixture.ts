import type { OpenApiDocument } from "../signal/openapi";

type Json = Record<string, unknown>;
interface Operation {
  operationId: string;
  servers?: { url: string }[];
  parameters: { name: string; in: "path" | "query"; required: boolean; schema: Json }[];
  requestBody?: { required: boolean; content: Record<string, { schema: Json }> };
  responses: Record<string, { content?: Record<string, { schema: Json }> }>;
}
export interface OpenApiCall {
  path?: Json;
  query?: Json;
  body?: Json;
}
export interface OpenApiAnswer {
  url: string;
  status: number;
  contentType: string;
  data: unknown;
  /** What the document says of this answer and the answer does not keep to. */
  mismatches: string[];
}

const isRecord = (value: unknown): value is Json =>
  typeof value === "object" && value !== null && !Array.isArray(value) && !(value instanceof Blob);
const annotations = new Set(["description", "contentMediaType", "contentSchema", "x-akan-enum", "$ref"]);

/**
 * Calls a server as the document at `documentUrl` says and knows nothing else of Akan: OpenAPI 3.1's defaults for
 * servers, parameter styles and form parts, and JSON Schema for what may be sent and what must come back.
 */
export class OpenApiClient {
  readonly #documentUrl: string;
  readonly document: OpenApiDocument;

  constructor(documentUrl: string, document: OpenApiDocument) {
    this.#documentUrl = documentUrl;
    this.document = document;
  }

  static async load(documentUrl: string) {
    const document = (await (await fetch(documentUrl)).json()) as OpenApiDocument;
    return new OpenApiClient(documentUrl, document);
  }

  get operations() {
    return Object.entries(this.document.paths).flatMap(([path, item]) =>
      Object.entries(item).map(([method, operation]) => ({
        path,
        method: method.toUpperCase(),
        operation: operation as unknown as Operation,
      })),
    );
  }

  /** What the document says is wrong with a call, before it is sent. */
  refusals(operationId: string, { path = {}, query = {}, body }: OpenApiCall): string[] {
    const { operation } = this.#find(operationId);
    const given = { path, query };
    const parameters = operation.parameters.flatMap(({ name, in: place, required, schema }) => {
      const value = given[place][name];
      if (value === undefined) return required ? [`${place}.${name} is required`] : [];
      return this.mismatches(schema, value, `${place}.${name}`);
    });
    const content = Object.values(operation.requestBody?.content ?? {})[0];
    if (!content) return body === undefined ? parameters : [...parameters, "body is not taken"];
    return [...parameters, ...this.mismatches(content.schema, body ?? {}, "body")];
  }

  async call(operationId: string, call: OpenApiCall = {}): Promise<OpenApiAnswer> {
    const { path, method, operation } = this.#find(operationId);
    const search = new URLSearchParams(
      operation.parameters
        .filter((parameter) => parameter.in === "query")
        .flatMap((parameter) =>
          //? The default style of a query parameter is `form` with `explode`, which gives an object a key per property.
          OpenApiClient.#form(parameter.name, call.query?.[parameter.name]),
        ),
    );
    const server = operation.servers?.[0]?.url ?? this.document.servers?.[0]?.url ?? "/";
    const base = new URL(server, this.#documentUrl).href.replace(/\/$/, "");
    const filled = path.replace(/\{(\w+)\}/g, (_, name: string) => encodeURIComponent(String(call.path?.[name])));
    const url = `${base}${filled}${search.size ? `?${search}` : ""}`;
    const response = await fetch(url, { method, ...OpenApiClient.#body(operation, call.body) });
    return { url, ...(await this.#read(operation, response)) };
  }

  static #form(name: string, value: unknown): [string, string][] {
    if (value === undefined || value === null) return [];
    if (Array.isArray(value)) return value.map((item) => [name, String(item)]);
    if (isRecord(value)) return Object.entries(value).map(([key, item]) => [key, String(item)]);
    return [[name, String(value)]];
  }

  static #body(operation: Operation, body: Json | undefined): RequestInit {
    const mediaType = Object.keys(operation.requestBody?.content ?? {})[0];
    if (!mediaType || body === undefined) return {};
    if (mediaType === "application/json") return { headers: { "content-type": mediaType }, body: JSON.stringify(body) };
    const form = new FormData();
    for (const [name, value] of Object.entries(body))
      for (const part of Array.isArray(value) ? value : [value])
        if (part instanceof Blob) form.append(name, part);
        else if (isRecord(part)) form.append(name, new Blob([JSON.stringify(part)], { type: "application/json" }));
        else form.append(name, String(part));
    return { body: form };
  }

  async #read(operation: Operation, response: Response) {
    const contentType = response.headers.get("content-type")?.split(";")[0] ?? "";
    const content = operation.responses[String(response.status)]?.content ?? {};
    const documented = content[contentType];
    const data = contentType === "application/json" ? await response.json() : await response.bytes();
    const mismatches = documented
      ? contentType === "application/json"
        ? this.mismatches(documented.schema, data, "answer")
        : []
      : [`answer ${response.status} is ${contentType}, documented as ${Object.keys(content).join() || "nothing"}`];
    return { status: response.status, contentType, data, mismatches };
  }

  #find(operationId: string) {
    const found = this.operations.find(({ operation }) => operation.operationId === operationId);
    if (!found) throw new Error(`No operation ${operationId} in the document`);
    return found;
  }

  resolve(ref: string): Json {
    const found = ref
      .replace("#/", "")
      .split("/")
      .reduce<unknown>((at, key) => (at as Json | undefined)?.[key], this.document);
    if (!isRecord(found)) throw new Error(`${ref} points at nothing`);
    return found;
  }

  mismatches(schema: Json, value: unknown, at: string): string[] {
    const found: string[] =
      typeof schema.$ref === "string" ? this.mismatches(this.resolve(schema.$ref), value, at) : [];
    for (const [keyword, expected] of Object.entries(schema)) {
      if (annotations.has(keyword)) continue;
      found.push(...this.#keyword(keyword, expected, schema, value).map((reason) => `${at}${reason}`));
    }
    if (isRecord(value) && isRecord(schema.properties))
      for (const [key, property] of Object.entries(schema.properties))
        if (key in value) found.push(...this.mismatches(property as Json, value[key], `${at}.${key}`));
    if (Array.isArray(value) && isRecord(schema.items))
      for (const [idx, item] of value.entries()) found.push(...this.mismatches(schema.items, item, `${at}.${idx}`));
    for (const part of (schema.allOf as Json[] | undefined) ?? []) found.push(...this.mismatches(part, value, at));
    return found;
  }

  #keyword(keyword: string, expected: unknown, schema: Json, value: unknown): string[] {
    const text = typeof value === "string" ? value : null;
    const number = typeof value === "number" ? value : null;
    switch (keyword) {
      case "properties":
      case "items":
      case "allOf":
        return [];
      case "type":
        return [expected].flat().some((type) => OpenApiClient.#is(type as string, value)) ? [] : [` is no ${expected}`];
      case "anyOf":
        return (expected as Json[]).some((part) => this.mismatches(part, value, "").length === 0)
          ? []
          : [` fits none of ${(expected as Json[]).map((part) => JSON.stringify(part)).join(" or ")}`];
      case "enum":
        return (expected as unknown[]).includes(value) ? [] : [` is none of ${expected}`];
      case "required":
        return isRecord(value)
          ? (expected as string[]).filter((key) => !(key in value)).map((key) => `.${key} is required`)
          : [];
      case "additionalProperties": {
        if (!isRecord(value)) return [];
        const known = Object.keys((schema.properties as Json | undefined) ?? {});
        const others = Object.keys(value).filter((key) => !known.includes(key));
        if (expected === false) return others.map((key) => `.${key} is not documented`);
        return isRecord(expected) ? others.flatMap((key) => this.mismatches(expected, value[key], `.${key}`)) : [];
      }
      case "pattern":
        return text === null || new RegExp(expected as string).test(text) ? [] : [` does not match ${expected}`];
      case "format":
        if (expected === "binary") return value instanceof Blob ? [] : [" is no file"];
        if (expected === "date-time") return Number.isNaN(Date.parse(text ?? "")) ? [" is no date-time"] : [];
        return [];
      case "contentEncoding":
        return text !== null && Buffer.from(text, "base64").toString("base64") === text ? [] : [` is no ${expected}`];
      case "minLength":
        return text === null || text.length >= (expected as number) ? [] : [` is shorter than ${expected}`];
      case "minimum":
        return number === null || number >= (expected as number) ? [] : [` is below ${expected}`];
      case "maximum":
        return number === null || number <= (expected as number) ? [] : [` is above ${expected}`];
      default:
        throw new Error(`This client does not know the schema keyword "${keyword}"`);
    }
  }

  static #is(type: string, value: unknown): boolean {
    if (type === "null") return value === null;
    if (type === "array") return Array.isArray(value);
    if (type === "object") return isRecord(value);
    if (type === "integer") return Number.isInteger(value);
    //? `format: binary` types a file as a string.
    if (type === "string") return typeof value === "string" || value instanceof Blob;
    return typeof value === type;
  }
}
