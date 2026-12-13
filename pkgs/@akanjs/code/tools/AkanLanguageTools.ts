import { type Dirent, existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import type { AkanIndex, AkanRenameEdit, AkanSpan } from "@akanjs/language";
import type { ExtensionAPI, InlineExtension } from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";

export interface AkanLanguageToolsOptions {
  workspaceRoot: string;
  cwd: string;
  enabled: boolean;
  readOnly?: boolean;
  checkWrite?: (filePath: string) => string | undefined;
}

const skipDirs = new Set(["node_modules", ".git", ".akan", "dist", "build", ".next", "coverage"]);
const sourceFilePattern = /\.(ts|tsx)$/;

const offsetOf = (text: string, line: number, column: number): number => {
  const lines = text.split("\n");
  const clampedLine = Math.max(1, Math.min(lines.length, Math.trunc(line)));
  let offset = 0;
  for (let i = 0; i < clampedLine - 1; i += 1) offset += (lines[i]?.length ?? 0) + 1;
  return Math.min(text.length, offset + Math.max(0, Math.trunc(column) - 1));
};

const lineColOf = (text: string, offset: number): { line: number; column: number } => {
  const before = text.slice(0, Math.max(0, Math.min(text.length, offset)));
  const parts = before.split("\n");
  return { line: parts.length, column: (parts.at(-1)?.length ?? 0) + 1 };
};

const collectTsFiles = (root: string, limit = 4_000): string[] => {
  const out: string[] = [];
  const walk = (dir: string) => {
    if (out.length >= limit || !existsSync(dir)) return;
    let entries: Dirent[];
    try {
      entries = readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (out.length >= limit) return;
      if (skipDirs.has(entry.name)) continue;
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (entry.isFile() && sourceFilePattern.test(entry.name)) out.push(full);
    }
  };
  const appsDir = path.join(root, "apps");
  const libsDir = path.join(root, "libs");
  if (existsSync(appsDir) || existsSync(libsDir)) {
    walk(appsDir);
    walk(libsDir);
  } else {
    walk(root);
  }
  return out;
};

export class AkanLanguageTools {
  static readonly toolNames = ["akan_resolve_symbol", "akan_find_usages", "akan_rename_source_key"];

  readonly #options: AkanLanguageToolsOptions;
  #index: AkanIndex | null = null;
  readonly #texts = new Map<string, string>();

  constructor(options: AkanLanguageToolsOptions) {
    this.#options = options;
  }

  names(): string[] {
    if (!this.#options.enabled) return [];
    return this.#options.readOnly ? ["akan_resolve_symbol", "akan_find_usages"] : [...AkanLanguageTools.toolNames];
  }

  extension(): InlineExtension | undefined {
    if (!this.#options.enabled) return undefined;
    return { name: "akan-language-tools", factory: (pi: ExtensionAPI) => this.#register(pi) };
  }

  async ensureIndex(refresh = false): Promise<AkanIndex> {
    if (this.#index && !refresh) return this.#index;
    const [{ AkanIndex: AkanIndexCtor }, ts] = await Promise.all([import("@akanjs/language"), import("typescript")]);
    const index = new AkanIndexCtor({ ts: ts.default ?? ts, root: this.#options.workspaceRoot });
    this.#texts.clear();
    for (const file of collectTsFiles(this.#options.workspaceRoot)) {
      try {
        const text = readFileSync(file, "utf8");
        const norm = file.replace(/\\/g, "/");
        this.#texts.set(norm, text);
        index.setFile(norm, text);
      } catch {}
    }
    this.#index = index;
    return index;
  }

  async resolveSymbol(file: string, line: number, column: number): Promise<string> {
    const index = await this.ensureIndex();
    const abs = this.#resolveFile(file);
    const text = this.#readText(abs);
    if (text === undefined) return `File not found: ${file}`;
    index.setFile(abs, text);
    const offset = offsetOf(text, line, column);
    const hover = index.hoverAt(abs, text, offset);
    if (!hover?.targets.length) return `No Akan derived symbol found at ${file}:${line}:${column}.`;
    const rows = hover.targets.map((target) => {
      const targetText = this.#readText(target.span.fileName) ?? "";
      const loc = lineColOf(targetText, target.span.start);
      const rel = path.relative(this.#options.workspaceRoot, target.span.fileName) || target.span.fileName;
      const detail = target.detail.length ? ` (${target.detail.join(", ")})` : "";
      return `- ${target.family}: ${target.label}${detail} -> ${rel}:${loc.line}:${loc.column}`;
    });
    return `Resolved "${hover.name}" at ${file}:${line}:${column}:\n${rows.join("\n")}`;
  }

  async findUsages(file: string, line: number, column: number): Promise<string> {
    const index = await this.ensureIndex();
    const abs = this.#resolveFile(file);
    const text = this.#readText(abs);
    if (text === undefined) return `File not found: ${file}`;
    index.setFile(abs, text);
    const offset = offsetOf(text, line, column);
    const key = index.sourceKeyAt(abs, offset);
    const refs = index.referencesAt(abs, offset, (name) => this.#readText(name));
    if (!key && !refs.length) return `No Akan source key found at ${file}:${line}:${column}.`;
    const header = key ? `Usages of ${key.family} "${key.sourceKey}" (${refs.length}):` : `Usages (${refs.length}):`;
    if (!refs.length) return `${header}\n(none)`;
    const lines = refs.map((span: AkanSpan) => {
      const spanText = this.#readText(span.fileName) ?? "";
      const loc = lineColOf(spanText, span.start);
      const rel = path.relative(this.#options.workspaceRoot, span.fileName) || span.fileName;
      const preview = (spanText.split("\n")[loc.line - 1] ?? "").trim().slice(0, 120);
      return `- ${rel}:${loc.line}:${loc.column}  ${preview}`;
    });
    return `${header}\n${lines.join("\n")}`;
  }

  async renameSourceKey(file: string, line: number, column: number, newKey: string, dryRun = true): Promise<string> {
    const index = await this.ensureIndex(true);
    const abs = this.#resolveFile(file);
    const text = this.#readText(abs);
    if (text === undefined) return `File not found: ${file}`;
    const offset = offsetOf(text, line, column);
    const edits = index.renameAt(abs, offset, newKey, (name) => this.#readText(name));
    if (!edits?.length) return `Cannot rename Akan source key at ${file}:${line}:${column} to "${newKey}".`;
    const grouped = new Map<string, AkanRenameEdit[]>();
    for (const edit of edits) {
      const list = grouped.get(edit.span.fileName) ?? [];
      list.push(edit);
      grouped.set(edit.span.fileName, list);
    }
    if (!dryRun && !this.#options.readOnly && this.#options.checkWrite) {
      for (const fileName of grouped.keys()) {
        const reason = this.#options.checkWrite(fileName);
        if (reason) return `Blocked rename on ${fileName}: ${reason}`;
      }
    }
    const summary: string[] = [];
    for (const [fileName, fileEdits] of grouped) {
      const rel = path.relative(this.#options.workspaceRoot, fileName) || fileName;
      summary.push(`- ${rel} (${fileEdits.length} edit${fileEdits.length === 1 ? "" : "s"})`);
      if (!dryRun && !this.#options.readOnly) {
        const current = this.#readText(fileName);
        if (current === undefined) continue;
        const sorted = [...fileEdits].sort((a, b) => b.span.start - a.span.start);
        let updated = current;
        for (const edit of sorted) {
          updated = `${updated.slice(0, edit.span.start)}${edit.newText}${updated.slice(edit.span.end)}`;
        }
        writeFileSync(fileName, updated, "utf8");
        this.#texts.set(fileName, updated);
        index.setFile(fileName, updated);
      }
    }
    const verb = dryRun ? "Preview (dryRun=true)" : "Applied";
    return `${verb}: rename to "${newKey}" across ${grouped.size} file(s), ${edits.length} edit(s):\n${summary.join("\n")}`;
  }

  #resolveFile(file: string): string {
    return path.resolve(this.#options.cwd, file).replace(/\\/g, "/");
  }

  #readText(fileName: string): string | undefined {
    const norm = fileName.replace(/\\/g, "/");
    if (existsSync(norm)) {
      const text = readFileSync(norm, "utf8");
      this.#texts.set(norm, text);
      return text;
    }
    return this.#texts.get(norm);
  }

  #register(pi: ExtensionAPI) {
    pi.registerTool({
      name: "akan_resolve_symbol",
      label: "Resolve Akan symbol",
      description:
        "Resolve an Akan derived symbol (e.g. initMemoInPublic, listByName, setTitleOnMemo, srv.memo, st.use.*) at file:line:column back to its owning source key.",
      promptSnippet: "akan_resolve_symbol: trace derived Akan names to their source key",
      parameters: Type.Object({
        file: Type.String({ description: "File path relative to cwd or absolute." }),
        line: Type.Number({ description: "1-based line number." }),
        column: Type.Number({ description: "1-based column number." }),
      }),
      execute: async (_id, params) => {
        const text = await this.resolveSymbol(params.file, params.line, params.column);
        return { content: [{ type: "text", text }], details: undefined };
      },
    });

    pi.registerTool({
      name: "akan_find_usages",
      label: "Find Akan usages",
      description:
        "Find all workspace usages of an Akan source key (slice, query, endpoint, field, store state) at file:line:column.",
      promptSnippet: "akan_find_usages: list all call sites of an Akan source key",
      parameters: Type.Object({
        file: Type.String({ description: "Owning source file path." }),
        line: Type.Number({ description: "1-based line number of the source key." }),
        column: Type.Number({ description: "1-based column number of the source key." }),
      }),
      execute: async (_id, params) => {
        const text = await this.findUsages(params.file, params.line, params.column);
        return { content: [{ type: "text", text }], details: undefined };
      },
    });

    if (this.#options.readOnly) return;
    pi.registerTool({
      name: "akan_rename_source_key",
      label: "Rename Akan source key",
      description:
        "Rename an Akan source key and all derived call sites + dictionary entries across the workspace. Defaults to dryRun=true.",
      promptSnippet: "akan_rename_source_key: safely rename an Akan source key across the workspace",
      parameters: Type.Object({
        file: Type.String({ description: "Owning source file path." }),
        line: Type.Number({ description: "1-based line number of the source key." }),
        column: Type.Number({ description: "1-based column number of the source key." }),
        newKey: Type.String({ description: "New valid identifier key." }),
        dryRun: Type.Optional(Type.Boolean({ description: "Preview edits without writing (default true)." })),
      }),
      execute: async (_id, params) => {
        const text = await this.renameSourceKey(
          params.file,
          params.line,
          params.column,
          params.newKey,
          params.dryRun ?? true,
        );
        return { content: [{ type: "text", text }], details: undefined };
      },
    });
  }
}
