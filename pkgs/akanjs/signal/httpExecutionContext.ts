import { Any, Binary, type Cls, Float, ID, Int, PrimitiveRegistry, Upload } from "akanjs/base";
import { serialize } from "akanjs/constant";
import { admitUpload, deserializeArg } from "./argDeserializer";
import { CrossSiteGuard } from "./CrossSiteGuard";
import type { ArgInfo, EndpointInfo } from "./endpointInfo";
import { Exception } from "./exception";
import { JsonAnswer } from "./jsonAnswer";

type RuntimeRecord = Record<string, unknown>;

export class HttpExecutionContext<Appended = unknown> {
  req: Bun.BunRequest & Appended;
  res = Response;
  #url: URL | null = null;
  params: RuntimeRecord = {};
  searchParams: RuntimeRecord = {};
  body: RuntimeRecord = {};
  constructor(req: Bun.BunRequest) {
    this.req = req as Bun.BunRequest & Appended;
  }
  get url() {
    if (!this.#url) this.#url = new URL(this.req.url);
    return this.#url;
  }
  static readonly #withoutEmptyText = new Set<unknown>([Int, Float, Boolean, Date]);
  /** Whether an empty text is a value of this type. Where it is none, it is how a form sends a box left empty. */
  static #holdsEmptyText({ argRef, enum: choice }: ArgInfo): boolean {
    if (choice) return new Set<unknown>(choice.values).has("");
    return PrimitiveRegistry.has(argRef as Cls) && !HttpExecutionContext.#withoutEmptyText.has(argRef);
  }
  /** The read side of `HttpClient.makeUrl`: a value with a structure is JSON, and a list is one text an item. */
  static #searchValue(arg: ArgInfo, raw: string | string[] | null): unknown {
    const { name, argRef, arrDepth } = arg;
    const isEmpty = raw === "" || (Array.isArray(raw) && raw.length === 1 && raw[0] === "");
    if (isEmpty && (argRef === Any || !HttpExecutionContext.#holdsEmptyText(arg))) return arrDepth ? [] : null;
    if (raw === null || (argRef !== Any && arrDepth < 2 && PrimitiveRegistry.has(argRef as Cls))) return raw;
    if (!Array.isArray(raw)) return HttpExecutionContext.#parseJson(name, raw);
    const items = raw.map((text) => HttpExecutionContext.#parseJson(name, text));
    const isWhole = items.length === 1 && Array.isArray(items[0]) && !raw[0]?.startsWith(" ");
    return isWhole ? items[0] : items;
  }
  static #parseJson(name: string, text: string): unknown {
    try {
      return JSON.parse(text);
    } catch {
      throw new Exception.BadRequest(`Invalid JSON in "${name}"`);
    }
  }
  async getArgs(endpointInfo: EndpointInfo): Promise<unknown[]> {
    const raw = await this.readArgs(endpointInfo);
    return endpointInfo.args.map((arg, idx) => this.parseArg(arg, raw[idx]));
  }
  defersBody(endpointInfo: EndpointInfo): boolean {
    return endpointInfo.type === "mutation" && endpointInfo.args.some((arg) => arg.type === "body") && !!this.req.body;
  }
  /** Each argument as the request carries it; `parseArg` turns one into its declared type. */
  async readArgs(endpointInfo: EndpointInfo, { body = true }: { body?: boolean } = {}): Promise<unknown[]> {
    if (endpointInfo.args.length === 0) return [];
    this.params = this.req.params;
    const hasBodyArgs = endpointInfo.args.some((arg) => arg.type === "body");
    const hasUploadArgs = hasBodyArgs && endpointInfo.args.some((arg) => arg.type === "body" && arg.argRef === Upload);
    if (body && endpointInfo.type === "mutation" && hasBodyArgs && this.req.body) {
      if (hasUploadArgs) {
        const formData = await this.req.formData().catch(() => {
          throw new Exception.BadRequest("The request body is not a whole multipart form");
        });
        //? Prototype-free: a field named `__proto__` would otherwise swap the record's prototype, not add a key.
        this.body = Object.create(null) as RuntimeRecord;
        //? A form has no part to name an empty list with, so the client's `[]` arrives as nothing at all.
        for (const { name, argRef, arrDepth, option } of endpointInfo.args)
          if (argRef === Upload && arrDepth && !option?.nullable) this.body[name] = [];
        for (const [key, value] of formData.entries()) {
          const argInfo = endpointInfo.args.find((arg) => arg.name === key && arg.type === "body");
          if (argInfo && argInfo.argRef === Upload) {
            if (argInfo.arrDepth > 0) {
              const values = Array.isArray(this.body[key]) ? this.body[key] : [];
              values.push(value);
              this.body[key] = values;
            } else this.body[key] = value;
          } else {
            this.body[key] = argInfo ? HttpExecutionContext.#multipartValue(argInfo, value as string) : value;
          }
        }
      } else {
        CrossSiteGuard.assertJsonBody(this.req.headers.get("content-type"));
        const body: unknown = await this.req.json().catch(() => {
          throw new Exception.BadRequest("The request body is not JSON");
        });
        if (!body || typeof body !== "object" || Array.isArray(body))
          throw new Exception.BadRequest("A JSON body is an object of the endpoint's body arguments");
        this.body = body as RuntimeRecord;
      }
    }

    return endpointInfo.args.map((arg) => {
      switch (arg.type) {
        case "param":
          return this.params[arg.name];
        case "body":
          return Object.hasOwn(this.body, arg.name) ? this.body[arg.name] : undefined;
        case "search":
          return arg.arrDepth ? this.url.searchParams.getAll(arg.name) : this.url.searchParams.get(arg.name);
        default:
          return undefined;
      }
    });
  }
  //? A multipart field is text: the client sends a String or ID argument as it is and every other value as JSON, so a
  //? Date arrives as `"2026-…Z"` with its quotes. Parsed back unless the argument is a plain string, which a JSON parse
  //? could turn into a number; text that is not JSON (an enum value, an older client's) stays as it came.
  static #multipartValue(arg: ArgInfo, text: string): unknown {
    if (text === "" && (arg.arrDepth || !HttpExecutionContext.#holdsEmptyText(arg))) return null;
    if (arg.arrDepth === 0 && (arg.argRef === String || arg.argRef === ID)) return text;
    try {
      return JSON.parse(text) as unknown;
    } catch {
      return text;
    }
  }
  parseArg(arg: ArgInfo, raw: unknown): unknown {
    switch (arg.type) {
      case "param":
        return deserializeArg(arg, raw);
      case "body":
        return arg.argRef === Upload ? admitUpload(arg, raw) : deserializeArg(arg, raw);
      case "search": {
        const result = deserializeArg(arg, HttpExecutionContext.#searchValue(arg, raw as string | string[] | null));
        this.searchParams[arg.name] = result;
        return result;
      }
      default:
        return undefined;
    }
  }
  makeResponse(result: unknown, endpointInfo: EndpointInfo) {
    if (result instanceof Response) return result;
    const wire = HttpExecutionContext.wireOf(result, endpointInfo);
    return this.res === Response ? JsonAnswer.of(wire) : this.res.json(wire);
  }
  static wireOf(result: unknown, endpointInfo: EndpointInfo): unknown {
    if (endpointInfo.returns.arrDepth === 0 && PrimitiveRegistry.has(endpointInfo.returns.returnRef as Cls)) {
      // A JSON body carries Binary as base64, which the client's `Binary` parser turns back into bytes.
      if (endpointInfo.returns.returnRef === Binary && result instanceof Uint8Array)
        return Binary.serializeValue(result);
      return result;
    }
    return serialize(endpointInfo.returns.returnRef, endpointInfo.returns.arrDepth, result, "object", {
      nullable: endpointInfo.returns.nullable,
    });
  }
}
