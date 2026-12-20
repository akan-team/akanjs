import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { CliError } from "../util/cliError";
import { Formatter, parseBiomeReport } from "./formatter";
import { type LintDiagnostic, Linter } from "./linter";
import { WithheldEnvFile } from "./withheldEnvFile";

export interface LintCheckOptions {
  root: string;
  targets: string[];
  configPath: string | null;
  write: boolean;
  typeAware: boolean;
  //? 0 shows every diagnostic.
  maxDiagnostics: number;
  color: boolean;
  print: (text: string) => void;
}

//* Biome formats and `bun lint` reports. Biome's own report quotes source lines, so its first run writes the fixes and
//* reads the JSON report, and Biome prints again only the files that have any; a `bun lint` finding is printed from its
//* report. An env file's diagnostics are printed by position and rule alone.
export class LintCheck {
  static readonly #groupSize = 100;
  static readonly #summary = /^(?:Checked \d+ files? in |Found \d+ (?:errors?|warnings?|info))/;
  // eslint-disable-next-line eslint/no-control-regex -- an ANSI colour sequence starts with the escape character
  static readonly #colour = /\u001b\[[0-9;]*m/g;
  static readonly #paint = { error: "\u001b[31m", warning: "\u001b[33m", information: "\u001b[34m", hint: "" };

  static async run({ root, targets, configPath, write, typeAware, maxDiagnostics, color, print }: LintCheckOptions) {
    Linter.assertConfigured(root);
    const formatted = await LintCheck.#formatted(root, targets, configPath, write);
    const linted = LintCheck.#errorsFirst(await Linter.run({ root, targets, typeAware }));
    const shown = [...formatted, ...linted];
    const fromEnv = shown.filter((diagnostic) => LintCheck.#inEnv(diagnostic));
    let remaining = maxDiagnostics > 0 ? maxDiagnostics : Number.POSITIVE_INFINITY;
    for (const diagnostic of fromEnv.slice(0, remaining)) print(LintCheck.#line(diagnostic));
    let hidden = Math.max(0, fromEnv.length - remaining);
    remaining -= Math.min(fromEnv.length, remaining);
    const rest = formatted.filter((diagnostic) => !LintCheck.#inEnv(diagnostic));
    for (const group of LintCheck.#groups(rest)) {
      if (remaining <= 0) {
        hidden += group.count;
        continue;
      }
      print(await LintCheck.#biomeReportOf(root, configPath, group.files, remaining, color));
      remaining -= Math.min(group.count, remaining);
    }
    for (const diagnostic of rest.filter(({ location }) => !location?.path)) print(diagnostic.message);
    const sources = new Map<string, string[]>();
    for (const diagnostic of linted.filter((diagnostic) => !LintCheck.#inEnv(diagnostic))) {
      if (remaining <= 0) {
        hidden += 1;
        continue;
      }
      print(LintCheck.#finding(root, diagnostic, sources, color));
      remaining -= 1;
    }
    if (hidden) print(`${hidden} more diagnostics are not shown; --max-diagnostics 0 shows them all.`);
    const count = (severity: string) => shown.filter((diagnostic) => diagnostic.severity === severity).length;
    for (const [severity, noun] of [
      ["error", "error"],
      ["warning", "warning"],
      ["information", "info"],
    ] as const)
      if (count(severity))
        print(`Found ${count(severity)} ${noun}${count(severity) === 1 || noun === "info" ? "" : "s"}.`);
    const errors = count("error");
    if (errors) throw new CliError("checkFailed", `Lint found ${errors} error${errors === 1 ? "" : "s"}.`);
  }

  static async #formatted(root: string, targets: string[], configPath: string | null, write: boolean) {
    const { stdout, stderr, exitCode } = await Formatter.check({ root, targets, configPath, write });
    try {
      return (parseBiomeReport(stdout).diagnostics ?? []).filter(({ severity }) => severity !== "hint");
    } catch {
      const cause = (stderr || stdout).trim();
      throw new CliError(
        "failed",
        cause && !WithheldEnvFile.namesEnvFile(cause)
          ? cause
          : `Biome exited with ${exitCode} and gave no report that could be read.`,
      );
    }
  }

  static async #biomeReportOf(
    root: string,
    configPath: string | null,
    files: string[],
    remaining: number,
    color: boolean,
  ) {
    const [biome, ...biomeArgs] = Formatter.biomeCommand(root);
    const proc = Bun.spawn(
      [
        biome,
        ...biomeArgs,
        "check",
        //? Biome shows 20 diagnostics unless told otherwise.
        `--max-diagnostics=${Number.isFinite(remaining) ? remaining : "none"}`,
        ...(color ? ["--colors=force"] : []),
        //? Pinned: without it a malformed biome.json makes Biome fall back to discovery and name the wrong file.
        ...(configPath ? ["--config-path", configPath] : []),
        ...files,
      ],
      { cwd: root, stdout: "pipe", stderr: "pipe" },
    );
    const [out, err] = await Promise.all([
      new Response(proc.stdout).text(),
      new Response(proc.stderr).text(),
      proc.exited,
    ]);
    return LintCheck.withoutSummary(`${out}${err}`);
  }

  //? Each group's summary counts only its own files; the one printed at the end counts the whole run.
  static withoutSummary(text: string) {
    return text
      .split("\n")
      .filter((line) => !LintCheck.#summary.test(line.replace(LintCheck.#colour, "")))
      .join("\n")
      .trim();
  }

  static #inEnv(diagnostic: LintDiagnostic) {
    return WithheldEnvFile.isEnvFile(diagnostic.location?.path?.replaceAll("\\", "/"));
  }

  static #errorsFirst(diagnostics: LintDiagnostic[]) {
    return [
      ...diagnostics.filter(({ severity }) => severity === "error"),
      ...diagnostics.filter(({ severity }) => severity !== "error"),
    ];
  }

  static #groups(diagnostics: LintDiagnostic[]) {
    const counts = new Map<string, number>();
    for (const { location } of diagnostics)
      if (location?.path) counts.set(location.path, (counts.get(location.path) ?? 0) + 1);
    const entries = [...counts];
    return Array.from({ length: Math.ceil(entries.length / LintCheck.#groupSize) }, (_, index) => {
      const slice = entries.slice(index * LintCheck.#groupSize, (index + 1) * LintCheck.#groupSize);
      return { files: slice.map(([file]) => file), count: slice.reduce((sum, [, count]) => sum + count, 0) };
    });
  }

  static #position({ location }: LintDiagnostic) {
    return `${location?.path?.replaceAll("\\", "/")}:${location?.start?.line ?? 0}:${location?.start?.column ?? 0}`;
  }

  static #line(diagnostic: LintDiagnostic) {
    return `${LintCheck.#position(diagnostic)} ${diagnostic.severity} ${diagnostic.category ?? "lint"} - ${WithheldEnvFile.note}`;
  }

  static #finding(root: string, diagnostic: LintDiagnostic, sources: Map<string, string[]>, color: boolean) {
    const { severity, category, message, location } = diagnostic;
    const level = color ? `${LintCheck.#paint[severity]}${severity}\u001b[0m` : severity;
    const head = `${LintCheck.#position(diagnostic)} ${level} ${category ?? "lint"}`;
    const source = LintCheck.#sourceLine(root, location?.path, location?.start?.line, sources);
    return [head, ...(source === null ? [] : [`  ${location?.start?.line} | ${source}`]), `  ${message}`, ""].join(
      "\n",
    );
  }

  static #sourceLine(root: string, file: string | undefined, line: number | undefined, sources: Map<string, string[]>) {
    if (!file || !line) return null;
    const absolute = path.resolve(root, file);
    if (!sources.has(absolute))
      sources.set(absolute, existsSync(absolute) ? readFileSync(absolute, "utf8").split("\n") : []);
    return sources.get(absolute)?.[line - 1]?.trim() ?? null;
  }
}
