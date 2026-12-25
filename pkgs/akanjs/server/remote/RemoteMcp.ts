import { MCP_FAILURE_META, McpWire, type McpWireAnswer, type McpWireRequest } from "akanjs/common";
import { MCP_UI_EXTENSION, MCP_UI_MIME_TYPE } from "../../signal/mcp/mcpProtocol";
import { clipRemoteText, RemoteError } from "./remoteError";
import type { RemoteFetch, RemoteRequest } from "./RemoteFetch";

export interface RemoteMcpTool {
  name: string;
  description?: string;
  inputSchema?: Record<string, unknown>;
  annotations?: { readOnlyHint?: boolean; destructiveHint?: boolean };
  _meta?: Record<string, unknown>;
}

export interface RemoteMcpContent {
  type?: string;
  text?: string;
  /** An image's bytes in base64, and its type in `mimeType`. */
  data?: string;
  mimeType?: string;
  resource?: { uri?: string; mimeType?: string; text?: string };
}

export interface RemoteMcpCallResult {
  content: RemoteMcpContent[];
  structuredContent?: Record<string, unknown>;
  _meta?: Record<string, unknown>;
  isError: boolean;
  /** What the server named the failure by: `_meta["akanjs/failure"].code`, or a JSON-RPC error's `data.code`. */
  code?: string;
}

export interface RemoteMcpOptions {
  clientName?: string;
  /** Per answer; a view's document is far larger than a tool result. */
  maxBytes?: number;
  signal?: AbortSignal;
}

type RemoteCallLimits = Pick<RemoteRequest, "maxBytes" | "timeoutMs">;

// Streamable HTTP, request and answer only. One instance serves one run of calls under one token.
export class RemoteMcp {
  static readonly protocolVersion = McpWire.protocolVersion;
  /** A ceiling on a server that never stops paging; 20 pages is 2,000 tools at an akan server's page size. */
  static readonly maxToolPages = 20;

  readonly #fetcher: RemoteFetch;
  readonly #url: string;
  readonly #token: string | null;
  readonly #options: RemoteMcpOptions;
  #nextId = 0;
  #sessionId: string | undefined;
  #ready: Promise<void> | null = null;

  constructor(fetcher: RemoteFetch, url: string, token: string | null, options: RemoteMcpOptions = {}) {
    this.#fetcher = fetcher;
    this.#url = url;
    this.#token = token;
    this.#options = options;
  }

  /** Every page: `tools/list` pages by `nextCursor`, and one page silently drops the tail. */
  async listTools(): Promise<RemoteMcpTool[]> {
    await this.#initialized();
    const tools: RemoteMcpTool[] = [];
    let cursor: string | undefined;
    for (let page = 0; page < RemoteMcp.maxToolPages; page += 1) {
      const result = RemoteMcp.#resultOf(await this.#call("tools/list", cursor ? { cursor } : {}));
      const listed = Array.isArray(result.tools) ? (result.tools as unknown[]) : [];
      tools.push(...listed.filter(RemoteMcp.#isTool));
      const next = result.nextCursor;
      //? Handing back the cursor it was given is a server that would page forever.
      if (typeof next !== "string" || !next || next === cursor) return tools;
      cursor = next;
    }
    return tools;
  }

  async callTool(
    name: string,
    args: Record<string, unknown>,
    meta?: Record<string, unknown>,
  ): Promise<RemoteMcpCallResult> {
    await this.#initialized().catch((error: unknown) => {
      throw error instanceof RemoteError
        ? new RemoteError(error.code, error.message, { ...error.data, unsent: true })
        : error;
    });
    const params = { name, arguments: args, ...(meta ? { _meta: meta } : {}) };
    const answer = await this.#call("tools/call", params, { timeoutMs: this.#fetcher.callTimeoutMs });
    if (answer.error)
      return {
        content: [{ type: "text", text: RemoteMcp.#messageOf(answer, "The call failed.") }],
        isError: true,
        ...McpWire.coded(McpWire.record(answer.error)?.data),
      };
    const result = answer.result ?? {};
    const isError = result.isError === true;
    const own = McpWire.record(result._meta);
    return {
      content: Array.isArray(result.content) ? (result.content as unknown[]).filter(RemoteMcp.#isRecord) : [],
      ...(McpWire.record(result.structuredContent)
        ? { structuredContent: McpWire.record(result.structuredContent) }
        : {}),
      ...(own ? { _meta: own } : {}),
      isError,
      ...(isError ? McpWire.coded(own?.[MCP_FAILURE_META]) : {}),
    };
  }

  async readResource(
    uri: string,
    maxBytes?: number,
  ): Promise<{ uri?: string; mimeType?: string; text?: string; _meta?: unknown }[]> {
    await this.#initialized();
    const result = RemoteMcp.#resultOf(await this.#call("resources/read", { uri }, { maxBytes }));
    return Array.isArray(result.contents) ? (result.contents as unknown[]).filter(RemoteMcp.#isRecord) : [];
  }

  /** The text a model reads: text blocks as they are, anything else named by its type. */
  static textOf(content: readonly RemoteMcpContent[]): string {
    return content
      .map((part) => (part.type === "text" ? (part.text ?? "") : `[${part.type ?? "content"} not shown]`))
      .join("\n");
  }

  //? Stateless servers (an akan one) need no handshake; one that keeps a session refuses every call without it.
  #initialized(): Promise<void> {
    this.#ready ??= this.#call(
      "initialize",
      McpWire.initializeParams(this.#options.clientName ?? "akan", {
        extensions: { [MCP_UI_EXTENSION]: { mimeTypes: [MCP_UI_MIME_TYPE] } },
      }),
    )
      .then(async (answer) => {
        if (answer.error)
          throw new RemoteError("remoteProtocol", RemoteMcp.#messageOf(answer, "initialize was refused."));
        await this.#post(McpWire.notification("notifications/initialized"));
      })
      .catch((error: unknown) => {
        this.#ready = null;
        throw error;
      });
    return this.#ready;
  }

  async #call(method: string, params: unknown, limits?: RemoteCallLimits): Promise<McpWireAnswer> {
    this.#nextId += 1;
    return await this.#post(McpWire.request(this.#nextId, method, params), limits);
  }

  async #post(body: McpWireRequest, { maxBytes, timeoutMs }: RemoteCallLimits = {}): Promise<McpWireAnswer> {
    const { status, headers, text } = await this.#fetcher.send(this.#url, {
      method: "POST",
      headers: McpWire.headers({
        token: this.#token,
        ...(this.#sessionId ? { sessionId: this.#sessionId } : {}),
      }),
      body: JSON.stringify(body),
      ...(this.#options.signal ? { signal: this.#options.signal } : {}),
      maxBytes: maxBytes ?? this.#options.maxBytes,
      timeoutMs,
    });
    //? Thrown, not returned as a JSON-RPC error: a 401's body says nothing, and discovery starts from its header.
    if (status === 401)
      throw new RemoteError("remoteUnauthorized", "The remote server asks for a sign-in.", {
        challenge: headers.get("www-authenticate") ?? "",
        status,
      });
    this.#sessionId = headers.get("mcp-session-id") ?? this.#sessionId;
    if (!text.trim()) {
      if (status >= 400) throw new RemoteError("remoteProtocol", `The remote server answered ${status}.`, { status });
      return {};
    }
    if (body.id === undefined) return {};
    const answer = McpWire.answerOf(text, headers.get("content-type"), body.id);
    if (!answer)
      throw new RemoteError("remoteProtocol", `The remote server answered ${status} with no answer to the request.`, {
        status,
      });
    return answer;
  }

  static #resultOf(answer: McpWireAnswer): Record<string, unknown> {
    if (answer.error) throw new RemoteError("remoteProtocol", RemoteMcp.#messageOf(answer, "The request was refused."));
    return McpWire.record(answer.result) ?? {};
  }

  static #messageOf(answer: McpWireAnswer, fallback: string): string {
    const message = McpWire.record(answer.error)?.message;
    return typeof message === "string" && message ? clipRemoteText(message) : fallback;
  }

  static #isTool(value: unknown): value is RemoteMcpTool {
    const name = McpWire.record(value)?.name;
    return typeof name === "string" && !!name;
  }

  static #isRecord(value: unknown): value is Record<string, unknown> {
    return !!McpWire.record(value);
  }
}
