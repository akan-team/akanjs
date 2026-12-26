import { existsSync } from "node:fs";
import path from "node:path";
import { RemovedOptions } from "../typecheck/removedOptions";
import { BoundedChild } from "../util/boundedChild";
import { CliError } from "../util/cliError";
import { CommandLine } from "./commandLine";
import { WithheldEnvFile } from "./withheldEnvFile";

export type LintSeverity = "error" | "warning" | "information" | "hint";

export interface LintPosition {
  line: number;
  column: number;
}

export interface LintDiagnostic {
  severity: LintSeverity;
  message: string;
  help?: string;
  category?: string;
  location?: {
    path?: string;
    start?: LintPosition;
    end?: LintPosition;
    //? `bun lint` gives a span in UTF-8 bytes and no end position.
    bytes?: { offset: number; length: number };
  };
}

export interface LintReport {
  summary?: {
    changed?: number;
    errors?: number;
    warnings?: number;
    infos?: number;
  };
  diagnostics?: LintDiagnostic[];
}

export interface LintRunOptions {
  root: string;
  targets: string[];
  typeAware: boolean;
}

interface BunLintDiagnostic {
  message?: string;
  help?: string;
  code?: string;
  severity?: string;
  filename?: string;
  labels?: { span?: { offset?: number; length?: number; line?: number; column?: number } }[];
}

export class Linter {
  static readonly configFile = "oxlint.config.ts";
  static readonly tsconfigError = "typescript/tsconfig-error";
  static readonly workspaceConfig =
    'import { akan } from "@akanjs/devkit/lint";\n\nexport default akan.compose(akan.base, akan.typeAware);\n';

  static isConfigured(root: string) {
    return existsSync(path.join(root, Linter.configFile));
  }

  //? Without a config `bun lint` runs its own default rule set, which reports hundreds of sites no akan rule asks for.
  static assertConfigured(root: string) {
    if (Linter.isConfigured(root)) return;
    throw new CliError(
      "refused",
      `No ${Linter.configFile} at the workspace root. Lint runs on \`bun lint\` with the rules of @akanjs/devkit/lint: run \`akan repair lint\` to move the workspace off Biome.`,
    );
  }

  static async run({ root, targets, typeAware }: LintRunOptions): Promise<LintDiagnostic[]> {
    Linter.assertConfigured(root);
    const diagnostics: LintDiagnostic[] = [];
    for (const batch of CommandLine.batchArgs(targets.map((target) => Linter.#relative(root, target))))
      diagnostics.push(...(await Linter.#runBatch(root, batch, typeAware)));
    return Linter.#tsconfigErrorsPlaced(root, diagnostics);
  }

  //? `bun lint` reads each project as TypeScript 7 does. It repeats what a shared tsconfig sets for every project below
  //? it, and says what is wrong under `help` alone.
  static #tsconfigErrorsPlaced(root: string, diagnostics: LintDiagnostic[]) {
    const isTsconfigError = ({ category, help }: LintDiagnostic) => category === Linter.tsconfigError && !!help;
    const placed = diagnostics
      .filter(isTsconfigError)
      .flatMap((diagnostic) => Linter.#tsconfigErrorsOf(root, diagnostic))
      .map((diagnostic) => [JSON.stringify(diagnostic), diagnostic] as const);
    return [...new Map(placed).values(), ...diagnostics.filter((diagnostic) => !isTsconfigError(diagnostic))];
  }

  static #tsconfigErrorsOf(root: string, { severity, category, location, help: cause = "" }: LintDiagnostic) {
    const { line = 0, column: col = 0 } = location?.start ?? {};
    const blamed = { file: location?.path ?? null, line, col, code: Linter.tsconfigError, message: cause };
    return RemovedOptions.placed({ ...blamed, severity: "error" }, root).map((record): LintDiagnostic => {
      const [said = "", ...help] = record.message.split("\n").map((text) => text.trim());
      return {
        severity,
        category,
        message: `Invalid tsconfig, so the rules that read types skipped its files: ${said}`,
        ...(help.length ? { help: help.join(" ") } : {}),
        location: {
          ...(record.file ? { path: record.file } : {}),
          ...(record.line ? { start: { line: record.line, column: record.col } } : {}),
        },
      };
    });
  }

  static async #runBatch(root: string, targets: string[], typeAware: boolean): Promise<LintDiagnostic[]> {
    const { stdout, stderr, exitCode, signalCode } = await BoundedChild.run(
      [
        process.execPath,
        "lint",
        //? A `lint` script in package.json would run in place of the linter.
        "--no-script",
        "--no-error-on-unmatched-pattern",
        typeAware ? "--type-aware" : "--no-type-aware",
        "-f",
        "json",
        ...targets,
      ],
      { name: "bun lint", cwd: root },
    );
    const report = Linter.parseReport(stdout);
    if (report) return report;
    const cause = (stderr || stdout).trim();
    throw new CliError(
      "failed",
      cause && !WithheldEnvFile.namesEnvFile(cause)
        ? cause
        : `bun lint ${signalCode ? `was killed by ${signalCode}` : `exited with ${exitCode}`} and gave no report that could be read.`,
    );
  }

  static parseReport(output: string): LintDiagnostic[] | null {
    const start = output.indexOf("{");
    if (start === -1) return null;
    try {
      const parsed = JSON.parse(output.slice(start)) as { diagnostics?: BunLintDiagnostic[] };
      return Array.isArray(parsed.diagnostics) ? parsed.diagnostics.map((entry) => Linter.#diagnosticOf(entry)) : null;
    } catch {
      return null;
    }
  }

  //? The report names a rule as `plugin(rule)`; a suppression comment and the config name it `plugin/rule`.
  static ruleIdOf(code: string) {
    const open = code.indexOf("(");
    return open > 0 && code.endsWith(")") ? `${code.slice(0, open)}/${code.slice(open + 1, -1)}` : code;
  }

  static #diagnosticOf({ message, help, code, severity, filename, labels }: BunLintDiagnostic): LintDiagnostic {
    const span = labels?.[0]?.span;
    return {
      severity: severity === "error" ? "error" : "warning",
      message: message ?? "",
      ...(help ? { help } : {}),
      ...(code ? { category: Linter.ruleIdOf(code) } : {}),
      location: {
        ...(filename ? { path: filename.replaceAll("\\", "/") } : {}),
        ...(span?.line ? { start: { line: span.line, column: span.column ?? 0 } } : {}),
        ...(span?.offset !== undefined ? { bytes: { offset: span.offset, length: span.length ?? 0 } } : {}),
      },
    };
  }

  static #relative(root: string, target: string) {
    const relative = path.relative(root, path.resolve(root, target));
    return relative === "" ? "." : relative.startsWith("..") || path.isAbsolute(relative) ? target : relative;
  }
}
