import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import type { ExtensionAPI, InlineExtension } from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";

export interface LspServerSpec {
  id: string;
  command: string[];
  extensions: string[];
}

export interface LspLocation {
  uri: string;
  range: { start: { line: number; character: number }; end: { line: number; character: number } };
}

export interface LspDiagnostic {
  range: { start: { line: number; character: number }; end: { line: number; character: number } };
  severity?: number;
  message: string;
  source?: string;
}

interface JsonRpcMessage {
  jsonrpc: "2.0";
  id?: number;
  method?: string;
  params?: Record<string, unknown>;
  result?: unknown;
  error?: { code: number; message: string };
}

const defaultServers = (): LspServerSpec[] => {
  const servers: LspServerSpec[] = [];
  const tsServer = Bun.which("typescript-language-server");
  if (tsServer) {
    servers.push({
      id: "typescript",
      command: [tsServer, "--stdio"],
      extensions: [".ts", ".tsx", ".js", ".jsx", ".mts", ".cts"],
    });
  }
  const biome = Bun.which("biome");
  if (biome) {
    servers.push({
      id: "biome",
      command: [biome, "lsp-proxy"],
      extensions: [".ts", ".tsx", ".js", ".jsx", ".json", ".jsonc", ".css"],
    });
  }
  return servers;
};

const languageIdOf = (filePath: string): string => {
  const ext = path.extname(filePath).toLowerCase();
  if (ext === ".tsx") return "typescriptreact";
  if (ext === ".ts" || ext === ".mts" || ext === ".cts") return "typescript";
  if (ext === ".jsx") return "javascriptreact";
  if (ext === ".js") return "javascript";
  if (ext === ".json" || ext === ".jsonc") return "json";
  if (ext === ".css") return "css";
  return "plaintext";
};

export class LspClient {
  readonly spec: LspServerSpec;
  readonly #workspaceRoot: string;
  #proc: Bun.Subprocess<"pipe", "pipe", "ignore"> | undefined;
  #nextId = 0;
  #buffer = Buffer.alloc(0);
  #state: "idle" | "ready" = "idle";
  #lastUsedAt = Date.now();
  readonly #opened = new Map<string, string>();
  readonly #diagnostics = new Map<string, LspDiagnostic[]>();
  readonly #pending = new Map<number, (msg: JsonRpcMessage) => void>();

  constructor(spec: LspServerSpec, workspaceRoot: string) {
    this.spec = spec;
    this.#workspaceRoot = path.resolve(workspaceRoot);
  }

  get lastUsedAt() {
    return this.#lastUsedAt;
  }

  get alive() {
    return !!this.#proc && this.#proc.exitCode === null;
  }

  async ensureReady(): Promise<void> {
    this.#lastUsedAt = Date.now();
    if (this.#state === "ready" && this.alive) return;
    this.#proc = Bun.spawn(this.spec.command, {
      cwd: this.#workspaceRoot,
      stdin: "pipe",
      stdout: "pipe",
      stderr: "ignore",
    });
    void this.#readLoop();
    const rootUri = pathToFileURL(this.#workspaceRoot).href;
    const init = await this.#request("initialize", {
      processId: process.pid,
      rootUri,
      capabilities: {
        textDocument: {
          hover: { contentFormat: ["markdown", "plaintext"] },
          publishDiagnostics: {},
          definition: {},
          references: {},
          documentSymbol: {},
        },
      },
      workspaceFolders: [{ uri: rootUri, name: path.basename(this.#workspaceRoot) }],
    });
    if (init.error) throw new Error(init.error.message);
    this.#notify("initialized", {});
    this.#state = "ready";
  }

  async syncFile(filePath: string): Promise<{ uri: string; changed: boolean }> {
    await this.ensureReady();
    const abs = path.resolve(filePath);
    const uri = pathToFileURL(abs).href;
    const text = existsSync(abs) ? readFileSync(abs, "utf8") : "";
    const prev = this.#opened.get(uri);
    if (prev === undefined) {
      this.#opened.set(uri, text);
      this.#notify("textDocument/didOpen", {
        textDocument: { uri, languageId: languageIdOf(abs), version: 1, text },
      });
      return { uri, changed: true };
    }
    if (prev !== text) {
      this.#opened.set(uri, text);
      this.#notify("textDocument/didChange", {
        textDocument: { uri, version: Date.now() },
        contentChanges: [{ text }],
      });
      return { uri, changed: true };
    }
    return { uri, changed: false };
  }

  async definition(filePath: string, line: number, column: number): Promise<LspLocation[]> {
    const { uri } = await this.syncFile(filePath);
    const res = await this.#request("textDocument/definition", {
      textDocument: { uri },
      position: { line: Math.max(0, line - 1), character: Math.max(0, column - 1) },
    });
    return LspClient.#normalizeLocations(res.result);
  }

  async references(filePath: string, line: number, column: number): Promise<LspLocation[]> {
    const { uri } = await this.syncFile(filePath);
    const res = await this.#request("textDocument/references", {
      textDocument: { uri },
      position: { line: Math.max(0, line - 1), character: Math.max(0, column - 1) },
      context: { includeDeclaration: true },
    });
    return LspClient.#normalizeLocations(res.result);
  }

  async hover(filePath: string, line: number, column: number): Promise<string> {
    const { uri } = await this.syncFile(filePath);
    const res = await this.#request("textDocument/hover", {
      textDocument: { uri },
      position: { line: Math.max(0, line - 1), character: Math.max(0, column - 1) },
    });
    const contents = (res.result as { contents?: unknown } | null)?.contents;
    if (!contents) return "";
    if (typeof contents === "string") return contents;
    if (Array.isArray(contents))
      return contents
        .map((item) => (typeof item === "string" ? item : String((item as { value?: string }).value ?? "")))
        .join("\n");
    if (typeof contents === "object" && "value" in contents) return String((contents as { value: unknown }).value);
    return JSON.stringify(contents);
  }

  async documentSymbols(filePath: string): Promise<Array<{ name: string; line: number }>> {
    const { uri } = await this.syncFile(filePath);
    const res = await this.#request("textDocument/documentSymbol", { textDocument: { uri } });
    if (!Array.isArray(res.result)) return [];
    return res.result.map((entry) => {
      const rec = entry as {
        name?: string;
        range?: { start?: { line?: number } };
        location?: { range?: { start?: { line?: number } } };
      };
      const ln = rec.range?.start?.line ?? rec.location?.range?.start?.line ?? 0;
      return { name: String(rec.name ?? ""), line: ln + 1 };
    });
  }

  async diagnostics(filePath: string, waitMs = 150): Promise<LspDiagnostic[]> {
    const { uri, changed } = await this.syncFile(filePath);
    if (changed && waitMs > 0) await new Promise((resolve) => setTimeout(resolve, waitMs));
    return this.#diagnostics.get(uri) ?? [];
  }

  close() {
    this.#state = "idle";
    this.#opened.clear();
    this.#proc?.kill();
    this.#proc = undefined;
    for (const resolve of this.#pending.values())
      resolve({ jsonrpc: "2.0", error: { code: -1, message: "LSP client closed" } });
    this.#pending.clear();
  }

  static #normalizeLocations(result: unknown): LspLocation[] {
    if (!result) return [];
    const items = Array.isArray(result) ? result : [result];
    const out: LspLocation[] = [];
    for (const item of items) {
      if (!item || typeof item !== "object") continue;
      const loc = item as {
        uri?: string;
        targetUri?: string;
        range?: LspLocation["range"];
        targetSelectionRange?: LspLocation["range"];
      };
      const uri = loc.uri ?? loc.targetUri;
      const range = loc.range ?? loc.targetSelectionRange;
      if (uri && range) out.push({ uri, range });
    }
    return out;
  }

  #send(payload: Record<string, unknown>) {
    const body = Buffer.from(JSON.stringify(payload), "utf8");
    const header = Buffer.from(`Content-Length: ${body.byteLength}\r\n\r\n`, "utf8");
    this.#proc?.stdin.write(Buffer.concat([header, body]));
  }

  #notify(method: string, params: Record<string, unknown>) {
    this.#send({ jsonrpc: "2.0", method, params });
  }

  async #request(method: string, params: Record<string, unknown>): Promise<JsonRpcMessage> {
    this.#nextId += 1;
    const id = this.#nextId;
    this.#send({ jsonrpc: "2.0", id, method, params });
    return await new Promise<JsonRpcMessage>((resolve) => {
      this.#pending.set(id, resolve);
      const timer = setTimeout(() => {
        if (!this.#pending.delete(id)) return;
        resolve({ jsonrpc: "2.0", id, error: { code: -2, message: `LSP ${this.spec.id} timed out on ${method}` } });
      }, 15_000);
      timer.unref?.();
    });
  }

  async #readLoop() {
    for await (const chunk of this.#proc?.stdout ?? []) {
      this.#buffer = Buffer.concat([this.#buffer, Buffer.from(chunk as Uint8Array)]);
      this.#drainBuffer();
    }
  }

  #drainBuffer() {
    let headerEnd = this.#buffer.indexOf("\r\n\r\n");
    while (headerEnd >= 0) {
      const headerText = this.#buffer.subarray(0, headerEnd).toString("utf8");
      const lengthMatch = /Content-Length:\s*(\d+)/i.exec(headerText);
      const length = lengthMatch ? Number(lengthMatch[1]) : 0;
      const bodyStart = headerEnd + 4;
      if (this.#buffer.byteLength < bodyStart + length) return;
      const raw = this.#buffer.subarray(bodyStart, bodyStart + length).toString("utf8");
      this.#buffer = this.#buffer.subarray(bodyStart + length);
      try {
        const msg = JSON.parse(raw) as JsonRpcMessage;
        if (msg.method === "textDocument/publishDiagnostics" && msg.params) {
          const uri = String(msg.params.uri ?? "");
          const list = Array.isArray(msg.params.diagnostics) ? (msg.params.diagnostics as LspDiagnostic[]) : [];
          if (uri) this.#diagnostics.set(uri, list);
        } else if (typeof msg.id === "number") {
          const resolver = this.#pending.get(msg.id);
          if (resolver) {
            this.#pending.delete(msg.id);
            resolver(msg);
          }
        }
      } catch {}
      headerEnd = this.#buffer.indexOf("\r\n\r\n");
    }
  }
}

export class LspManager {
  readonly #workspaceRoot: string;
  readonly #specs: LspServerSpec[];
  readonly #clients = new Map<string, LspClient>();
  readonly #idleMs: number;

  constructor(workspaceRoot: string, options: { servers?: LspServerSpec[]; idleMs?: number } = {}) {
    this.#workspaceRoot = path.resolve(workspaceRoot);
    this.#specs = options.servers ?? defaultServers();
    this.#idleMs = options.idleMs ?? 300_000;
  }

  availableServers(): LspServerSpec[] {
    return [...this.#specs];
  }

  clientFor(filePath: string): LspClient | undefined {
    this.evictIdle();
    const ext = path.extname(filePath).toLowerCase();
    const spec = this.#specs.find((entry) => entry.extensions.includes(ext));
    if (!spec) return undefined;
    let client = this.#clients.get(spec.id);
    if (!client) {
      client = new LspClient(spec, this.#workspaceRoot);
      this.#clients.set(spec.id, client);
    }
    return client;
  }

  evictIdle(now = Date.now()): number {
    let closed = 0;
    for (const [id, client] of this.#clients) {
      if (now - client.lastUsedAt > this.#idleMs) {
        client.close();
        this.#clients.delete(id);
        closed += 1;
      }
    }
    return closed;
  }

  dispose() {
    for (const client of this.#clients.values()) client.close();
    this.#clients.clear();
  }
}

export interface LspToolPackOptions {
  workspaceRoot: string;
  cwd: string;
  enabled: boolean;
  servers?: LspServerSpec[];
}

export class LspToolPack {
  static readonly toolNames = [
    "lsp_status",
    "lsp_definition",
    "lsp_references",
    "lsp_hover",
    "lsp_diagnostics",
    "lsp_symbols",
  ];

  readonly manager: LspManager;
  readonly #options: LspToolPackOptions;

  constructor(options: LspToolPackOptions) {
    this.#options = options;
    this.manager = new LspManager(options.workspaceRoot, {
      ...(options.servers ? { servers: options.servers } : {}),
    });
  }

  names(): string[] {
    return this.#options.enabled ? [...LspToolPack.toolNames] : [];
  }

  extension(): InlineExtension | undefined {
    if (!this.#options.enabled) return undefined;
    return { name: "akan-lsp-tools", factory: (pi: ExtensionAPI) => this.#register(pi) };
  }

  dispose() {
    this.manager.dispose();
  }

  #formatLocations(locations: LspLocation[]): string {
    if (!locations.length) return "No locations found.";
    return locations
      .map((loc) => {
        const fsPath = loc.uri.startsWith("file://") ? fileURLToPath(loc.uri) : loc.uri;
        const rel = path.relative(this.#options.workspaceRoot, fsPath) || fsPath;
        return `- ${rel}:${loc.range.start.line + 1}:${loc.range.start.character + 1}`;
      })
      .join("\n");
  }

  #register(pi: ExtensionAPI) {
    pi.registerTool({
      name: "lsp_status",
      label: "LSP status",
      description: "List detected language servers available for this workspace.",
      promptSnippet: "lsp_status: list available language servers",
      parameters: Type.Object({}),
      execute: async () => {
        const servers = this.manager.availableServers();
        const text = servers.length
          ? servers.map((s) => `- ${s.id}: ${s.command.join(" ")} (${s.extensions.join(", ")})`).join("\n")
          : "No language server binaries found in PATH (install typescript-language-server or biome).";
        return { content: [{ type: "text", text }], details: undefined };
      },
    });

    const posSchema = Type.Object({
      file: Type.String(),
      line: Type.Number({ description: "1-based line number." }),
      column: Type.Number({ description: "1-based column number." }),
    });

    pi.registerTool({
      name: "lsp_definition",
      label: "LSP definition",
      description: "Go to symbol definition using the workspace language server.",
      promptSnippet: "lsp_definition: jump to symbol definition via LSP",
      parameters: posSchema,
      execute: async (_id, params) => {
        const abs = path.resolve(this.#options.cwd, params.file);
        const client = this.manager.clientFor(abs);
        if (!client)
          return {
            content: [{ type: "text", text: `No LSP server available for ${params.file}.` }],
            details: undefined,
          };
        const locs = await client.definition(abs, params.line, params.column);
        return { content: [{ type: "text", text: this.#formatLocations(locs) }], details: undefined };
      },
    });

    pi.registerTool({
      name: "lsp_references",
      label: "LSP references",
      description: "Find references to a symbol using the workspace language server.",
      promptSnippet: "lsp_references: find symbol references via LSP",
      parameters: posSchema,
      execute: async (_id, params) => {
        const abs = path.resolve(this.#options.cwd, params.file);
        const client = this.manager.clientFor(abs);
        if (!client)
          return {
            content: [{ type: "text", text: `No LSP server available for ${params.file}.` }],
            details: undefined,
          };
        const locs = await client.references(abs, params.line, params.column);
        return { content: [{ type: "text", text: this.#formatLocations(locs) }], details: undefined };
      },
    });

    pi.registerTool({
      name: "lsp_hover",
      label: "LSP hover",
      description: "Inspect type and documentation hover information at file:line:column.",
      promptSnippet: "lsp_hover: inspect symbol type info via LSP",
      parameters: posSchema,
      execute: async (_id, params) => {
        const abs = path.resolve(this.#options.cwd, params.file);
        const client = this.manager.clientFor(abs);
        if (!client)
          return {
            content: [{ type: "text", text: `No LSP server available for ${params.file}.` }],
            details: undefined,
          };
        const hover = await client.hover(abs, params.line, params.column);
        return { content: [{ type: "text", text: hover || "No hover info." }], details: undefined };
      },
    });

    pi.registerTool({
      name: "lsp_diagnostics",
      label: "LSP diagnostics",
      description: "Fetch compiler/lint diagnostics for a file from the language server.",
      promptSnippet: "lsp_diagnostics: get file diagnostics via LSP",
      parameters: Type.Object({ file: Type.String() }),
      execute: async (_id, params) => {
        const abs = path.resolve(this.#options.cwd, params.file);
        const client = this.manager.clientFor(abs);
        if (!client)
          return {
            content: [{ type: "text", text: `No LSP server available for ${params.file}.` }],
            details: undefined,
          };
        const diags = await client.diagnostics(abs);
        const text = diags.length
          ? diags.map((d) => `- L${d.range.start.line + 1}:${d.range.start.character + 1} ${d.message}`).join("\n")
          : "No diagnostics reported.";
        return { content: [{ type: "text", text }], details: undefined };
      },
    });

    pi.registerTool({
      name: "lsp_symbols",
      label: "LSP symbols",
      description: "List top-level symbols in a file via LSP.",
      promptSnippet: "lsp_symbols: list symbols in a file via LSP",
      parameters: Type.Object({ file: Type.String() }),
      execute: async (_id, params) => {
        const abs = path.resolve(this.#options.cwd, params.file);
        const client = this.manager.clientFor(abs);
        if (!client)
          return {
            content: [{ type: "text", text: `No LSP server available for ${params.file}.` }],
            details: undefined,
          };
        const symbols = await client.documentSymbols(abs);
        const text = symbols.length ? symbols.map((s) => `- L${s.line} ${s.name}`).join("\n") : "No symbols reported.";
        return { content: [{ type: "text", text }], details: undefined };
      },
    });
  }
}
