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
  static readonly requestMs = 30_000;
  /** A tool may build or drive a browser for minutes; a server's `timeout` in `mcp.json` replaces this. */
  static readonly toolCallMs = 600_000;
  static readonly #lastWordsMs = 500;
  static readonly #lastWordsChars = 1_000;

  readonly ref: CodeAgentMcpServerRef;
  #proc: Bun.Subprocess<"pipe", "pipe", "pipe"> | undefined;
  #ended: string | undefined;
  #stderr = "";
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
    try {
      const initialize = await this.#call("initialize", McpWire.initializeParams(McpClient.clientName));
      if (initialize.error) throw new Error(initialize.error.message);
      await this.#notify("notifications/initialized");
      return this;
    } catch (error) {
      this.close();
      throw error;
    }
  }

  /** Every page: `tools/list` pages by `nextCursor` (an akan server at 100), and one page silently drops the tail. */
  async listTools(): Promise<McpToolInfo[]> {
    return await this.#paged("tools/list", (result) => result.tools, true);
  }

  async callTool(name: string, args: Record<string, unknown>, signal?: AbortSignal): Promise<McpToolCallResult> {
    const ms = this.ref.timeout ?? McpClient.toolCallMs;
    const response = await this.#call("tools/call", { name, arguments: args }, { ms, signal });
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
    const proc = this.#proc;
    this.#proc = undefined;
    proc?.kill();
    this.#end("MCP server closed");
  }

  #end(reason: string) {
    this.#ended ??= reason;
    for (const resolve of this.#pending.values()) resolve({ error: { code: -1, message: this.#ended } });
    this.#pending.clear();
  }

  #spawn() {
    if (!this.ref.command) throw new Error(`MCP server "${this.ref.name}" declares no command`);
    const proc = Bun.spawn([this.ref.command, ...(this.ref.args ?? [])], {
      stdin: "pipe",
      stdout: "pipe",
      stderr: "pipe",
      env: { ...process.env, ...this.ref.env },
    });
    this.#proc = proc;
    void this.#watch(proc, Promise.allSettled([this.#readStdout(), this.#readStderr(proc.stderr)]));
  }

  // Its last answer and its reason are still in the pipes when it exits, and a child it left behind keeps them open.
  async #watch(proc: Bun.Subprocess<"pipe", "pipe", "pipe">, read: Promise<unknown>) {
    const code = await proc.exited;
    await Promise.race([read, Bun.sleep(McpClient.#lastWordsMs)]);
    if (this.#proc !== proc) return;
    const how = proc.signalCode ? `was ended by ${proc.signalCode}` : `exited with code ${code}`;
    this.#end([`MCP server "${this.ref.name}" ${how}`, this.#lastWords()].filter(Boolean).join(": "));
  }

  async #readStderr(stderr: ReadableStream<Uint8Array>) {
    const decoder = new TextDecoder();
    for await (const chunk of stderr)
      this.#stderr = (this.#stderr + decoder.decode(chunk, { stream: true })).slice(-McpClient.#lastWordsChars * 4);
  }

  // The model reads this too, and a server's keys are given in its `env`.
  #lastWords() {
    const secrets = Object.values(this.ref.env ?? {}).filter((value) => value.length >= 8);
    const told = secrets.reduce((text, secret) => text.replaceAll(secret, "***"), Bun.stripANSI(this.#stderr));
    return told
      .split("\n")
      .filter((line) => line.trim() && !/^\s+at /.test(line))
      .join("\n")
      .slice(-McpClient.#lastWordsChars);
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

  async #call(
    method: string,
    params: unknown,
    { ms = McpClient.requestMs, signal }: { ms?: number; signal?: AbortSignal | undefined } = {},
  ): Promise<JsonRpcResponse> {
    if (this.ref.transport === "stdio" && this.#ended) return { error: { code: -1, message: this.#ended } };
    if (signal?.aborted) return { error: { code: -2, message: `${method} was stopped before it was sent` } };
    this.#nextId += 1;
    const id = this.#nextId;
    const request = McpWire.request(id, method, params);
    const { promise, resolve } = Promise.withResolvers<JsonRpcResponse>();
    const dropped = new AbortController();
    const giveUp = (what: string) => {
      resolve({ error: { code: -2, message: `MCP server "${this.ref.name}" ${what} ${method}` } });
      dropped.abort();
      //? The protocol lets a client cancel any request but `initialize`.
      if (method !== "initialize")
        void this.#notify("notifications/cancelled", { requestId: id, reason: what }).catch(() => {});
    };
    const onAbort = () => giveUp("was told to stop");
    const timer = setTimeout(() => giveUp("timed out on"), ms);
    signal?.addEventListener("abort", onAbort, { once: true });
    try {
      if (this.ref.transport === "http") return await Promise.race([this.#post(request, dropped.signal), promise]);
      this.#pending.set(id, resolve);
      void this.#tell(request);
      return await promise;
    } finally {
      clearTimeout(timer);
      signal?.removeEventListener("abort", onAbort);
      this.#pending.delete(id);
    }
  }

  async #notify(method: string, params?: unknown) {
    const request = { ...McpWire.notification(method), ...(params ? { params } : {}) };
    if (this.ref.transport === "http") await this.#post(request, AbortSignal.timeout(McpClient.requestMs));
    else await this.#tell(request);
  }

  //? Bun drops a failed write until `flush` throws it. A server that is ending tells why itself, a moment later.
  async #tell(message: object) {
    const stdin = this.#proc?.stdin;
    try {
      await stdin?.write(`${JSON.stringify(message)}\n`);
      await stdin?.flush();
    } catch {
      await Bun.sleep(McpClient.#lastWordsMs * 2);
      this.#end(`MCP server "${this.ref.name}" no longer reads what it is sent`);
    }
  }

  async #post(body: McpWireRequest, signal: AbortSignal): Promise<JsonRpcResponse> {
    if (!this.ref.url) throw new Error(`MCP server "${this.ref.name}" declares no url`);
    const response = await fetch(this.ref.url, {
      method: "POST",
      headers: McpWire.headers({
        ...(this.ref.headers ? { extra: this.ref.headers } : {}),
        ...(this.#token ? { token: this.#token } : {}),
        ...(this.#sessionId ? { sessionId: this.#sessionId } : {}),
      }),
      body: JSON.stringify(body),
      signal,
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
