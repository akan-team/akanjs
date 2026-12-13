import { randomBytes } from "node:crypto";
import { chmodSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { homedir } from "node:os";
import path from "node:path";
import * as vscode from "vscode";

export interface IdeContextSnapshot {
  activeFile?: string;
  cursor?: { line: number; character: number };
  selection?: string;
  openFiles: string[];
  workspacePaths: string[];
}

const maxSelectionChars = 16_384;
const maxOpenFiles = 10;

class DiffContentProvider implements vscode.TextDocumentContentProvider {
  readonly #contents = new Map<string, string>();
  readonly #emitter = new vscode.EventEmitter<vscode.Uri>();
  readonly onDidChange = this.#emitter.event;

  set(uri: vscode.Uri, text: string) {
    this.#contents.set(uri.toString(), text);
    this.#emitter.fire(uri);
  }

  delete(uri: vscode.Uri) {
    this.#contents.delete(uri.toString());
  }

  provideTextDocumentContent(uri: vscode.Uri): string {
    return this.#contents.get(uri.toString()) ?? "";
  }

  dispose() {
    this.#emitter.dispose();
  }
}

export class IdeCompanion implements vscode.Disposable {
  static readonly scheme = "akan-code-diff";

  readonly #token = randomBytes(24).toString("hex");
  readonly #provider = new DiffContentProvider();
  readonly #disposables: vscode.Disposable[] = [];
  readonly #mruFiles: string[] = [];
  #server: Server | undefined;
  #discoveryFile: string | undefined;

  async start(): Promise<void> {
    this.#disposables.push(
      this.#provider,
      vscode.workspace.registerTextDocumentContentProvider(IdeCompanion.scheme, this.#provider),
      vscode.window.onDidChangeActiveTextEditor((editor) => this.#recordEditor(editor)),
    );
    this.#recordEditor(vscode.window.activeTextEditor);

    const server = createServer((req, res) => void this.#handle(req, res));
    this.#server = server;
    await new Promise<void>((resolve, reject) => {
      server.once("error", reject);
      server.listen(0, "127.0.0.1", () => resolve());
    });
    const addr = server.address();
    if (!addr || typeof addr === "string") return;
    const ideDir = path.join(homedir(), ".akan", "code", "ide");
    mkdirSync(ideDir, { recursive: true, mode: 0o700 });
    const file = path.join(ideDir, `server-${process.pid}-${addr.port}.json`);
    const workspacePaths = (vscode.workspace.workspaceFolders ?? []).map((f) => f.uri.fsPath);
    writeFileSync(
      file,
      `${JSON.stringify({ pid: process.pid, port: addr.port, token: this.#token, workspacePaths, startedAt: Date.now() })}\n`,
      { mode: 0o600 },
    );
    chmodSync(file, 0o600);
    this.#discoveryFile = file;
  }

  context(): IdeContextSnapshot {
    const editor = vscode.window.activeTextEditor;
    const activeFile = editor?.document.uri.scheme === "file" ? editor.document.uri.fsPath : undefined;
    const pos = editor?.selection.active;
    const rawSelection = editor && !editor.selection.isEmpty ? editor.document.getText(editor.selection) : undefined;
    const selection = rawSelection ? rawSelection.slice(0, maxSelectionChars) : undefined;
    const workspacePaths = (vscode.workspace.workspaceFolders ?? []).map((f) => f.uri.fsPath);
    return {
      ...(activeFile ? { activeFile } : {}),
      ...(pos ? { cursor: { line: pos.line + 1, character: pos.character + 1 } } : {}),
      ...(selection ? { selection } : {}),
      openFiles: this.#mruFiles.slice(0, maxOpenFiles),
      workspacePaths,
    };
  }

  dispose() {
    if (this.#discoveryFile) rmSync(this.#discoveryFile, { force: true });
    this.#discoveryFile = undefined;
    this.#server?.close();
    this.#server = undefined;
    for (const d of this.#disposables) d.dispose();
    this.#disposables.length = 0;
  }

  #recordEditor(editor: vscode.TextEditor | undefined) {
    if (editor?.document.uri.scheme !== "file") return;
    const file = editor.document.uri.fsPath;
    const idx = this.#mruFiles.indexOf(file);
    if (idx >= 0) this.#mruFiles.splice(idx, 1);
    this.#mruFiles.unshift(file);
    if (this.#mruFiles.length > maxOpenFiles) this.#mruFiles.length = maxOpenFiles;
  }

  async #handle(req: IncomingMessage, res: ServerResponse) {
    if (req.headers.authorization !== `Bearer ${this.#token}`) {
      res.writeHead(401, { "content-type": "application/json" });
      res.end(JSON.stringify({ error: "unauthorized" }));
      return;
    }
    const chunks: Buffer[] = [];
    for await (const chunk of req) chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk as Uint8Array));
    let body: { id?: number; method?: string; params?: Record<string, unknown> } = {};
    try {
      body = JSON.parse(Buffer.concat(chunks).toString("utf8")) as typeof body;
    } catch {
      res.writeHead(400, { "content-type": "application/json" });
      res.end(JSON.stringify({ error: "invalid json" }));
      return;
    }
    try {
      const result = await this.#dispatch(body.method ?? "", body.params ?? {});
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ jsonrpc: "2.0", id: body.id ?? null, result }));
    } catch (error) {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(
        JSON.stringify({
          jsonrpc: "2.0",
          id: body.id ?? null,
          error: { code: -32_000, message: error instanceof Error ? error.message : String(error) },
        }),
      );
    }
  }

  async #dispatch(method: string, params: Record<string, unknown>): Promise<unknown> {
    if (method === "ide/contextUpdate" || method === "ide/getContext") return this.context();
    if (method === "tools/list") {
      return {
        tools: [
          { name: "getContext", description: "Return active editor file, cursor, selection and MRU open files." },
          { name: "openDiff", description: "Open a native VS Code diff tab comparing disk against proposed text." },
          { name: "closeDiff", description: "Close any open Akan diff tab for a file." },
        ],
      };
    }
    if (method === "tools/call") {
      const name = String(params.name ?? "");
      const args = (params.arguments as Record<string, unknown> | undefined) ?? {};
      if (name === "getContext") return { content: [{ type: "text", text: JSON.stringify(this.context()) }] };
      if (name === "openDiff") {
        const filePath = String(args.filePath ?? "");
        const newContent = String(args.newContent ?? "");
        const title = String(args.title ?? `Akan Diff: ${path.basename(filePath)}`);
        const right = vscode.Uri.from({ scheme: IdeCompanion.scheme, path: filePath });
        this.#provider.set(right, newContent);
        await vscode.commands.executeCommand("vscode.diff", vscode.Uri.file(filePath), right, title);
        return { content: [{ type: "text", text: `Opened diff for ${filePath}` }] };
      }
      if (name === "closeDiff") {
        const filePath = String(args.filePath ?? "");
        const right = vscode.Uri.from({ scheme: IdeCompanion.scheme, path: filePath });
        this.#provider.delete(right);
        return { content: [{ type: "text", text: `Closed diff for ${filePath}` }] };
      }
    }
    throw new Error(`Unknown method: ${method}`);
  }
}
