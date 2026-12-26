import { join } from "node:path";
import type { AnySchema, ErrorObject, ValidateFunction } from "ajv";
import Ajv from "ajv";
import Ajv2020 from "ajv/dist/2020";
import {
  MCP_LEGACY_PRIOR_VERSION,
  MCP_LEGACY_VERSION,
  MCP_META_PROTOCOL_VERSION,
  MCP_MODERN_VERSION,
  MCP_SUPPORTED_VERSIONS,
  type McpProtocolVersion,
} from "../../signal/mcp";

type Message = Record<string, unknown>;
type PostRoutes = Record<string, Record<string, (req: Request) => Promise<Response>>>;

//? `mcpSchema.<revision>.fixture.json` is `schema/<revision>/schema.json` of github.com/modelcontextprotocol/modelcontextprotocol
//? as of 2bbace557bbf (2026-11-24), changed in its white space alone; Apache-2.0, its older parts MIT.
export class McpSchemaCheck {
  static readonly #results: Record<string, string> = {
    initialize: "InitializeResult",
    ping: "EmptyResult",
    "server/discover": "DiscoverResult",
    "tools/list": "ListToolsResult",
    "tools/call": "CallToolResult",
    "resources/list": "ListResourcesResult",
    "resources/templates/list": "ListResourceTemplatesResult",
    "resources/read": "ReadResourceResult",
    "prompts/list": "ListPromptsResult",
    "prompts/get": "GetPromptResult",
  };
  static readonly #notifications: Record<string, string> = {
    "notifications/progress": "ProgressNotification",
    "notifications/tools/list_changed": "ToolListChangedNotification",
  };
  static readonly #legacy: readonly McpProtocolVersion[] = [MCP_LEGACY_VERSION, MCP_LEGACY_PRIOR_VERSION];

  static async load(): Promise<McpSchemaCheck> {
    const read = async (version: McpProtocolVersion) =>
      [
        version,
        (await Bun.file(join(import.meta.dir, `mcpSchema.${version}.fixture.json`)).json()) as AnySchema,
      ] as const;
    return new McpSchemaCheck(new Map(await Promise.all(MCP_SUPPORTED_VERSIONS.map(read))));
  }

  readonly #ajv = new Map<McpProtocolVersion, Ajv>();
  /** What each tool listed so far says its result is. */
  readonly #outputs = new Map<string, AnySchema | undefined>();
  /** Answers compared so far, by revision. */
  readonly checked = new Map<McpProtocolVersion, number>();

  constructor(schemas: ReadonlyMap<McpProtocolVersion, AnySchema>) {
    for (const [version, schema] of schemas) {
      const options = { strict: false, allErrors: true, validateFormats: false };
      const ajv = version === MCP_LEGACY_PRIOR_VERSION ? new Ajv(options) : new Ajv2020(options);
      this.#ajv.set(version, ajv.addSchema(schema, version));
    }
  }

  /** The same routes, whose POST throws for an answer the revision's schema, or the tool's own, does not admit. */
  routes(routes: PostRoutes): PostRoutes {
    return Object.fromEntries(
      Object.entries(routes).map(([path, handlers]) => {
        const post = handlers.POST;
        if (!post) return [path, handlers];
        const POST = async (req: Request) => {
          const asked = (await req.clone().json()) as Message;
          const res = await post(req);
          const violations = await this.#violations(asked, res.clone());
          if (violations.length) throw new Error(`${String(asked.method)} breaks MCP:\n${violations.join("\n")}`);
          return res;
        };
        return [path, { ...handlers, POST }];
      }),
    );
  }

  async #violations(asked: Message, res: Response): Promise<string[]> {
    const messages = await McpSchemaCheck.#messagesOf(res);
    const meta = (asked.params as Message | undefined)?._meta as Message | undefined;
    const isModern = !!meta && MCP_META_PROTOCOL_VERSION in meta;
    const versions: readonly McpProtocolVersion[] = isModern ? [MCP_MODERN_VERSION] : McpSchemaCheck.#legacy;
    //? A legacy answer is the same bytes whichever of the two was negotiated, so it has to pass both.
    return messages.flatMap((message) => versions.flatMap((version) => this.#against(version, asked, message)));
  }

  #against(version: McpProtocolVersion, asked: Message, message: Message): string[] {
    this.checked.set(version, (this.checked.get(version) ?? 0) + 1);
    const isPrior = version === MCP_LEGACY_PRIOR_VERSION;
    if (typeof message.method === "string") {
      const definition = McpSchemaCheck.#notifications[message.method];
      return definition ? this.#errors(version, definition, message) : [`${message.method} is no known notification`];
    }
    if ("error" in message) return this.#errors(version, isPrior ? "JSONRPCError" : "JSONRPCErrorResponse", message);
    const definition = McpSchemaCheck.#results[String(asked.method)];
    if (!definition) return [`no result is defined for ${String(asked.method)}`];
    return [
      ...this.#againstTool(asked, message.result as Message),
      ...this.#errors(version, isPrior ? "JSONRPCResponse" : "JSONRPCResultResponse", message),
      ...this.#errors(version, definition, message.result),
    ];
  }

  #againstTool(asked: Message, result: Message): string[] {
    if (asked.method === "tools/list")
      for (const tool of result.tools as { name: string; outputSchema?: AnySchema }[])
        this.#outputs.set(tool.name, tool.outputSchema);
    const name = (asked.params as Message | undefined)?.name;
    const schema = asked.method === "tools/call" ? this.#outputs.get(String(name)) : undefined;
    //? A router with `outputSchema: "none"` may answer after one that published a schema for the tool.
    if (!schema || result.structuredContent === undefined) return [];
    const ajv = new Ajv2020({ strict: false, allErrors: true, validateFormats: false });
    if (ajv.validate(schema, result.structuredContent)) return [];
    return [`${String(name)} breaks its outputSchema: ${ajv.errorsText()}`];
  }

  #errors(version: McpProtocolVersion, definition: string, value: unknown): string[] {
    const container = version === MCP_LEGACY_PRIOR_VERSION ? "definitions" : "$defs";
    const validate = this.#ajv.get(version)?.getSchema(`${version}#/${container}/${definition}`) as
      | ValidateFunction
      | undefined;
    if (!validate) return [`${version} defines no ${definition}`];
    if (validate(value)) return [];
    return (validate.errors ?? []).map(
      ({ instancePath, message }: ErrorObject) => `${version} ${definition}${instancePath}: ${message}`,
    );
  }

  //? A refusal below MCP (a 401 challenge, a 403) is no JSON-RPC message, and no revision's schema describes it.
  static async #messagesOf(res: Response): Promise<Message[]> {
    const type = res.headers.get("content-type") ?? "";
    const text = await res.text();
    const parsed = type.includes("text/event-stream")
      ? text.split("\n").flatMap((line) => (line.startsWith("data: ") ? [JSON.parse(line.slice(6)) as Message] : []))
      : type.includes("application/json")
        ? [JSON.parse(text) as Message]
        : [];
    return parsed.filter((message) => message.jsonrpc === "2.0");
  }
}
