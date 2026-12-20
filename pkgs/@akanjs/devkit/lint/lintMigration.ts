import { existsSync } from "node:fs";
import path from "node:path";
import { JsonFormatter } from "../util/jsonFormatter";
import { type BiomeIgnoreLeftover, BiomeIgnoreMigration, type LintFinding } from "./biomeIgnoreMigration";
import { biomeRuleCounterparts } from "./biomeRuleCounterparts";
import { Linter } from "./linter";
import { WithheldEnvFile } from "./withheldEnvFile";

export interface LintMigrationChange {
  path: string;
  action: "create" | "modify";
  reason: string;
}

export interface LintMigrationLeftover {
  path: string;
  line: number;
  biomeRule: string;
  why: BiomeIgnoreLeftover;
}

export interface LintMigrationReport {
  changes: LintMigrationChange[];
  leftovers: LintMigrationLeftover[];
  //? What the move could not decide: a rule setting Biome held, a hook written by hand.
  manual: string[];
}

type Json = string | number | boolean | null | Json[] | { [key: string]: Json };
type JsonObject = Record<string, Json>;

//* Moves a workspace that linted with Biome onto `bun lint`: the config file, the lint half of `biome.json`, the
//* commit hook's lint line and the `biome-ignore` comments. Each step leaves alone what is already moved.
export class LintMigration {
  static readonly #hookFormat = /^(\s*echo "\$LINT_FILES" \| xargs )\S*biome check --write\b.*$/;
  static readonly #hookStage = /^\s*echo "\$LINT_FILES" \| xargs git add --\s*$/;
  static readonly #hookLint = "bun lint --no-script --no-type-aware --no-error-on-unmatched-pattern --quiet";
  static readonly #sourceDirs = ["apps", "libs", "pkgs"];
  static readonly #skipped = /(?:^|\/)(?:node_modules|dist|\.akan|dump|local)\//;

  static async run(root: string): Promise<LintMigrationReport> {
    const report: LintMigrationReport = { changes: [], leftovers: [], manual: [] };
    await LintMigration.#writeConfig(root, report);
    await LintMigration.#stripBiomeLint(root, report);
    await LintMigration.#lintInHook(root, report);
    await LintMigration.#convertComments(root, report);
    return report;
  }

  static async #writeConfig(root: string, report: LintMigrationReport) {
    if (Linter.isConfigured(root)) return;
    await Bun.write(path.join(root, Linter.configFile), Linter.workspaceConfig);
    report.changes.push({
      path: Linter.configFile,
      action: "create",
      reason: "the config `bun lint` reads, holding the akan rules",
    });
  }

  static async #stripBiomeLint(root: string, report: LintMigrationReport) {
    const file = ["biome.json", "biome.jsonc"].find((name) => existsSync(path.join(root, name)));
    if (!file) return;
    const text = await Bun.file(path.join(root, file)).text();
    let config: JsonObject;
    try {
      config = JSON.parse(text) as JsonObject;
    } catch {
      if (/"(?:linter|plugins)"\s*:/.test(text))
        report.manual.push(
          `${file} is not plain JSON, so it was left as it is: delete its "linter" and "plugins" keys, top-level and in each override.`,
        );
      return;
    }
    const removed: string[] = [];
    const settings: string[] = [];
    const strip = (holder: JsonObject, label: string) => {
      for (const key of ["linter", "plugins"])
        if (key in holder) {
          if (key === "linter") settings.push(...LintMigration.#ruleSettingsOf(holder[key]));
          delete holder[key];
          removed.push(`${label}${key}`);
        }
    };
    strip(config, "");
    if (Array.isArray(config.overrides)) {
      const overrides = config.overrides.filter(
        (entry): entry is JsonObject => typeof entry === "object" && entry !== null && !Array.isArray(entry),
      );
      for (const [index, entry] of overrides.entries()) strip(entry, `overrides[${index}].`);
      const kept = overrides.filter((entry) => Object.keys(entry).some((key) => key !== "includes"));
      if (kept.length) config.overrides = kept;
      else delete config.overrides;
    }
    if (!removed.length) return;
    await Bun.write(path.join(root, file), JsonFormatter.stringify(config, file));
    report.changes.push({
      path: file,
      action: "modify",
      reason: `Biome only formats now: removed ${removed.join(", ")}`,
    });
    if (settings.length)
      report.manual.push(
        `${file} set ${settings.join("; ")}. Set the ones still wanted in ${Linter.configFile}: akan.compose(akan.base, akan.typeAware, { rules: { "<rule>": "off" } }).`,
      );
  }

  static #ruleSettingsOf(linter: Json | undefined): string[] {
    if (typeof linter !== "object" || linter === null || Array.isArray(linter)) return [];
    const { rules } = linter;
    if (typeof rules !== "object" || rules === null || Array.isArray(rules)) return [];
    return Object.entries(rules).flatMap(([group, members]) => {
      if (typeof members !== "object" || members === null || Array.isArray(members)) return [];
      return Object.entries(members).map(([rule, setting]) => {
        const level =
          typeof setting === "object" && setting !== null && !Array.isArray(setting) ? setting.level : setting;
        const counterparts = biomeRuleCounterparts[`${group}/${rule}`];
        return `${group}/${rule} to ${JSON.stringify(level)} (${counterparts?.length ? counterparts.join(", ") : "no bun lint rule"})`;
      });
    });
  }

  static async #lintInHook(root: string, report: LintMigrationReport) {
    const file = ".husky/pre-commit";
    const hookPath = path.join(root, file);
    if (!existsSync(hookPath)) return;
    const lines = (await Bun.file(hookPath).text()).split("\n");
    if (lines.some((line) => /\bbun lint\b/.test(line))) return;
    const format = lines.findIndex((line) => LintMigration.#hookFormat.test(line));
    const stage = lines.findIndex((line, index) => index > format && LintMigration.#hookStage.test(line));
    const [, head] = lines[format]?.match(LintMigration.#hookFormat) ?? [];
    if (!head || stage === -1) {
      if (lines.some((line) => /\bbiome\b/.test(line)))
        report.manual.push(
          `${file} runs Biome in a form this repair does not know, so it was left as it is: after Biome formats the staged files, run \`${LintMigration.#hookLint} <files>\`.`,
        );
      return;
    }
    lines.splice(stage + 1, 0, `${head}${LintMigration.#hookLint}`);
    await Bun.write(hookPath, lines.join("\n"));
    report.changes.push({ path: file, action: "modify", reason: "the hook lints the staged files with `bun lint`" });
  }

  static async #convertComments(root: string, report: LintMigrationReport) {
    const files = await LintMigration.#filesWithIgnores(root);
    if (!files.size) return;
    const findings = new Map<string, LintFinding[]>();
    for (const { category, location } of await Linter.run({ root, targets: [...files.keys()], typeAware: true })) {
      const file = location?.path;
      if (!file || !category) continue;
      findings.set(file, [...(findings.get(file) ?? []), { line: location.start?.line ?? 0, rule: category }]);
    }
    for (const [file, source] of files) {
      const { text, converted, left } = BiomeIgnoreMigration.rewrite(source, findings.get(file) ?? []);
      report.leftovers.push(...left.map((note) => ({ path: file, ...note })));
      if (!converted) continue;
      await Bun.write(path.join(root, file), text);
      report.changes.push({
        path: file,
        action: "modify",
        reason: `${converted} biome-ignore comment${converted === 1 ? " names" : "s name"} the bun lint rule now`,
      });
    }
  }

  //? An env file is never read: it holds secrets, and `bun lint` skips a git-ignored file anyway.
  static async #filesWithIgnores(root: string) {
    const files = new Map<string, string>();
    for (const dir of LintMigration.#sourceDirs) {
      if (!existsSync(path.join(root, dir))) continue;
      for await (const name of new Bun.Glob("**/*.{ts,tsx}").scan({ cwd: path.join(root, dir) })) {
        const file = `${dir}/${name.replaceAll("\\", "/")}`;
        if (LintMigration.#skipped.test(file) || WithheldEnvFile.isEnvFile(file)) continue;
        const source = await Bun.file(path.join(root, file)).text();
        if (source.includes("biome-ignore")) files.set(file, source);
      }
    }
    return new Map([...files].sort(([left], [right]) => left.localeCompare(right)));
  }
}
