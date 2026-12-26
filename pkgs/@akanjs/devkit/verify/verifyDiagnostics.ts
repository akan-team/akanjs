import { readFileSync } from "node:fs";
import path from "node:path";
import type { RouteJsBudgetWarning } from "../app/routeJsBudget";
import { type LintDiagnostic, Linter } from "../lint/linter";
import { WithheldEnvFile } from "../lint/withheldEnvFile";
import type { MaintainabilityReport } from "../quality/maintainabilityReport";
import type { QualityWarning } from "../quality/qualityScanner";
import type { RouteRuntimeWarning } from "../transforms/routeRuntimeCosts";
import { BunOnlyErrors } from "../typecheck/bunOnlyErrors";
import type { TypecheckRecord } from "../typecheck/typeChecker";
import { NewName } from "../workflow/newName";

export type VerifyStepName = "sync" | "lint" | "typecheck" | "native" | "server" | "build" | "ssr";

export interface VerifyDiagnostic {
  step: VerifyStepName;
  file: string | null;
  line: number;
  col: number;
  code: string;
  severity: "error" | "warning";
  message: string;
  /** What TypeScript adds under the message: each line says why the one above it holds, and the last one is the cause. */
  detail?: string;
  fix?: string;
}

type MaintainabilityEntry = ReturnType<typeof MaintainabilityReport.entriesOf>[number];

export class VerifyDiagnostics {
  static fromTypecheck(records: TypecheckRecord[]): VerifyDiagnostic[] {
    return records.map((record) => {
      const [message = "", ...chain] = record.message.split("\n");
      const detail = chain.join("\n").trimEnd();
      return {
        step: "typecheck",
        file: record.file,
        line: record.line,
        col: record.col,
        code: record.code,
        severity: record.severity,
        ...(VerifyDiagnostics.#dictionaryKeyMiss(message) ??
          VerifyDiagnostics.#handlerMiss(record.message) ?? { message, ...(detail ? { detail } : {}) }),
      };
    });
  }

  static fromBunOnly(records: TypecheckRecord[]): VerifyDiagnostic[] {
    if (!records.length) return [];
    const said: VerifyDiagnostic = {
      step: "typecheck",
      file: "package.json",
      line: 0,
      col: 0,
      code: "akan.typechecker",
      severity: "warning",
      message: `tsc passes and \`bun check\` (TypeScript 7) does not: the typecheck warnings here are its errors.`,
      fix: `mend them, ${BunOnlyErrors.wayBack}`,
    };
    return [said, ...VerifyDiagnostics.fromTypecheck(records)];
  }

  //? `endpoint()` names the key in the type it refuses with, at the end of a line that spells the whole builder out.
  static #handlerMiss(message: string): { message: string; fix: string } | null {
    const keys = new Set([...message.matchAll(/"([\w$]+) has no \.exec\(\)"/g)].map(([, key]) => key));
    if (!keys.size) return null;
    return {
      message: `${[...keys].join(", ")}: declared with no .exec(), which also hides every other name of this signal`,
      fix: "end each with .exec(…); only a pubsub may go without one",
    };
  }

  //? TS cuts the dictionary's key union short (`... 47 more ...`), so the missing key is the only useful part.
  static readonly #dictionaryKeyArg =
    /^(?:Argument of type|Type) '"([\w$-]+)\.([\w$.-]+)"' is not assignable to (?:parameter of )?type '(?:"base\.|ServiceTranslatorKey<"base")/;

  static #dictionaryKeyMiss(message: string): { message: string; fix: string } | null {
    const [, refName, key] = message.match(VerifyDiagnostics.#dictionaryKeyArg) ?? [];
    if (!refName || !key) return null;
    const dictionaryFile = `${refName}.dictionary.ts`;
    if (key.startsWith("error."))
      return {
        message: `"${refName}.${key}" is not an error key of the ${refName} dictionary`,
        fix: `add ${key.slice("error.".length)}: [en, ko] to .error({}) in ${dictionaryFile} (a service module's dictionary must be a serviceDictionary)`,
      };
    return {
      message: `"${refName}.${key}" is not a key of the ${refName} dictionary`,
      fix: `check the spelling, or add ${key}: [en, ko] to .translate({}) in ${dictionaryFile}; one-off text takes l.trans({ en, ko })`,
    };
  }

  static fromLint(diagnostics: LintDiagnostic[], root?: string): VerifyDiagnostic[] {
    return diagnostics
      .filter((diagnostic) => diagnostic.severity === "error" || diagnostic.severity === "warning")
      .map((diagnostic) => {
        const file = diagnostic.location?.path?.replaceAll("\\", "/") ?? null;
        return {
          step: "lint",
          file,
          line: diagnostic.location?.start?.line ?? 0,
          col: diagnostic.location?.start?.column ?? 0,
          code: diagnostic.category ?? "lint",
          severity: diagnostic.severity === "error" ? "error" : "warning",
          ...(WithheldEnvFile.isEnvFile(file ?? undefined)
            ? { message: WithheldEnvFile.note }
            : (VerifyDiagnostics.#adapterErrorOf(file, diagnostic.message) ??
              VerifyDiagnostics.#deepImportOf(root, file, diagnostic) ??
              VerifyDiagnostics.#tsconfigErrorOf(diagnostic) ?? { message: diagnostic.message })),
        };
      });
  }

  static #tsconfigErrorOf({ category, message, help }: LintDiagnostic) {
    return category === Linter.tsconfigError && help ? { message, fix: help } : null;
  }

  static readonly #deepImport = /^Module files should not import from two or more parent directories/;
  static readonly #deepSpecifier = /["'](\.\.\/\.\.\/[^"']*)["']/g;
  static readonly #layerOf = /^(apps|libs)\/([\w-]+)\/(common|srvkit|webkit|ui)(?:\/|$)/;

  //? The alias rule refuses a path past `@apps/<app>/<layer>`, so the layer's barrel is the one import left.
  static #deepImportOf(root: string | undefined, file: string | null, diagnostic: LintDiagnostic) {
    const start = diagnostic.location?.start;
    if (!root || !file || !start || !VerifyDiagnostics.#deepImport.test(diagnostic.message)) return null;
    let line: string;
    try {
      line = readFileSync(path.join(root, file), "utf8").split("\n")[start.line - 1] ?? "";
    } catch {
      return null;
    }
    const specifiers = [...line.matchAll(VerifyDiagnostics.#deepSpecifier)];
    const specifier = (specifiers.find((match) => match.index === start.column - 1) ?? specifiers[0])?.[1];
    if (!specifier) return null;
    const target = path.posix.join(path.posix.dirname(file), specifier);
    const [, kind, name, layer] = target.match(VerifyDiagnostics.#layerOf) ?? [];
    if (!kind || !name || !layer) return null;
    const barrel = `@${kind}/${name}/${layer}`;
    return {
      message: `Module files should not reach ${barrel} through two or more parent directories.`,
      fix: `import from "${barrel}"`,
    };
  }

  static readonly #rawError = /^Do not (throw|construct) a raw `Error`/;
  static readonly #srvkitFile = /^((?:apps|libs)\/([\w-]+))\/srvkit\//;

  //? An adapter belongs to no module, so its keys go in the app's or lib's own service dictionary (`lib/_<name>/`).
  static #adapterErrorOf(file: string | null, message: string): { message: string; fix: string } | null {
    const [, verb] = message.match(VerifyDiagnostics.#rawError) ?? [];
    const [, root, name] = file?.match(VerifyDiagnostics.#srvkitFile) ?? [];
    if (!file || !verb || !root || !name) return null;
    const dict = path.posix.relative(path.posix.dirname(file), `${root}/lib/dict`);
    const module = NewName.ownModuleOf(name);
    return {
      message: `Do not ${verb} a raw \`Error\`: an srvkit adapter uses \`Err\` with a key of the ${module} dictionary`,
      fix: `import { Err } from "${dict}"; add <key>: [en, ko] to .error({}) in ${root}/lib/_${module}/${module}.dictionary.ts; ${verb === "throw" ? "throw " : ""}new Err("${module}.error.<key>")`,
    };
  }

  static fromMaintainability(entries: MaintainabilityEntry[]): VerifyDiagnostic[] {
    return entries.map((entry) => ({
      step: "lint",
      file: entry.file,
      line: entry.line,
      col: 0,
      code: entry.rule,
      severity: "error",
      message: entry.problem,
      fix: entry.path ? `${entry.fix} Path: ${entry.path}` : entry.fix,
    }));
  }

  static fromQuality(warnings: QualityWarning[], changedFiles: ReadonlySet<string>): VerifyDiagnostic[] {
    return warnings
      .filter((warning) => warning.file && changedFiles.has(warning.file))
      .map((warning) => ({
        step: "ssr",
        file: warning.file ?? null,
        line: warning.line ?? 0,
        col: 0,
        code: warning.rule,
        severity: "warning",
        message: warning.message,
        ...(warning.fix ? { fix: warning.fix } : {}),
      }));
  }

  static fromRouteJsBudget({ file, message, fix }: RouteJsBudgetWarning): VerifyDiagnostic {
    return { step: "build", file, line: 0, col: 0, code: "akan.budget", severity: "warning", message, fix };
  }

  static readonly wholeRuntime = "akan.runtime.whole";

  static fromRouteRuntime(
    { file, line, message, fix }: RouteRuntimeWarning,
    step: VerifyStepName = "build",
  ): VerifyDiagnostic {
    return { step, file, line, col: 0, code: VerifyDiagnostics.wholeRuntime, severity: "warning", message, fix };
  }

  static readonly #prefix = /^\[([\w.-]+)\]\s*/;
  static readonly #location = /((?:apps|libs|pkgs)\/[^\s:()`'"]+\.[a-z]+)(?::(\d+)(?::(\d+))?)?/;

  /** One for each line where every line names its own `[code]`, as a check of several files writes them; else one. */
  static fromMessages(step: VerifyStepName, message: string): VerifyDiagnostic[] {
    const lines = message.split("\n").filter((line) => line.trim());
    const isList = lines.length > 1 && lines.every((line) => VerifyDiagnostics.#prefix.test(line));
    return (isList ? lines : [message]).map((line) => VerifyDiagnostics.fromMessage(step, line));
  }

  static fromMessage(step: VerifyStepName, message: string, code = `akan.${step}`): VerifyDiagnostic {
    const prefix: RegExpExecArray | null = VerifyDiagnostics.#prefix.exec(message);
    const location: RegExpExecArray | null = VerifyDiagnostics.#location.exec(message);
    return {
      step,
      file: location ? (location[1] ?? null) : null,
      line: Number(location?.[2] ?? 0),
      col: Number(location?.[3] ?? 0),
      code: prefix?.[1] ?? code,
      severity: "error",
      message: message.slice(prefix?.[0].length ?? 0).trim(),
    };
  }
}
