import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { type BunRun, BunRuntime } from "./bunRuntime";
import { WithheldEnvFile } from "./withheldEnvFile";

export type FmtOutcome =
  | { kind: "formatted"; text: string }
  | { kind: "unchanged" }
  | { kind: "failed"; message: string; line?: number; column?: number };

export interface FmtRequest {
  bun: string;
  root: string;
  fileName: string;
  text: string;
  signal?: AbortSignal;
}

export class FmtDocument {
  static readonly configFile = "bunfig.toml";
  static readonly #table = /^[ \t]*\[fmt\][ \t]*(?:#.*)?$/m;
  static readonly #timeoutMs = 10_000;

  //? Without the table `bun fmt` formats at 80 columns in Prettier's style, so a workspace without one is left alone.
  static isConfigured(root: string) {
    try {
      return FmtDocument.#table.test(readFileSync(path.join(root, FmtDocument.configFile), "utf8"));
    } catch {
      return false;
    }
  }

  static accepts(root: string, fileName: string) {
    return (
      BunRuntime.relativeOf(root, fileName) !== null &&
      !WithheldEnvFile.isEnvFile(fileName) &&
      FmtDocument.isConfigured(root)
    );
  }

  static argsOf(root: string, relative: string) {
    return [
      "fmt",
      //? A `fmt` script in package.json would run in place of the formatter.
      "--no-script",
      `--stdin-filepath=${relative}`,
      //? Under the oxfmt flavor a path given by name is formatted even when .gitignore lists it, unless this names the file.
      ...(existsSync(path.join(root, ".gitignore")) ? ["--ignore-path=.gitignore"] : []),
    ];
  }

  static failureOf({ code, stdout, stderr }: BunRun): FmtOutcome {
    const error = BunRuntime.errorsOf(`${stderr}\n${stdout}`).at(0);
    return error && !WithheldEnvFile.namesEnvFile(error.message)
      ? { kind: "failed", ...error }
      : { kind: "failed", message: code === null ? "bun fmt did not finish." : `bun fmt exited with ${code}.` };
  }

  static async run({ bun, root, fileName, text, signal }: FmtRequest): Promise<FmtOutcome | null> {
    const relative = BunRuntime.relativeOf(root, fileName);
    if (relative === null || !FmtDocument.accepts(root, fileName)) return null;
    const result = await BunRuntime.exec(bun, FmtDocument.argsOf(root, relative), {
      cwd: root,
      input: text,
      signal,
      timeoutMs: FmtDocument.#timeoutMs,
    });
    if (result.code !== 0) return FmtDocument.failureOf(result);
    if (result.stdout === text) return { kind: "unchanged" };
    //? Taking an empty answer as the formatted text would delete the document's code on save.
    if (!result.stdout.trim() && text.trim()) return { kind: "failed", message: "bun fmt printed nothing." };
    return { kind: "formatted", text: result.stdout };
  }
}
