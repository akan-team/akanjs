import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { AkanCli } from "./akanCli";
import { type BunRun, BunRuntime } from "./bunRuntime";
import { WithheldEnvFile } from "./withheldEnvFile";

export interface LintPosition {
  line: number;
  character: number;
}

export interface LintFinding {
  severity: "error" | "warning";
  message: string;
  help?: string;
  rule?: string;
  url?: string;
  start: LintPosition;
  end: LintPosition;
}

export type LintOutcome = { findings: LintFinding[] } | { error: string };

export interface LintRequest {
  bun: string;
  root: string;
  fileName: string;
  signal?: AbortSignal;
}

interface BunLintEntry {
  message?: unknown;
  help?: unknown;
  code?: unknown;
  url?: unknown;
  severity?: unknown;
  filename?: unknown;
  labels?: { span?: { offset?: unknown; length?: unknown; line?: unknown } }[];
}

const textOf = (value: unknown) => (typeof value === "string" && value ? value : undefined);

const numberOf = (value: unknown) => (typeof value === "number" && value >= 0 ? value : undefined);

export class LintReport {
  static readonly configFile = "oxlint.config.ts";
  static readonly #timeoutMs = 30_000;

  //? Without a config `bun lint` runs its own default rule set, which reports sites no workspace rule asks for.
  static isConfigured(root: string) {
    return existsSync(path.join(root, LintReport.configFile));
  }

  static accepts(root: string, fileName: string) {
    return (
      BunRuntime.relativeOf(root, fileName) !== null &&
      !WithheldEnvFile.isEnvFile(fileName) &&
      LintReport.isConfigured(root)
    );
  }

  static argsOf(relative: string) {
    return [
      "lint",
      //? A `lint` script in package.json would run in place of the linter.
      "--no-script",
      "--no-type-aware",
      "--no-error-on-unmatched-pattern",
      "-f",
      "json",
      relative.startsWith("-") ? `.${path.sep}${relative}` : relative,
    ];
  }

  //? The report names a rule as `plugin(rule)`; a suppression comment and the config name it `plugin/rule`.
  static ruleIdOf(code: string) {
    const open = code.indexOf("(");
    return open > 0 && code.endsWith(")") ? `${code.slice(0, open)}/${code.slice(open + 1, -1)}` : code;
  }

  static parse(stdout: string): BunLintEntry[] | null {
    const report = AkanCli.jsonOf(stdout);
    const diagnostics = typeof report === "object" && report !== null && "diagnostics" in report && report.diagnostics;
    return Array.isArray(diagnostics)
      ? diagnostics.filter((entry): entry is BunLintEntry => typeof entry === "object" && entry !== null)
      : null;
  }

  //? A span counts UTF-8 bytes, the byte order mark included; the editor counts UTF-16 units per line without it.
  static positionAt(bytes: Buffer, offset: number): LintPosition {
    const before = bytes
      .subarray(0, offset)
      .toString("utf8")
      .replace(/^\uFEFF/, "");
    let line = 0;
    let lineStart = 0;
    for (const lineBreak of before.matchAll(/\r\n|\r|\n/g)) {
      line++;
      lineStart = lineBreak.index + lineBreak[0].length;
    }
    return { line, character: before.length - lineStart };
  }

  static findingsOf(entries: BunLintEntry[], text: string): LintFinding[] {
    const bytes = Buffer.from(text, "utf8");
    return entries.map((entry): LintFinding => {
      const span = entry.labels?.[0]?.span;
      const offset = numberOf(span?.offset);
      const line = numberOf(span?.line);
      const start =
        offset !== undefined
          ? LintReport.positionAt(bytes, offset)
          : { line: Math.max((line ?? 1) - 1, 0), character: 0 };
      const code = textOf(entry.code);
      const url = textOf(entry.url);
      return {
        severity: entry.severity === "error" ? "error" : "warning",
        message: textOf(entry.message) ?? "",
        ...(textOf(entry.help) ? { help: textOf(entry.help) } : {}),
        ...(code ? { rule: LintReport.ruleIdOf(code) } : {}),
        ...(url?.startsWith("https://") ? { url } : {}),
        start,
        end: offset !== undefined ? LintReport.positionAt(bytes, offset + (numberOf(span?.length) ?? 0)) : start,
      };
    });
  }

  //? A config that fails to load is explained on stdout, in the same shape a syntax error takes on stderr.
  static errorOf({ code, stdout, stderr }: BunRun) {
    const messages = BunRuntime.errorsOf(`${stderr}\n${stdout}`).map((error) => error.message);
    return messages.length && !messages.some((message) => WithheldEnvFile.namesEnvFile(message))
      ? messages.join(" ")
      : code === null
        ? "bun lint did not finish."
        : `bun lint exited with ${code} and gave no report.`;
  }

  //? `bun lint` reads the file from disk, so its spans are placed on the text read here, not on an unsaved buffer.
  static async run({ bun, root, fileName, signal }: LintRequest): Promise<LintOutcome | null> {
    const relative = BunRuntime.relativeOf(root, fileName);
    if (relative === null || !LintReport.accepts(root, fileName)) return null;
    let text: string;
    try {
      text = readFileSync(fileName, "utf8");
    } catch {
      return { findings: [] };
    }
    const result = await BunRuntime.exec(bun, LintReport.argsOf(relative), {
      cwd: root,
      signal,
      timeoutMs: LintReport.#timeoutMs,
    });
    const entries = LintReport.parse(result.stdout);
    if (!entries) return { error: LintReport.errorOf(result) };
    const mine = entries.filter((entry) => {
      const reported = textOf(entry.filename);
      return !reported || path.resolve(root, reported) === path.resolve(fileName);
    });
    return { findings: LintReport.findingsOf(mine, text) };
  }
}
