import { Logger, MCP_FAILURE_META, McpWire, type McpWireAnswer, type McpWireRequest } from "akanjs/common";
import {
  MCP_META_CLIENT_CAPABILITIES,
  MCP_META_CLIENT_INFO,
  MCP_META_PROTOCOL_VERSION,
  MCP_MODERN_VERSION,
  MCP_SUPPORTED_VERSIONS,
  MCP_UI_EXTENSION,
  MCP_UI_MIME_TYPE,
  McpErrorCode,
} from "../../signal/mcp/mcpProtocol";
import { clipRemoteText, RemoteError } from "./remoteError";
import type { RemoteFetch, RemoteRequest } from "./RemoteFetch";
import { RemoteMcpHeaders, type RemoteMcpParam } from "./RemoteMcpHeaders";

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

interface RemoteCallOptions extends Pick<RemoteRequest, "maxBytes" | "timeoutMs"> {
  version?: string;
  headers?: Record<string, string>;
}

// Streamable HTTP, request and answer only. One instance serves one run of calls under one token.
export class RemoteMcp {
  static readonly protocolVersion = McpWire.protocolVersion;
  /** A ceiling on a server that never stops paging; 20 pages is 2,000 tools at an akan server's page size. */
  static readonly maxToolPages = 20;
  static readonly #logger = new Logger("RemoteMcp");
  static readonly #capabilities = { extensions: { [MCP_UI_EXTENSION]: { mimeTypes: [MCP_UI_MIME_TYPE] } } };

  readonly #fetcher: RemoteFetch;
  readonly #url: string;
  readonly #token: string | null;
  readonly #options: RemoteMcpOptions;
  readonly #params = new Map<string, readonly RemoteMcpParam[]>();
  #nextId = 0;
  #version: string = McpWire.protocolVersion;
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
    const leftOut: string[] = [];
    let cursor: string | undefined;
    for (let page = 0; page < RemoteMcp.maxToolPages; page += 1) {
      const result = RemoteMcp.#resultOf(await this.#call("tools/list", cursor ? { cursor } : {}));
      const listed = Array.isArray(result.tools) ? (result.tools as unknown[]) : [];
      for (const tool of listed.filter(RemoteMcp.#isTool))
        if (this.#takes(tool)) tools.push(tool);
        else leftOut.push(tool.name);
      const next = result.nextCursor;
      //? Handing back the cursor it was given is a server that would page forever.
      if (typeof next !== "string" || !next || next === cursor) break;
      cursor = next;
    }
    if (leftOut.length) RemoteMcp.#logger.warn(RemoteMcp.#leftOutLine(leftOut));
    return tools;
  }

  async callTool(
    name: string,
    args: Record<string, unknown>,
    meta?: Record<string, unknown>,
  ): Promise<RemoteMcpCallResult> {
    await this.#initialized().catch(RemoteMcp.#unsent);
    const params = { name, arguments: args, ...(meta ? { _meta: meta } : {}) };
    const send = () =>
      this.#call("tools/call", params, {
        timeoutMs: this.#fetcher.callTimeoutMs,
        headers: RemoteMcpHeaders.ofArguments(this.#params.get(name) ?? [], args),
      });
    let answer = await send();
    //? Refused before it ran, for a mark this client had not read or has read too long ago: a listing tells which.
    if (this.#isModern && McpWire.record(answer.error)?.code === McpErrorCode.headerMismatch) {
      await this.listTools().catch(RemoteMcp.#unsent);
      answer = await send();
    }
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

  get #isModern(): boolean {
    return this.#version === MCP_MODERN_VERSION;
  }

  #initialized(): Promise<void> {
    this.#ready ??= this.#handshake()
      .catch(async (error: unknown) => {
        if (!(error instanceof RemoteError) || error.code !== "remoteProtocol") throw error;
        await this.#discover(error);
      })
      .catch((error: unknown) => {
        this.#ready = null;
        throw error;
      });
    return this.#ready;
  }

  //? Stateless servers (an akan one) need no handshake; one that keeps a session refuses every call without it.
  async #handshake(): Promise<void> {
    const params = McpWire.initializeParams(this.#options.clientName ?? "akan", RemoteMcp.#capabilities);
    const answer = await this.#call("initialize", params);
    if (answer.error) throw new RemoteError("remoteProtocol", RemoteMcp.#messageOf(answer, "initialize was refused."));
    const agreed = answer.result?.protocolVersion;
    if (typeof agreed === "string" && /^\d{4}-\d{2}-\d{2}$/.test(agreed) && agreed < MCP_MODERN_VERSION)
      this.#version = agreed;
    await this.#post(McpWire.notification("notifications/initialized"));
  }

  //? Second, though the revisions from `2026-07-28` on have no `initialize`: a server that takes it is asked nothing new.
  async #discover(refusal: RemoteError): Promise<void> {
    const answer = await this.#call("server/discover", {}, { version: MCP_MODERN_VERSION }).catch((error: unknown) => {
      if (error instanceof RemoteError && error.code === "remoteUnauthorized") throw error;
      return null;
    });
    const spoken = answer?.result?.supportedVersions ?? McpWire.record(McpWire.record(answer?.error)?.data)?.supported;
    if (!Array.isArray(spoken) || !spoken.length) throw refusal;
    if (answer?.result && spoken.includes(MCP_MODERN_VERSION)) {
      this.#version = MCP_MODERN_VERSION;
      this.#sessionId = undefined;
      return;
    }
    if (MCP_SUPPORTED_VERSIONS.some((version) => spoken.includes(version))) throw refusal;
    const named = clipRemoteText(spoken.filter((version) => typeof version === "string").join(", "));
    throw new RemoteError("remoteProtocol", `The remote server speaks MCP ${named} alone, which this app does not.`);
  }

  async #call(
    method: string,
    params: Record<string, unknown>,
    options: RemoteCallOptions = {},
  ): Promise<McpWireAnswer> {
    this.#nextId += 1;
    const version = options.version ?? this.#version;
    if (version !== MCP_MODERN_VERSION)
      return await this.#post(McpWire.request(this.#nextId, method, params), { ...options, headers: undefined });
    const request = McpWire.request(this.#nextId, method, {
      ...params,
      _meta: {
        ...McpWire.record(params._meta),
        [MCP_META_PROTOCOL_VERSION]: version,
        [MCP_META_CLIENT_INFO]: { name: this.#options.clientName ?? "akan", version: "1" },
        [MCP_META_CLIENT_CAPABILITIES]: RemoteMcp.#capabilities,
      },
    });
    const headers = { ...options.headers, ...RemoteMcpHeaders.ofRequest(method, params) };
    const answer = await this.#post(request, { ...options, headers });
    const kind = answer.result?.resultType ?? "complete";
    if (kind === "complete") return answer;
    const message = `The remote server answered with "${clipRemoteText(String(kind), 40)}", which this app does not take.`;
    throw new RemoteError("remoteProtocol", message);
  }

  #takes(tool: RemoteMcpTool): boolean {
    if (!this.#isModern) return true;
    const params = RemoteMcpHeaders.paramsOf(tool.inputSchema);
    if (params) this.#params.set(tool.name, params);
    return !!params;
  }

  static #leftOutLine(names: readonly string[]): string {
    const named = names.slice(0, 5).map((name) => JSON.stringify(clipRemoteText(name, 80)));
    const more = names.length > named.length ? ` and ${names.length - named.length} more` : "";
    return `Left out tools of a remote, their x-mcp-header marks broken or too many: ${named.join(", ")}${more}.`;
  }

  async #post(
    body: McpWireRequest,
    { maxBytes, timeoutMs, version = this.#version, headers: extra }: RemoteCallOptions = {},
  ): Promise<McpWireAnswer> {
    const { status, headers, text } = await this.#fetcher.send(this.#url, {
      method: "POST",
      headers: McpWire.headers({
        token: this.#token,
        version,
        ...(extra ? { extra } : {}),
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

  static #unsent(this: void, error: unknown): never {
    if (!(error instanceof RemoteError)) throw error;
    throw new RemoteError(error.code, error.message, { ...error.data, unsent: true });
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
