import { MCP_FAILURE_META, McpWire, type McpWireRequest } from "akanjs/common";
import type { CodeAgentMcpServerRef } from "../wire";

export interface McpToolInfo {
  name: string;
  description?: string;
  inputSchema: { type: "object"; properties: Record<string, unknown>; required?: string[] };
}

export interface McpResourceInfo {
  uri: string;
  name: string;
  description?: string;
  mimeType?: string;
}

export interface McpPromptInfo {
  name: string;
  description?: string;
  arguments?: Array<{ name: string; description?: string; required?: boolean }>;
}

interface JsonRpcResponse {
  id?: number;
  method?: string;
  result?: {
    tools?: McpToolInfo[];
    resources?: McpResourceInfo[];
    contents?: Array<{ uri?: string; text?: string; blob?: string; mimeType?: string }>;
    prompts?: McpPromptInfo[];
    messages?: Array<{ role?: string; content?: unknown }>;
    nextCursor?: string;
    content?: unknown;
    isError?: boolean;
    _meta?: Record<string, unknown>;
  };
  error?: { code: number; message: string; data?: unknown };
}

export interface McpToolCallResult {
  text: string;
  isError: boolean;
  /** What the server named the failure by: `_meta["akanjs/failure"].code`, or a JSON-RPC error's `data.code`. */
  code?: string;
}

// Its own class: a 401 is fixed by signing in, and calling it "unavailable" sends someone to debug a working server.
export class McpUnauthorized extends Error {
  /** The `WWW-Authenticate` value, which names the resource metadata discovery starts from. */
  readonly challenge: string;

  constructor(name: string, challenge: string) {
    super(`MCP server "${name}" requires authentication`);
    this.name = "McpUnauthorized";
    this.challenge = challenge;
  }
}

export class McpClient {
  /** A ceiling on a server that never stops paging; 50 pages is 5,000 tools at the usual page size. */
  static readonly maxToolPages = 50;
  static readonly clientName = "akan-code";

  readonly ref: CodeAgentMcpServerRef;
  #proc: Bun.Subprocess<"pipe", "pipe", "ignore"> | undefined;
  #nextId = 0;
  #buffer = "";
  readonly #pending = new Map<number, (response: JsonRpcResponse) => void>();
  #sessionId: string | undefined;
  readonly #token: string | undefined;
  onToolsChanged?: () => void;

  constructor(ref: CodeAgentMcpServerRef, token?: string) {
    this.ref = ref;
    this.#token = token;
  }

  async connect() {
    if (this.ref.transport === "stdio") this.#spawn();
    const initialize = await this.#call("initialize", McpWire.initializeParams(McpClient.clientName));
    if (initialize.error) throw new Error(initialize.error.message);
    await this.#notify("notifications/initialized");
    return this;
  }

  /** Every page: `tools/list` pages by `nextCursor` (an akan server at 100), and one page silently drops the tail. */
  async listTools(): Promise<McpToolInfo[]> {
    return await this.#paged("tools/list", (result) => result.tools, true);
  }

  async callTool(name: string, args: Record<string, unknown>): Promise<McpToolCallResult> {
    const response = await this.#call("tools/call", { name, arguments: args });
    if (response.error) return { text: response.error.message, isError: true, ...McpWire.coded(response.error.data) };
    const isError = !!response.result?.isError;
    const failure = isError ? response.result?._meta?.[MCP_FAILURE_META] : undefined;
    return { text: McpClient.#renderContent(response.result?.content), isError, ...McpWire.coded(failure) };
  }

  async listResources(): Promise<McpResourceInfo[]> {
    return await this.#paged("resources/list", (result) => result.resources, false);
  }

  async readResource(uri: string): Promise<string> {
    const response = await this.#call("resources/read", { uri });
    if (response.error) throw new Error(response.error.message);
    const contents = response.result?.contents ?? [];
    return contents.map((item) => item.text ?? (item.blob ? `[binary ${item.mimeType ?? ""}]` : "")).join("\n");
  }

  async listPrompts(): Promise<McpPromptInfo[]> {
    return await this.#paged("prompts/list", (result) => result.prompts, false);
  }

  async getPrompt(name: string, args: Record<string, string> = {}): Promise<string> {
    const response = await this.#call("prompts/get", { name, arguments: args });
    if (response.error) throw new Error(response.error.message);
    const messages = response.result?.messages ?? [];
    return messages
      .map((msg) => {
        const rendered =
          typeof msg.content === "string"
            ? msg.content
            : msg.content && typeof msg.content === "object" && "text" in msg.content
              ? String((msg.content as { text?: unknown }).text ?? "")
              : McpClient.#renderContent(msg.content);
        return `${msg.role ?? "user"}: ${rendered}`;
      })
      .join("\n\n");
  }

  async #paged<T>(
    method: string,
    pick: (result: NonNullable<JsonRpcResponse["result"]>) => T[] | undefined,
    strict: boolean,
  ): Promise<T[]> {
    const items: T[] = [];
    let cursor: string | undefined;
    for (let page = 0; page < McpClient.maxToolPages; page += 1) {
      const response = await this.#call(method, cursor ? { cursor } : {});
      if (response.error) {
        if (strict) throw new Error(response.error.message);
        return items;
      }
      items.push(...((response.result && pick(response.result)) ?? []));
      const next = response.result?.nextCursor;
      // Handing back the cursor it was given is a server that would page forever; so is one that cycles.
      if (!next || next === cursor) return items;
      cursor = next;
    }
    return items;
  }

  close() {
    this.#proc?.kill();
    this.#proc = undefined;
    for (const resolve of this.#pending.values()) resolve({ error: { code: -1, message: "MCP server closed" } });
    this.#pending.clear();
  }

  #spawn() {
    if (!this.ref.command) throw new Error(`MCP server "${this.ref.name}" declares no command`);
    this.#proc = Bun.spawn([this.ref.command, ...(this.ref.args ?? [])], {
      stdin: "pipe",
      stdout: "pipe",
      stderr: "ignore",
      env: { ...process.env, ...this.ref.env },
    });
    void this.#readStdout();
  }

  async #readStdout() {
    const decoder = new TextDecoder();
    for await (const chunk of this.#proc?.stdout ?? []) {
      this.#buffer += decoder.decode(chunk as Uint8Array, { stream: true });
      let index = this.#buffer.indexOf("\n");
      while (index >= 0) {
        const line = this.#buffer.slice(0, index).trim();
        this.#buffer = this.#buffer.slice(index + 1);
        if (line) this.#receive(line);
        index = this.#buffer.indexOf("\n");
      }
    }
  }

  #receive(line: string) {
    try {
      const message = JSON.parse(line) as JsonRpcResponse;
      if (message.method === "notifications/tools/list_changed") {
        this.onToolsChanged?.();
        return;
      }
      if (typeof message.id !== "number") return;
      this.#pending.get(message.id)?.(message);
      this.#pending.delete(message.id);
    } catch {
      // A server that writes anything but JSON-RPC on stdout is misbehaving; dropping the line keeps us alive.
    }
  }

  async #call(method: string, params: unknown): Promise<JsonRpcResponse> {
    this.#nextId += 1;
    const id = this.#nextId;
    const request = McpWire.request(id, method, params);
    if (this.ref.transport === "http") return await this.#post(request);
    this.#proc?.stdin.write(`${JSON.stringify(request)}\n`);
    return await new Promise<JsonRpcResponse>((resolve) => {
      this.#pending.set(id, resolve);
      setTimeout(() => {
        if (!this.#pending.delete(id)) return;
        resolve({ error: { code: -2, message: `MCP server "${this.ref.name}" timed out on ${method}` } });
      }, 30_000);
    });
  }

  async #notify(method: string) {
    const request = McpWire.notification(method);
    if (this.ref.transport === "http") await this.#post(request);
    else this.#proc?.stdin.write(`${JSON.stringify(request)}\n`);
  }

  async #post(body: McpWireRequest): Promise<JsonRpcResponse> {
    if (!this.ref.url) throw new Error(`MCP server "${this.ref.name}" declares no url`);
    const response = await fetch(this.ref.url, {
      method: "POST",
      headers: McpWire.headers({
        ...(this.ref.headers ? { extra: this.ref.headers } : {}),
        ...(this.#token ? { token: this.#token } : {}),
        ...(this.#sessionId ? { sessionId: this.#sessionId } : {}),
      }),
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(30_000),
    });
    // Thrown, not returned as a JSON-RPC error: a 401's body says nothing, and the caller needs its header.
    if (response.status === 401)
      throw new McpUnauthorized(this.ref.name, response.headers.get("www-authenticate") ?? "");
    this.#sessionId = response.headers.get("mcp-session-id") ?? this.#sessionId;
    const text = await response.text();
    if (body.id === undefined || (!text.trim() && response.ok)) return {};
    const answer = McpWire.answerOf(text, response.headers.get("content-type"), body.id);
    if (!answer)
      throw new Error(`MCP server "${this.ref.name}" answered ${response.status} with no answer to the request`);
    return answer as JsonRpcResponse;
  }

  static #renderContent(content: unknown) {
    if (!Array.isArray(content)) return typeof content === "string" ? content : JSON.stringify(content ?? null);
    return content
      .map((part: { type?: string; text?: string }) =>
        part.type === "text" ? (part.text ?? "") : JSON.stringify(part),
      )
      .join("\n");
  }
}
