import { randomUUID } from "node:crypto";
import path from "node:path";
import type { ExtensionAPI, InlineExtension } from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";

export interface AstToolPackOptions {
  cwd: string;
  enabled: boolean;
  readOnly?: boolean;
  binary?: string | null;
  checkWrite?: (filePath: string) => string | undefined;
}

interface PendingRewrite {
  id: string;
  pattern: string;
  rewrite: string;
  lang?: string;
  paths: string[];
  matchedFiles: string[];
  preview: string;
}

interface SgMatch {
  file?: string;
  text?: string;
  replacement?: string;
  range?: { start?: { line?: number; column?: number } };
}

export class AstToolPack {
  static readonly toolNames = ["ast_search", "ast_rewrite", "ast_apply", "ast_reject"];

  readonly #options: AstToolPackOptions;
  readonly #staged = new Map<string, PendingRewrite>();

  constructor(options: AstToolPackOptions) {
    this.#options = options;
  }

  names(): string[] {
    if (!this.#options.enabled) return [];
    return this.#options.readOnly ? ["ast_search"] : [...AstToolPack.toolNames];
  }

  extension(): InlineExtension | undefined {
    if (!this.#options.enabled) return undefined;
    return { name: "akan-ast-tools", factory: (pi: ExtensionAPI) => this.#register(pi) };
  }

  #resolveBinary(): string | null {
    if (this.#options.binary !== undefined) return this.#options.binary;
    return Bun.which("sg") ?? Bun.which("ast-grep") ?? null;
  }

  search(pattern: string, options: { lang?: string; paths?: string[]; limit?: number } = {}): string {
    const bin = this.#resolveBinary();
    if (!bin) return "ast-grep (`sg`) is not installed in PATH.";
    const args = ["run", "--pattern", pattern, "--json=compact"];
    if (options.lang) args.push("--lang", options.lang);
    args.push("--", ...(options.paths?.length ? options.paths : ["."]));
    const proc = Bun.spawnSync([bin, ...args], { cwd: this.#options.cwd, stdout: "pipe", stderr: "pipe" });
    if (proc.exitCode !== 0 && !proc.stdout.byteLength) {
      const stderr = proc.stderr.toString("utf8").trim();
      return stderr || "No AST matches found.";
    }
    const raw = proc.stdout.toString("utf8").trim();
    if (!raw) return "No AST matches found.";
    try {
      const matches = JSON.parse(raw) as SgMatch[];
      const limit = options.limit ?? 50;
      const lines = matches.slice(0, limit).map((m) => {
        const rel = m.file ? path.relative(this.#options.cwd, path.resolve(this.#options.cwd, m.file)) : "?";
        const ln = (m.range?.start?.line ?? 0) + 1;
        const snippet = (m.text ?? "").replace(/\s+/g, " ").slice(0, 120);
        return `- ${rel}:${ln}  ${snippet}`;
      });
      return `Found ${matches.length} AST match(es):\n${lines.join("\n")}`;
    } catch {
      return raw.slice(0, 4_000);
    }
  }

  stageRewrite(
    pattern: string,
    rewrite: string,
    options: { lang?: string; paths?: string[] } = {},
  ): { id?: string; text: string } {
    const bin = this.#resolveBinary();
    if (!bin) return { text: "ast-grep (`sg`) is not installed in PATH." };
    const paths = options.paths?.length ? options.paths : ["."];
    const args = ["run", "--pattern", pattern, "--rewrite", rewrite, "--json=compact"];
    if (options.lang) args.push("--lang", options.lang);
    args.push("--", ...paths);
    const proc = Bun.spawnSync([bin, ...args], { cwd: this.#options.cwd, stdout: "pipe", stderr: "pipe" });
    const raw = proc.stdout.toString("utf8").trim();
    if (!raw) return { text: "No files matched the rewrite pattern." };
    let preview = raw.slice(0, 4_000);
    const matchedFiles = new Set<string>();
    try {
      const matches = JSON.parse(raw) as SgMatch[];
      if (!matches.length) return { text: "No files matched the rewrite pattern." };
      for (const m of matches) {
        if (m.file) matchedFiles.add(path.resolve(this.#options.cwd, m.file));
      }
      preview = matches
        .slice(0, 40)
        .map((m) => {
          const ln = (m.range?.start?.line ?? 0) + 1;
          return `${m.file ?? "?"}:${ln}\n  - ${m.text ?? ""}\n  + ${m.replacement ?? rewrite}`;
        })
        .join("\n");
    } catch {
      preview = raw.slice(0, 4_000);
    }
    const id = randomUUID().slice(0, 8);
    this.#staged.set(id, {
      id,
      pattern,
      rewrite,
      ...(options.lang ? { lang: options.lang } : {}),
      paths,
      matchedFiles: [...matchedFiles],
      preview,
    });
    return {
      id,
      text: `Staged AST rewrite ${id} (dry-run preview; call ast_apply with rewriteId="${id}" to write or ast_reject to discard):\n${preview}`,
    };
  }

  applyRewrite(rewriteId: string): string {
    const staged = this.#staged.get(rewriteId);
    if (!staged) return `No staged AST rewrite with id "${rewriteId}".`;
    if (this.#options.checkWrite) {
      for (const file of staged.matchedFiles) {
        const reason = this.#options.checkWrite(file);
        if (reason) return `Blocked AST rewrite ${rewriteId} on ${file}: ${reason}`;
      }
    }
    const bin = this.#resolveBinary();
    if (!bin) return "ast-grep (`sg`) is not installed in PATH.";
    const args = ["run", "--pattern", staged.pattern, "--rewrite", staged.rewrite, "--update-all"];
    if (staged.lang) args.push("--lang", staged.lang);
    args.push("--", ...staged.paths);
    const proc = Bun.spawnSync([bin, ...args], { cwd: this.#options.cwd, stdout: "pipe", stderr: "pipe" });
    this.#staged.delete(rewriteId);
    if (proc.exitCode !== 0) {
      return `Failed to apply rewrite ${rewriteId}: ${proc.stderr.toString("utf8").trim()}`;
    }
    return `Applied AST rewrite ${rewriteId}.`;
  }

  rejectRewrite(rewriteId: string): string {
    if (!this.#staged.delete(rewriteId)) return `No staged AST rewrite with id "${rewriteId}".`;
    return `Discarded staged AST rewrite ${rewriteId}.`;
  }

  #register(pi: ExtensionAPI) {
    pi.registerTool({
      name: "ast_search",
      label: "AST search",
      description: "Search code structurally using ast-grep patterns (e.g. `console.log($ARG)`).",
      promptSnippet: "ast_search: structural AST pattern search via ast-grep",
      parameters: Type.Object({
        pattern: Type.String(),
        lang: Type.Optional(Type.String()),
        paths: Type.Optional(Type.Array(Type.String())),
        limit: Type.Optional(Type.Number()),
      }),
      execute: async (_id, params) => ({
        content: [
          {
            type: "text",
            text: this.search(params.pattern, {
              ...(params.lang ? { lang: params.lang } : {}),
              ...(params.paths ? { paths: params.paths } : {}),
              ...(params.limit ? { limit: params.limit } : {}),
            }),
          },
        ],
        details: undefined,
      }),
    });

    if (this.#options.readOnly) return;
    pi.registerTool({
      name: "ast_rewrite",
      label: "AST rewrite (staged)",
      description:
        "Preview and stage a structural AST rewrite using ast-grep. Always stages first (dry-run); follow with ast_apply or ast_reject.",
      promptSnippet: "ast_rewrite: stage a structural AST rewrite preview",
      parameters: Type.Object({
        pattern: Type.String(),
        rewrite: Type.String(),
        lang: Type.Optional(Type.String()),
        paths: Type.Optional(Type.Array(Type.String())),
      }),
      execute: async (_id, params) => {
        const res = this.stageRewrite(params.pattern, params.rewrite, {
          ...(params.lang ? { lang: params.lang } : {}),
          ...(params.paths ? { paths: params.paths } : {}),
        });
        return { content: [{ type: "text", text: res.text }], details: undefined };
      },
    });

    pi.registerTool({
      name: "ast_apply",
      label: "Apply staged AST rewrite",
      description: "Apply a previously staged AST rewrite by rewriteId.",
      promptSnippet: "ast_apply: commit a staged ast_rewrite",
      parameters: Type.Object({ rewriteId: Type.String() }),
      execute: async (_id, params) => ({
        content: [{ type: "text", text: this.applyRewrite(params.rewriteId) }],
        details: undefined,
      }),
    });

    pi.registerTool({
      name: "ast_reject",
      label: "Discard staged AST rewrite",
      description: "Discard a previously staged AST rewrite without modifying files.",
      promptSnippet: "ast_reject: discard a staged ast_rewrite",
      parameters: Type.Object({ rewriteId: Type.String() }),
      execute: async (_id, params) => ({
        content: [{ type: "text", text: this.rejectRewrite(params.rewriteId) }],
        details: undefined,
      }),
    });
  }
}
