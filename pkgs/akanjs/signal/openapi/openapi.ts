import { crudEndpointsOf } from "akanjs/common";
import { FetchClient, GeneratedEndpoints } from "akanjs/fetch";
import type { JsonSchema, JsonSchemaBuilder } from "../schema";
import type { EndpointErrors, SerializedArg, SerializedEndpoint, SerializedSignal } from "../types";
import { ComponentSchemas } from "./componentSchemas";

type OpenApiParameter = Record<string, unknown>;
type OpenApiOperation = Record<string, unknown>;
type OpenApiPathItem = Record<string, OpenApiOperation>;

/** @internal */
export interface OpenApiDocumentOptions {
  title?: string;
  version?: string;
  servers?: { url: string; description?: string }[];
  /** Where an endpoint declared `globalPrefix: false` is mounted, beside the prefix `servers` ends with. */
  rootServers?: { url: string; description?: string }[];
  description?: string;
  resolveDescription?: (key: string) => string | undefined;
  excludeSignals?: string[];
  includeNonStandardPaths?: boolean;
}

/** @internal */
export interface OpenApiDocument {
  openapi: "3.1.0";
  info: {
    title: string;
    version: string;
    description?: string;
  };
  servers?: { url: string; description?: string }[];
  paths: Record<string, OpenApiPathItem>;
  components: {
    schemas: Record<string, JsonSchema>;
    securitySchemes?: Record<string, JsonSchema>;
  };
}

// `pubsub` and `message` have no HTTP surface to describe.
const httpMethods = {
  query: "get",
  mutation: "post",
} as const;

//? A form field is text, and the server reads these as they are; it JSON-parses every other type.
const formTextTypes = new Set(["String", "ID", "Int", "Float", "Boolean", "Date"]);

// The wire shape every error answers with; `error` is the dictionary key, which `Err.fromJSON` restores the class from.
const akanErrorSchema: JsonSchema = {
  type: "object",
  properties: {
    error: { type: "string", description: "The dictionary error key, <module>.error.<key>." },
    statusCode: { type: "integer" },
    data: { type: "object", additionalProperties: true, description: "The values the message interpolates." },
    details: {},
    path: { type: "string" },
    traceId: {
      type: "string",
      description: "The request's id, as its x-request-id header and its log records carry it.",
    },
    timestamp: { type: "string", format: "date-time" },
  },
  required: ["error", "statusCode"],
};

/** @internal */
export const createOpenApiDocument = (
  serializedSignal: Record<string, SerializedSignal>,
  options: OpenApiDocumentOptions = {},
): OpenApiDocument => {
  const paths: Record<string, OpenApiPathItem> = {};
  const models = new ComponentSchemas();
  const excludeSignals = new Set(options.excludeSignals ?? ["base"]);
  let hasProtectedOperation = false;
  let declaresErrors = false;

  for (const [refName, signal] of Object.entries(serializedSignal)) {
    if (excludeSignals.has(refName)) continue;
    for (const [endpointKey, endpoint] of collectRestEndpoints(refName, signal)) {
      const declaredMethod = httpMethods[endpoint.type as keyof typeof httpMethods];
      if (!declaredMethod) continue;
      const method = endpoint.type === "mutation" ? (endpoint.method?.toLowerCase() ?? declaredMethod) : declaredMethod;

      const path = toOpenApiPath(FetchClient.makeHttpUrl(endpointKey, endpoint, signal.prefix, new Map()));
      if (!options.includeNonStandardPaths && isNonStandardOpenApiPath(path)) continue;
      const operation = createOperation(refName, endpointKey, endpoint, options, models);
      if (operation.security) hasProtectedOperation = true;
      if (endpoint.errors) declaresErrors = true;
      paths[path] ??= {};
      paths[path][method] = operation;
    }
  }

  return {
    openapi: "3.1.0",
    info: {
      title: options.title ?? "Akan API",
      version: options.version ?? "0.0.0",
      ...(options.description ? { description: options.description } : {}),
    },
    ...(options.servers?.length ? { servers: options.servers } : {}),
    paths,
    components: {
      schemas: {
        ...models.settle(),
        ...(declaresErrors ? { AkanError: akanErrorSchema } : {}),
      },
      ...(hasProtectedOperation
        ? {
            securitySchemes: {
              bearerAuth: {
                type: "http",
                scheme: "bearer",
                bearerFormat: "JWT",
              },
            },
          }
        : {}),
    },
  };
};

/** The same document under another address, without describing the app anew. */
export const addressOpenApiDocument = (
  document: OpenApiDocument,
  { servers, rootServers }: Required<Pick<OpenApiDocumentOptions, "servers" | "rootServers">>,
): OpenApiDocument => ({
  ...document,
  servers,
  paths: mapValues(document.paths, (item) =>
    mapValues(item, (operation) => (operation.servers ? { ...operation, servers: rootServers } : operation)),
  ),
});

const mapValues = <Value>(record: Record<string, Value>, map: (value: Value) => Value): Record<string, Value> =>
  Object.fromEntries(Object.entries(record).map(([key, value]) => [key, map(value)]));

// On OpenAPI's copy alone: on the shared one, MCP and the in-page agent would print it in each tool's description.
const missingIdErrors: EndpointErrors = { 404: ["base.error.documentNotFound"] };

const collectRestEndpoints = (refName: string, signal: SerializedSignal): [string, SerializedEndpoint][] => {
  const byIdKeys = new Set(
    crudEndpointsOf(refName)
      .filter(({ args }) => args.some((arg) => arg.of === "id"))
      .map(({ key }) => key),
  );
  const baseEndpointEntries = Object.entries(GeneratedEndpoints.crud(refName, signal)).map(
    ([key, endpoint]): [string, SerializedEndpoint] => [
      key,
      byIdKeys.has(key) ? { ...endpoint, errors: missingIdErrors } : endpoint,
    ],
  );
  const sliceEndpointEntries = signal.slice
    ? Object.entries(signal.slice).flatMap(([suffix, slice]) =>
        Object.entries(GeneratedEndpoints.slice(refName, suffix, slice)),
      )
    : [];
  return [...baseEndpointEntries, ...sliceEndpointEntries, ...Object.entries(signal.endpoint)].filter(
    ([, endpoint]) => endpoint.type in httpMethods,
  );
};

const createOperation = (
  refName: string,
  endpointKey: string,
  endpoint: SerializedEndpoint,
  options: OpenApiDocumentOptions,
  models: ComponentSchemas,
): OpenApiOperation => {
  const { paramArgs, searchArgs, bodyArgs, uploadArgs } = FetchClient.classifyHttpArgs(endpoint.args);
  const description = options.resolveDescription?.(`${refName}.signal.${endpointKey}.desc`);
  const guards = getProtectedGuards(endpoint.guards);
  return {
    tags: [refName],
    operationId: endpointKey,
    summary: options.resolveDescription?.(`${refName}.signal.${endpointKey}`) ?? endpointKey,
    ...(description ? { description } : {}),
    ...(endpoint.globalPrefix === false && options.rootServers?.length ? { servers: options.rootServers } : {}),
    parameters: models.request([
      ...paramArgs.map((arg) => createParameter(refName, endpointKey, arg, "path", options, models)),
      ...searchArgs.map((arg) => createParameter(refName, endpointKey, arg, "query", options, models)),
    ]),
    ...(bodyArgs.length || uploadArgs.length
      ? { requestBody: models.request(createRequestBody(bodyArgs, uploadArgs, models)) }
      : {}),
    responses: {
      "200": {
        description: "Successful response",
        content: models.response(createResponseContent(endpoint, models)),
      },
      ...createErrorResponses(endpoint, options),
      default: {
        description: "Error response",
      },
    },
    ...(guards.length ? { security: [{ bearerAuth: [] }], "x-akan-guards": guards } : {}),
    "x-akan-signal": refName,
    "x-akan-endpoint-type": endpoint.type,
  };
};

const createErrorResponses = (endpoint: SerializedEndpoint, options: OpenApiDocumentOptions) =>
  Object.fromEntries(
    (Object.entries(endpoint.errors ?? {}) as [string, EndpointErrors[number]][]).map(([status, keys]) => [
      status,
      {
        description: keys
          .map((key) => {
            const message = options.resolveDescription?.(key);
            return message ? `${key}: ${message}` : key;
          })
          .join("\n"),
        content: {
          "application/json": {
            schema: {
              allOf: [
                { $ref: "#/components/schemas/AkanError" },
                { type: "object", properties: { error: { type: "string", enum: [...keys] } } },
              ],
            },
          },
        },
      },
    ]),
  );

const createParameter = (
  refName: string,
  endpointKey: string,
  arg: SerializedArg,
  location: "path" | "query",
  options: OpenApiDocumentOptions,
  { schema }: ComponentSchemas,
): OpenApiParameter => ({
  name: arg.name,
  in: location,
  required: location === "path",
  schema: createParameterSchema(arg, schema),
  ...(arg.example !== undefined ? { example: arg.example } : {}),
  ...(options.resolveDescription?.(`${refName}.signal.${endpointKey}.arg.${arg.name}.desc`)
    ? { description: options.resolveDescription(`${refName}.signal.${endpointKey}.arg.${arg.name}.desc`) }
    : {}),
});

//? OpenAPI's own `content: { "application/json": … }` says the same, but a generator may skip it, as @hey-api/openapi-ts
//? does, and write an object as `args[a]=1`, which the server reads as no argument at all. A string is sent as it is.
const jsonText = (contentSchema: JsonSchema): JsonSchema => ({
  type: "string",
  contentMediaType: "application/json",
  ...(Object.keys(contentSchema).length ? { contentSchema } : {}),
  description: "The value as JSON text.",
});

const createParameterSchema = (arg: SerializedArg, schema: JsonSchemaBuilder): JsonSchema => {
  const { refName, modelType, arrDepth = 0 } = arg;
  if (refName !== "Any" && !modelType && arrDepth < 2) return schema.arg(arg);
  const text = jsonText(schema.arg({ ...arg, nullable: false, arrDepth: Math.max(0, arrDepth - 1) }));
  return arrDepth ? { type: "array", items: text } : text;
};

const createRequestBody = (bodyArgs: SerializedArg[], uploadArgs: SerializedArg[], { schema }: ComponentSchemas) => {
  const required = [...bodyArgs, ...uploadArgs].filter((arg) => !arg.nullable).map((arg) => arg.name);
  const bodySchema = {
    type: "object",
    properties: Object.fromEntries(
      [...bodyArgs, ...uploadArgs].map((arg) => [
        arg.name,
        uploadArgs.includes(arg)
          ? schema.upload(arg)
          : uploadArgs.length && (arg.arrDepth || !formTextTypes.has(arg.refName))
            ? jsonText(schema.arg(arg))
            : schema.arg(arg),
      ]),
    ),
    ...(required.length ? { required } : {}),
  };
  return {
    required: required.length > 0,
    content: {
      [uploadArgs.length ? "multipart/form-data" : "application/json"]: {
        schema: bodySchema,
      },
    },
  };
};

const createResponseContent = (endpoint: SerializedEndpoint, { schema }: ComponentSchemas) =>
  isBinaryResponseEndpoint(endpoint)
    ? {
        "application/octet-stream": {
          schema: { type: "string", format: "binary" },
        },
      }
    : {
        "application/json": {
          schema: schema.returns(endpoint.returns),
        },
      };

const getProtectedGuards = (guards?: string[]) =>
  (guards ?? []).filter((guard) => guard !== "None" && guard !== "Public");

const isBinaryResponseEndpoint = (endpoint: SerializedEndpoint) =>
  endpoint.returns.refName === "Upload" ||
  endpoint.returns.refName === "ByteStream" ||
  (endpoint.returns.refName === "Any" &&
    Boolean(endpoint.path?.includes("*") || endpoint.path?.toLowerCase().includes("blob")));

const toOpenApiPath = (path: string) => {
  const normalizedPath = path.startsWith("/") ? path : `/${path}`;
  return normalizedPath.replace(/:([A-Za-z0-9_]+)/g, "{$1}");
};

const isNonStandardOpenApiPath = (path: string) => path.includes("*");
