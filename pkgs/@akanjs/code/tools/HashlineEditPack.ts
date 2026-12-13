import { existsSync, readFileSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import type {
  ExtensionAPI,
  InlineExtension,
  ToolCallEvent,
  ToolResultEvent,
  ToolResultEventResult,
} from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";
import { stringArg } from "../agent/stringArg";
import { HashlineCore, type HashlineEditOp, HashlineMismatchError } from "./HashlineCore";

export type AkanEditMode = "hashline" | "legacy";

export interface HashlineEditPackOptions {
  cwd: string;
  enabled: boolean;
  mode?: AkanEditMode;
  enforceSeenLines?: boolean;
  guardExistingWrite?: boolean;
  onWrite?: (absolutePath: string) => Promise<void> | void;
}

interface Range {
  start: number;
  end: number;
}

const editErrorPattern =
  /(?:oldText|old_string|not found|found multiple|matches multiple|identical|must be different)/i;
const numberedLinePattern = /^\s*(\d+)\s*[:|]\s?(.*)$/;
const readFooterHeader = /^\n\n\[(?:Showing lines|[\d,]+ more lines|Truncated)/;

const extractReadFooter = (text: string): { body: string; footer: string } => {
  if (!text.endsWith("]")) return { body: text, footer: "" };
  const at = text.lastIndexOf("\n\n[");
  if (at < 0) return { body: text, footer: "" };
  const suffix = text.slice(at);
  return readFooterHeader.test(suffix) ? { body: text.slice(0, at), footer: suffix } : { body: text, footer: "" };
};

const isSequentiallyNumbered = (lines: string[], startOffset: number): boolean => {
  if (!lines.length) return false;
  for (let i = 0; i < lines.length; i += 1) {
    const match = numberedLinePattern.exec(lines[i] ?? "");
    if (!match || Number(match[1]) !== startOffset + i) return false;
  }
  return true;
};

export class HashlineEditStore {
  readonly #seen = new Map<string, Range[]>();
  readonly #tags = new Map<string, string>();

  recordSeen(file: string, start: number, end: number, tag?: string) {
    const existing = this.#seen.get(file) ?? [];
    existing.push({ start: Math.max(1, start), end: Math.max(start, end) });
    existing.sort((a, b) => a.start - b.start);
    const merged: Range[] = [];
    for (const range of existing) {
      const prev = merged.at(-1);
      if (prev && range.start <= prev.end + 1) prev.end = Math.max(prev.end, range.end);
      else merged.push({ ...range });
    }
    this.#seen.set(file, merged);
    if (tag) this.#tags.set(file, tag);
  }

  hasRead(file: string) {
    return (this.#seen.get(file)?.length ?? 0) > 0;
  }

  hasSeenLines(file: string, start: number, end: number) {
    const ranges = this.#seen.get(file);
    if (!ranges?.length) return false;
    return ranges.some((range) => range.start <= start && range.end >= end);
  }

  tagOf(file: string) {
    return this.#tags.get(file);
  }

  clear() {
    this.#seen.clear();
    this.#tags.clear();
  }
}

export class HashlineEditPack {
  static readonly toolName = "hashline_edit";

  readonly #options: HashlineEditPackOptions;
  readonly #mode: AkanEditMode;
  readonly store = new HashlineEditStore();

  constructor(options: HashlineEditPackOptions) {
    this.#options = options;
    const envMode = process.env.AKAN_CODE_EDIT_MODE;
    this.#mode = options.mode ?? (envMode === "legacy" ? "legacy" : "hashline");
  }

  names() {
    return this.#options.enabled && this.#mode === "hashline" ? [HashlineEditPack.toolName] : [];
  }

  extension(): InlineExtension | undefined {
    if (!this.#options.enabled) return undefined;
    return {
      name: "akan-hashline-edit",
      factory: (pi: ExtensionAPI) => {
        if (this.#mode === "hashline") this.#registerTool(pi);
        pi.on("tool_call", (event) => this.#onToolCall(event));
        pi.on("tool_result", (event) => this.#onToolResult(event));
      },
    };
  }

  #resolve(target: string) {
    return path.resolve(this.#options.cwd, target.replace(/^@/, ""));
  }

  #onToolCall(event: ToolCallEvent) {
    if (event.toolName !== "write" || this.#options.guardExistingWrite === false) return undefined;
    const target = stringArg(event.input, "path");
    if (!target) return undefined;
    const absolute = this.#resolve(target);
    if (!existsSync(absolute)) return undefined;
    try {
      if (statSync(absolute).size === 0) return undefined;
    } catch {
      return undefined;
    }
    if (this.store.hasRead(absolute)) return undefined;
    return {
      block: true,
      reason: `Refused to overwrite existing file "${target}" before reading it in this session. Call read on "${target}" first, then use ${this.#mode === "hashline" ? "hashline_edit" : "edit"} or write.`,
    };
  }

  #onToolResult(event: ToolResultEvent): ToolResultEventResult | undefined {
    if (event.toolName === "read" && !event.isError) return this.#annotateRead(event);
    if (event.toolName === "edit" && event.isError) return this.#recoverEditError(event);
    if (event.toolName === "write" && !event.isError) {
      const target = stringArg(event.input, "path");
      if (target) {
        const absolute = this.#resolve(target);
        const content = typeof event.input.content === "string" ? event.input.content : "";
        const lineCount = content ? content.split(/\r?\n/).length : 1;
        this.store.recordSeen(absolute, 1, lineCount, HashlineCore.fileTag(content));
      }
    }
    return undefined;
  }

  #annotateRead(event: ToolResultEvent): ToolResultEventResult | undefined {
    const target = stringArg(event.input, "path");
    if (!target) return undefined;
    if (event.content.some((part) => part.type !== "text")) return undefined;
    const absolute = this.#resolve(target);
    const offset =
      typeof event.input.offset === "number" && event.input.offset > 0 ? Math.floor(event.input.offset) : 1;
    const firstText = event.content.find((part): part is { type: "text"; text: string } => part.type === "text");
    if (!firstText) return undefined;
    const { body: bodyText, footer } = extractReadFooter(firstText.text);
    const rawLines = bodyText.split("\n");
    if (!rawLines.length) return undefined;

    const minLine = offset;
    const maxLine = offset + rawLines.length - 1;
    let diskLines: string[] | undefined;
    if (existsSync(absolute)) {
      try {
        const disk = readFileSync(absolute, "utf8");
        diskLines = disk.split(/\r?\n/);
        this.store.recordSeen(absolute, minLine, maxLine, HashlineCore.fileTag(disk));
      } catch {
        this.store.recordSeen(absolute, minLine, maxLine);
      }
    } else {
      this.store.recordSeen(absolute, minLine, maxLine);
    }

    if (this.#mode !== "hashline") return undefined;
    if (rawLines.some((line) => /^\d+#[A-Z]{2}\|/.test(line))) return undefined;

    const diskMatchesRaw = diskLines !== undefined && diskLines[offset - 1] === rawLines[0];
    const preNumbered = !diskMatchesRaw && isSequentiallyNumbered(rawLines, offset);
    const tagged = rawLines.map((line, idx) => {
      const num = offset + idx;
      const content = preNumbered ? (numberedLinePattern.exec(line)?.[2] ?? line) : line;
      return `${num}#${HashlineCore.lineHash(content, num)}|${content}`;
    });
    const tag = this.store.tagOf(absolute);
    const header = tag ? `[${target}#${tag}]\n` : "";
    const rest = event.content.filter((part) => part !== firstText);
    return { content: [{ type: "text", text: `${header}${tagged.join("\n")}${footer}` }, ...rest] };
  }

  #recoverEditError(event: ToolResultEvent): ToolResultEventResult | undefined {
    const text = event.content
      .filter((part): part is { type: "text"; text: string } => part.type === "text")
      .map((part) => part.text)
      .join("\n");
    if (!editErrorPattern.test(text)) return undefined;
    const hint =
      this.#mode === "hashline"
        ? "\n\n[EDIT ERROR - ACTION REQUIRED] Re-read the target lines with `read` to get fresh LINE#HH anchors, then apply your change with `hashline_edit` instead of guessing."
        : "\n\n[EDIT ERROR - ACTION REQUIRED] Re-read the file with `read` and copy the exact lines before retrying `edit`.";
    const images = event.content.filter((part) => part.type !== "text");
    return { content: [{ type: "text", text: `${text}${hint}` }, ...images] };
  }

  #registerTool(pi: ExtensionAPI) {
    pi.registerTool({
      name: HashlineEditPack.toolName,
      label: "Hashline Edit",
      description:
        "Apply one or more hash-anchored edits to a file using LINE#HH anchors returned by `read`. Prefer this over `edit` whenever you have LINE#HH anchors: it applies multiple hunks atomically bottom-up and never fails on whitespace guesses.",
      promptSnippet: "hashline_edit: apply atomic LINE#HH anchored edits to a file",
      parameters: Type.Object({
        path: Type.String({ description: "Path to the file to edit." }),
        edits: Type.Array(
          Type.Object({
            op: Type.Union([
              Type.Literal("replace"),
              Type.Literal("insert_before"),
              Type.Literal("insert_after"),
              Type.Literal("delete"),
            ]),
            anchor: Type.String({ description: "Start anchor from read output, e.g. '42#PM'." }),
            endAnchor: Type.Optional(
              Type.String({ description: "Inclusive end anchor for multi-line replace/delete." }),
            ),
            content: Type.Optional(Type.String({ description: "Replacement or inserted lines (omit for delete)." })),
          }),
          { minItems: 1 },
        ),
      }),
      execute: async (_id, params) => {
        const absolute = this.#resolve(params.path);
        if (!existsSync(absolute))
          return {
            content: [{ type: "text", text: `File not found: ${params.path}` }],
            details: undefined,
            isError: true,
          };
        const source = readFileSync(absolute, "utf8");
        const ops = params.edits as HashlineEditOp[];

        try {
          if (this.#options.enforceSeenLines !== false) {
            const unseen = this.#findUnseen(absolute, source, ops);
            if (unseen) return { content: [{ type: "text", text: unseen }], details: undefined, isError: true };
          }
          const { content, applied } = HashlineCore.apply(source, ops);
          writeFileSync(absolute, content, "utf8");
          await this.#options.onWrite?.(absolute);
          const refreshed = readFileSync(absolute, "utf8");
          const totalLines = refreshed ? refreshed.split(/\r?\n/).length : 1;
          const updatedTag = HashlineCore.fileTag(refreshed);
          this.store.recordSeen(absolute, 1, totalLines, updatedTag);
          return {
            content: [
              {
                type: "text",
                text: `Applied ${applied} edit(s) to ${params.path} [${params.path}#${updatedTag}].`,
              },
            ],
            details: undefined,
          };
        } catch (error: unknown) {
          if (error instanceof HashlineMismatchError)
            return { content: [{ type: "text", text: error.message }], details: undefined, isError: true };
          return {
            content: [{ type: "text", text: error instanceof Error ? error.message : String(error) }],
            details: undefined,
            isError: true,
          };
        }
      },
    });
  }

  #findUnseen(absolute: string, source: string, ops: HashlineEditOp[]): string | undefined {
    const lines = source.split(/\r?\n/);
    for (const op of ops) {
      const start = HashlineCore.parseRef(op.anchor);
      const end = op.endAnchor ? HashlineCore.parseRef(op.endAnchor) : start;
      if (this.store.hasSeenLines(absolute, start.line, end.line)) continue;
      const from = Math.max(1, start.line - 3);
      const to = Math.min(lines.length, end.line + 3);
      this.store.recordSeen(absolute, from, to, HashlineCore.fileTag(source));
      const snippet = lines
        .slice(from - 1, to)
        .map((line, idx) => `${from + idx}#${HashlineCore.lineHash(line, from + idx)}|${line}`)
        .join("\n");
      return `Lines ${start.line}-${end.line} were not read in this session yet. Current context (now marked seen — retry with these anchors):\n${snippet}`;
    }
    return undefined;
  }
}
