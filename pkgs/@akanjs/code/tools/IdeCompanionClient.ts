import { existsSync, readdirSync, readFileSync, rmSync } from "node:fs";
import path from "node:path";
import { akanCodePaths } from "@akanjs/devkit/codeAgent";
import type { ExtensionAPI, InlineExtension } from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";

export interface IdeDiscoveryEntry {
  pid: number;
  port: number;
  token: string;
  workspacePaths: string[];
  startedAt: number;
}

export interface IdeContextSnapshot {
  activeFile?: string;
  cursor?: { line: number; character: number };
  selection?: string;
  openFiles: string[];
  workspacePaths: string[];
}

const isProcessAlive = (pid: number): boolean => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

export class IdeCompanionClient {
  readonly entry: IdeDiscoveryEntry;

  constructor(entry: IdeDiscoveryEntry) {
    this.entry = entry;
  }

  static discover(
    workspaceRoot: string,
    ideDir = path.join(akanCodePaths.globalDir(), "ide"),
  ): IdeCompanionClient | undefined {
    if (!existsSync(ideDir)) return undefined;
    const resolvedRoot = path.resolve(workspaceRoot);
    const entries: IdeDiscoveryEntry[] = [];
    for (const file of readdirSync(ideDir).filter((f) => f.startsWith("server-") && f.endsWith(".json"))) {
      const full = path.join(ideDir, file);
      try {
        const parsed = JSON.parse(readFileSync(full, "utf8")) as IdeDiscoveryEntry;
        if (!isProcessAlive(parsed.pid)) {
          rmSync(full, { force: true });
          continue;
        }
        entries.push(parsed);
      } catch {}
    }
    const matched = entries
      .filter(
        (e) =>
          !e.workspacePaths.length ||
          e.workspacePaths.some(
            (ws) => resolvedRoot === path.resolve(ws) || resolvedRoot.startsWith(`${path.resolve(ws)}${path.sep}`),
          ),
      )
      .sort((a, b) => b.startedAt - a.startedAt)[0];
    return matched ? new IdeCompanionClient(matched) : undefined;
  }

  async getContext(): Promise<IdeContextSnapshot> {
    return (await this.#call("ide/getContext", {})) as IdeContextSnapshot;
  }

  async openDiff(filePath: string, newContent: string, title?: string): Promise<string> {
    const res = (await this.#call("tools/call", {
      name: "openDiff",
      arguments: { filePath, newContent, ...(title ? { title } : {}) },
    })) as { content?: Array<{ text?: string }> };
    return res.content?.[0]?.text ?? "Opened diff.";
  }

  async closeDiff(filePath: string): Promise<string> {
    const res = (await this.#call("tools/call", {
      name: "closeDiff",
      arguments: { filePath },
    })) as { content?: Array<{ text?: string }> };
    return res.content?.[0]?.text ?? "Closed diff.";
  }

  async #call(method: string, params: Record<string, unknown>): Promise<unknown> {
    const response = await fetch(`http://127.0.0.1:${this.entry.port}/mcp`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: `Bearer ${this.entry.token}`,
      },
      body: JSON.stringify({ jsonrpc: "2.0", id: Date.now(), method, params }),
      signal: AbortSignal.timeout(5_000),
    });
    if (!response.ok) throw new Error(`IDE companion returned HTTP ${response.status}`);
    const body = (await response.json()) as { result?: unknown; error?: string | { message?: string } };
    if (body.error) throw new Error(typeof body.error === "string" ? body.error : (body.error.message ?? "IDE error"));
    return body.result;
  }
}

export class IdeCompanionToolPack {
  static readonly toolNames = ["ide_context", "ide_open_diff", "ide_close_diff"];

  readonly #workspaceRoot: string;
  readonly #client: IdeCompanionClient | undefined;

  constructor(workspaceRoot: string, enabled: boolean) {
    this.#workspaceRoot = workspaceRoot;
    this.#client = enabled ? IdeCompanionClient.discover(workspaceRoot) : undefined;
  }

  names(): string[] {
    return this.#client ? [...IdeCompanionToolPack.toolNames] : [];
  }

  extension(): InlineExtension | undefined {
    const client = this.#client;
    if (!client) return undefined;
    return {
      name: "akan-ide-companion",
      factory: (pi: ExtensionAPI) => {
        pi.registerTool({
          name: "ide_context",
          label: "IDE editor context",
          description: "Read the user's active file, cursor position, selected text, and open files in VS Code.",
          promptSnippet: "ide_context: inspect the active VS Code file, cursor and selection",
          parameters: Type.Object({}),
          execute: async () => {
            try {
              const ctx = await client.getContext();
              return { content: [{ type: "text", text: JSON.stringify(ctx, null, 2) }], details: undefined };
            } catch (error) {
              return { content: [{ type: "text", text: String(error) }], details: undefined, isError: true };
            }
          },
        });
        pi.registerTool({
          name: "ide_open_diff",
          label: "Open IDE diff",
          description: "Open a native side-by-side diff preview in VS Code for a file.",
          promptSnippet: "ide_open_diff: open a native diff preview in VS Code",
          parameters: Type.Object({
            path: Type.String(),
            newContent: Type.String(),
            title: Type.Optional(Type.String()),
          }),
          execute: async (_id, params) => {
            const abs = path.resolve(this.#workspaceRoot, params.path);
            const text = await client.openDiff(abs, params.newContent, params.title);
            return { content: [{ type: "text", text }], details: undefined };
          },
        });
        pi.registerTool({
          name: "ide_close_diff",
          label: "Close IDE diff",
          description: "Close an open Akan diff preview in VS Code.",
          promptSnippet: "ide_close_diff: close an open VS Code diff tab",
          parameters: Type.Object({ path: Type.String() }),
          execute: async (_id, params) => {
            const abs = path.resolve(this.#workspaceRoot, params.path);
            const text = await client.closeDiff(abs);
            return { content: [{ type: "text", text }], details: undefined };
          },
        });
      },
    };
  }
}
