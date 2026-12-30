import { existsSync } from "node:fs";
import path from "node:path";
import { type SourceComment, SourceComments } from "../quality/sourceComments";
import { devkitAssetDir } from "../util/devkitAssets";
import { loadTypescript } from "../util/loadTypescript";
import type { VerifyDiagnostic } from "./verifyDiagnostics";

export interface AddedComment {
  text: string;
  diagnostic: VerifyDiagnostic;
}

/** By file, the lines that are new; `undefined` for a file git does not track, all of which is. */
export type AddedLines = Map<string, Set<number> | undefined>;

export class VerifyComments {
  static readonly code = "akan.comment.added";
  static readonly fix =
    "keep only a fact the code cannot say (vendor quirk, constraint, security, domain meaning, rejected alternative); delete the rest";
  static readonly todoFix = "do what it says and take it out, or name its issue: // TODO: https://…";
  static readonly #todo = /^(\/\/|\/\*+)\s*TODO\b/;
  static readonly #codeFile = /\.[cm]?[jt]sx?$/;
  static readonly #trackedTodo = /^(\/\/|\/\*+)\s*TODO:?\s*https?:\/\/\S[^\n]*$/;
  static readonly #transition =
    /^\/\/[?*]?\s*[\w*]+(?:\s*[|,/]\s*\w+)*(?:\s*(?:<?->|→|↔)\s*\w+(?:\s*[|,/]\s*\w+)*)+(?::\s[^\n]*|\.)?$/;
  static #templateCommentsLoad: Promise<Set<string>> | undefined;

  static async added(root: string, files: string[]): Promise<VerifyDiagnostic[]> {
    return VerifyComments.advised(await VerifyComments.found(root, files));
  }

  /** Each kind of comment carries its advice once, on the first of its kind. */
  static advised(comments: AddedComment[]): VerifyDiagnostic[] {
    const isTodo = (comment: AddedComment) => VerifyComments.#todo.test(comment.text);
    const todo = comments.find(isTodo);
    const other = comments.find((comment) => !isTodo(comment));
    if (todo) todo.diagnostic.fix = VerifyComments.todoFix;
    if (other) other.diagnostic.fix = VerifyComments.fix;
    return comments.map((comment) => comment.diagnostic);
  }

  /** With `own`, only a comment that touches one of those lines as well. */
  static async found(root: string, files: string[], own: AddedLines | null = null): Promise<AddedComment[]> {
    const code = files.filter((file) => VerifyComments.#codeFile.test(file) && existsSync(path.join(root, file)));
    if (!code.length) return [];
    const changed = await VerifyComments.linesSince("HEAD", root, code);
    if (!changed) return [];
    const typescript = await loadTypescript();
    const templateComments = await VerifyComments.#loadTemplateComments();
    const found: AddedComment[] = [];
    for (const file of code) {
      const lines = changed.get(file);
      const ownLines = own?.get(file);
      if (lines?.size === 0 || ownLines?.size === 0) continue;
      const text = await Bun.file(path.join(root, file)).text();
      const { TS, TSX } = typescript.ts.ScriptKind;
      const source = typescript.parseSource(file, text, file.endsWith("x") ? TSX : TS);
      for (const comment of SourceComments.of(typescript, source)) {
        if (SourceComments.isDirective(comment)) continue;
        if (VerifyComments.#trackedTodo.test(comment.raw) || VerifyComments.#transition.test(comment.raw)) continue;
        if (VerifyComments.#scaffolded(comment, templateComments)) continue;
        if ([lines, ownLines].some((among) => among && !VerifyComments.#touches(comment, among))) continue;
        found.push({
          text: comment.raw,
          diagnostic: {
            step: "lint",
            file,
            line: comment.line,
            col: comment.col,
            code: VerifyComments.code,
            severity: "warning",
            message: VerifyComments.#excerpt(comment.raw),
          },
        });
      }
    }
    return found;
  }

  //? A scaffold writes into new, untracked files, so the diff alone would count every comment its templates carry.
  static #scaffolded(comment: SourceComment, templateComments: Set<string>) {
    return comment.raw.split("\n").every((line) => !line.trim() || templateComments.has(line.trim()));
  }

  //? A template emits its comments from inside template literals and quoted strings: hence the `\n` split and unescape.
  static #loadTemplateComments(): Promise<Set<string>> {
    VerifyComments.#templateCommentsLoad ??= (async () => {
      const comments = new Set<string>();
      const root = devkitAssetDir("templates");
      if (!existsSync(root)) return comments;
      for (const file of new Bun.Glob("**/*.{ts,tsx,template}").scanSync({ cwd: root, dot: true }))
        for (const raw of (await Bun.file(path.join(root, file)).text()).split(/\n|\\n/)) {
          const line = raw.replace(/\\([`$\\])/g, "$1").trim();
          for (const { index } of line.matchAll(/\/\/|\/\*|^\*/g)) comments.add(line.slice(index).trim());
        }
      return comments;
    })();
    return VerifyComments.#templateCommentsLoad;
  }

  static #touches(comment: SourceComment, lines: Set<number>) {
    for (let line = comment.line; line <= comment.lastLine; line++) if (lines.has(line)) return true;
    return false;
  }

  static #excerpt(comment: string) {
    const first = comment.split("\n").find((line) => line.replace(/^[\s/*]+/, "").trim()) ?? comment;
    const flat = first.replace(/\s+/g, " ").trim();
    return flat.length <= 60 ? flat : `${flat.slice(0, 59)}…`;
  }

  static async linesSince(tree: string, root: string, files: string[]): Promise<AddedLines | null> {
    const tracked = await VerifyComments.#git(root, ["ls-files", "-z", "--", ...files]);
    const diff = await VerifyComments.#git(root, [
      "-c",
      "core.quotePath=false",
      "diff",
      "-U0",
      "--no-color",
      "--no-ext-diff",
      "--relative",
      tree,
      "--",
      ...files,
    ]);
    if (tracked === null || diff === null) return null;
    const trackedFiles = new Set(tracked.split("\0").filter(Boolean));
    const added = VerifyComments.parseDiff(diff);
    return new Map(
      files.map((file) => [file, trackedFiles.has(file) ? (added.get(file) ?? new Set<number>()) : undefined]),
    );
  }

  static parseDiff(diff: string) {
    const added = new Map<string, Set<number>>();
    let current: Set<number> | null = null;
    for (const line of diff.split("\n")) {
      if (line.startsWith("+++ ")) {
        const file = line.slice(4).replace(/^b\//, "");
        current = file === "/dev/null" ? null : new Set<number>();
        if (current) added.set(file, current);
        continue;
      }
      const [, from, length] = line.match(/^@@ -\d+(?:,\d+)? \+(\d+)(?:,(\d+))? @@/) ?? [];
      if (from === undefined || !current) continue;
      const start = Number(from);
      const count = length === undefined ? 1 : Number(length);
      for (let offset = 0; offset < count; offset++) current.add(start + offset);
    }
    return added;
  }

  static async #git(root: string, args: string[]) {
    const proc = Bun.spawn(["git", ...args], { cwd: root, stdout: "pipe", stderr: "ignore" });
    const [stdout, code] = await Promise.all([new Response(proc.stdout).text(), proc.exited]);
    return code === 0 ? stdout : null;
  }
}
