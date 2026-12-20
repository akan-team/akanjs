import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { CliError } from "../util/cliError";
import { Formatter } from "./formatter";
import { type LintDiagnostic, Linter } from "./linter";
import { WithheldEnvFile } from "./withheldEnvFile";

export interface LintCheckOptions {
  root: string;
  targets: string[];
  write: boolean;
  typeAware: boolean;
  //? 0 shows every diagnostic.
  maxDiagnostics: number;
  color: boolean;
  print: (text: string) => void;
}

//* `bun fmt` formats and `bun lint` reports. Neither report is printed as it comes: `bun fmt` quotes the line of a
//* syntax error, so a finding is printed from its position, and an env file's by position and rule alone.
export class LintCheck {
  static readonly #paint = { error: "\u001b[31m", warning: "\u001b[33m", information: "\u001b[34m", hint: "" };

  static async run({ root, targets, write, typeAware, maxDiagnostics, color, print }: LintCheckOptions) {
    Linter.assertConfigured(root);
    const formatted = await LintCheck.#formatted(root, targets, write);
    const linted = LintCheck.#errorsFirst(await Linter.run({ root, targets, typeAware }));
    const shown = [...formatted, ...linted];
    const fromEnv = shown.filter((diagnostic) => LintCheck.#inEnv(diagnostic));
    const rest = shown.filter((diagnostic) => !LintCheck.#inEnv(diagnostic));
    const limit = maxDiagnostics > 0 ? maxDiagnostics : Number.POSITIVE_INFINITY;
    const sources = new Map<string, string[]>();
    for (const diagnostic of fromEnv.slice(0, limit)) print(LintCheck.#line(diagnostic));
    for (const diagnostic of rest.slice(0, Math.max(0, limit - fromEnv.length)))
      print(LintCheck.#finding(root, diagnostic, sources, color));
    const hidden = Math.max(0, shown.length - limit);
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

  static async #formatted(root: string, targets: string[], write: boolean): Promise<LintDiagnostic[]> {
    const { files, diagnostics } = await Formatter.run({ root, targets, write });
    if (write) return diagnostics;
    return [
      ...diagnostics,
      ...files.map((file) => ({
        severity: "error" as const,
        category: "format",
        message: "The file is not formatted. `akan lint` writes it, as `bun fmt --no-script <file>` does.",
        location: { path: file },
      })),
    ];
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

  static #position({ location }: LintDiagnostic) {
    return `${location?.path?.replaceAll("\\", "/")}:${location?.start?.line ?? 0}:${location?.start?.column ?? 0}`;
  }

  static #line(diagnostic: LintDiagnostic) {
    return `${LintCheck.#position(diagnostic)} ${diagnostic.severity} ${diagnostic.category ?? "lint"} - ${WithheldEnvFile.note}`;
  }

  static #finding(root: string, diagnostic: LintDiagnostic, sources: Map<string, string[]>, color: boolean) {
    const { severity, category, message, help, location } = diagnostic;
    const level = color ? `${LintCheck.#paint[severity]}${severity}\u001b[0m` : severity;
    const head = `${LintCheck.#position(diagnostic)} ${level} ${category ?? "lint"}`;
    const source = LintCheck.#sourceLine(root, location?.path, location?.start?.line, sources);
    return [
      head,
      ...(source === null ? [] : [`  ${location?.start?.line} | ${source}`]),
      `  ${message}`,
      ...(help ? [`  help: ${help}`] : []),
      "",
    ].join("\n");
  }

  static #sourceLine(root: string, file: string | undefined, line: number | undefined, sources: Map<string, string[]>) {
    if (!file || !line) return null;
    const absolute = path.resolve(root, file);
    if (!sources.has(absolute))
      sources.set(absolute, existsSync(absolute) ? readFileSync(absolute, "utf8").split("\n") : []);
    return sources.get(absolute)?.[line - 1]?.trim() ?? null;
  }
}
