import { existsSync } from "node:fs";
import path from "node:path";
import { TypesBunFloor } from "../workspace/typesBunFloor";
import { BiomeIgnoreMigration, type BiomeIgnoreNote, type LintFinding } from "./biomeIgnoreMigration";
import { biomeRuleCounterparts } from "./biomeRuleCounterparts";
import { FmtConfig } from "./fmtConfig";
import { type BiomeConfigFile, FmtMigration } from "./fmtMigration";
import { FormatIgnoreMigration, type FormatIgnoreNote } from "./formatIgnoreMigration";
import { Formatter } from "./formatter";
import { Linter } from "./linter";
import { TrackedSource } from "./trackedSource";
import { WithheldEnvFile } from "./withheldEnvFile";

export interface LintMigrationChange {
  path: string;
  action: "create" | "modify" | "remove";
  reason: string;
}

export type LintMigrationLeftover = (BiomeIgnoreNote & { path: string }) | (FormatIgnoreNote & { path: string });

export interface LintMigrationReport {
  changes: LintMigrationChange[];
  leftovers: LintMigrationLeftover[];
  manual: string[];
  //? Files `bun fmt` would still change, and the ones the run wrote when it was asked to format.
  unformatted: number;
  formatted: number;
}

type Json = string | number | boolean | null | Json[] | { [key: string]: Json };
type JsonObject = Record<string, Json>;

//* Moves a workspace off Biome: lint onto `bun lint`, formatting onto `bun fmt`. Each step leaves alone what is
//* already moved, so a workspace whose lint moved earlier gets the formatting half alone.
export class LintMigration {
  static readonly #unmapped = "not a rule the akan preset turns on: `bun lint --no-script --rules` lists the names";
  static readonly #skipped = /(?:^|\/)(?:node_modules|dist|\.akan|dump|local)\//;

  static async run(root: string, { reformat = false }: { reformat?: boolean } = {}): Promise<LintMigrationReport> {
    const report: LintMigrationReport = { changes: [], leftovers: [], manual: [], unformatted: 0, formatted: 0 };
    await LintMigration.#writeConfig(root, report);
    const files = await LintMigration.#filesWithIgnores(root);
    //? Only a table written in this run takes them: one that is already there is the owner's to edit.
    const leftAsWritten = FmtConfig.isConfigured(root)
      ? []
      : [...files].filter(([, source]) => FormatIgnoreMigration.ignoresFile(source)).map(([file]) => file);
    await FmtMigration.run(
      root,
      await LintMigration.#biomeConfig(root, report),
      report,
      leftAsWritten.map((file) => FormatIgnoreMigration.patternOf(file)),
    );
    await LintMigration.#noteTypesBun(root, report);
    await LintMigration.#convertComments(root, files, new Set(leftAsWritten), report);
    await LintMigration.#format(root, reformat, report);
    return report;
  }

  static async #noteTypesBun(root: string, report: LintMigrationReport) {
    const file = path.join(root, "package.json");
    if (!existsSync(file)) return;
    const packageJson = (await Bun.file(file).json()) as {
      dependencies?: Record<string, string>;
      devDependencies?: Record<string, string>;
    };
    if (
      ![packageJson.dependencies, packageJson.devDependencies].some((field) =>
        TypesBunFloor.isBelow(field?.[TypesBunFloor.name]),
      )
    )
      return;
    report.manual.push(
      `package.json declares ${TypesBunFloor.name} below ${TypesBunFloor.range}: with the Bun 1.4 types a file importing @akanjs/devkit fails typecheck and the typed lint pass flags every \`await expect(...).rejects\`. \`akan update\` raises it.`,
    );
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

  static async #biomeConfig(root: string, report: LintMigrationReport): Promise<BiomeConfigFile | null> {
    const file = FmtConfig.biomeConfigIn(root);
    if (!file) return null;
    let config: JsonObject;
    try {
      config = Bun.JSONC.parse(await Bun.file(path.join(root, file)).text()) as JsonObject;
    } catch {
      report.manual.push(
        `${file} could not be read, so it was left as it is: move the settings still wanted to ${Linter.configFile} and ${FmtConfig.file} by hand, then delete it.`,
      );
      return { file, config: null };
    }
    report.manual.push(...LintMigration.#settingsNote(file, config), ...LintMigration.#domainsNote(file, config));
    const overrides = Array.isArray(config.overrides) ? config.overrides : [];
    for (const entry of overrides)
      if (typeof entry === "object" && entry !== null && !Array.isArray(entry))
        report.manual.push(...LintMigration.#settingsNote(file, entry));
    return { file, config };
  }

  static #domainsNote(file: string, config: JsonObject): string[] {
    const { linter } = config;
    const domains = typeof linter === "object" && linter !== null && !Array.isArray(linter) ? linter.domains : null;
    if (typeof domains !== "object" || domains === null || Array.isArray(domains)) return [];
    const off = ["project", "types"].filter((name) => domains[name] === "none");
    if (!off.length) return [];
    return [
      `${file} set linter.domains ${off.join(" and ")} to "none", so the workspace had the typed rules off. ${Linter.configFile} is written with akan.compose(akan.base, akan.typeAware), the 4.0 default; removing akan.typeAware from it keeps them off.`,
    ];
  }

  //? An override's levels held for its files only, so its note names them: set workspace-wide they would change more.
  static #settingsNote(file: string, holder: JsonObject): string[] {
    const settings = LintMigration.#ruleSettingsOf(holder.linter);
    if (!settings.length) return [];
    const files = Array.isArray(holder.includes) ? JSON.stringify(holder.includes) : null;
    const layer = files
      ? `{ overrides: [{ files: ${files}, rules: { "<rule>": "<level>" } }] }`
      : '{ rules: { "<rule>": "<level>" } }';
    return [
      `${file} set ${settings.join("; ")}${files ? ` for ${files}` : ""}. Set the ones still wanted in ${Linter.configFile}: akan.compose(akan.base, akan.typeAware, ${layer}).`,
    ];
  }

  static #ruleSettingsOf(linter: Json | undefined): string[] {
    if (typeof linter !== "object" || linter === null || Array.isArray(linter)) return [];
    const { rules, enabled } = linter;
    const off = enabled === false ? ["the linter off (not a rule: list the files in the layer's ignorePatterns)"] : [];
    if (typeof rules !== "object" || rules === null || Array.isArray(rules)) return off;
    const levelOf = (setting: Json) =>
      JSON.stringify(
        typeof setting === "object" && setting !== null && !Array.isArray(setting) ? setting.level : setting,
      );
    const levels = Object.entries(rules).flatMap(([group, members]) => {
      if (typeof members !== "object" || members === null || Array.isArray(members))
        return group === "preset" ? [] : [`every ${group} rule to ${levelOf(members)} (${LintMigration.#unmapped})`];
      return Object.entries(members).map(([rule, setting]) => {
        const counterparts = biomeRuleCounterparts[`${group}/${rule}`];
        return `${group}/${rule} to ${levelOf(setting)} (${counterparts?.length ? counterparts.join(", ") : LintMigration.#unmapped})`;
      });
    });
    return [...off, ...levels];
  }

  static async #convertComments(
    root: string,
    files: Map<string, string>,
    leftAsWritten: Set<string>,
    report: LintMigrationReport,
  ) {
    //? Before the lint run: a converted comment can add a line, and a finding is matched to a comment by its line.
    for (const [file, source] of files) {
      const { text, converted, left, listed } = LintMigration.#keepingLineEnds(source, (lf) =>
        FormatIgnoreMigration.rewrite(lf, { listed: leftAsWritten.has(file) }),
      );
      report.leftovers.push(...left.map((note) => ({ path: file, ...note })));
      if (!converted && !listed) continue;
      await Bun.write(path.join(root, file), text);
      files.set(file, text);
      if (listed)
        report.changes.push({
          path: file,
          action: "modify",
          reason: `its biome-ignore-all format comment is an ignorePatterns entry in ${FmtConfig.file} now: \`bun fmt\` leaves the file as written`,
        });
      if (!converted) continue;
      report.changes.push({
        path: file,
        action: "modify",
        reason: `${converted} biome-ignore comment${converted === 1 ? " is" : "s are"} // prettier-ignore now`,
      });
    }
    for (const [file, source] of files) if (!source.includes("biome-ignore")) files.delete(file);
    if (!files.size) return;
    const findings = new Map<string, LintFinding[]>();
    for (const { category, location } of await Linter.run({ root, targets: [...files.keys()], typeAware: true })) {
      const file = location?.path;
      if (!file || !category) continue;
      findings.set(file, [...(findings.get(file) ?? []), { line: location.start?.line ?? 0, rule: category }]);
    }
    for (const [file, source] of files) {
      const { text, converted, left } = LintMigration.#keepingLineEnds(source, (lf) =>
        BiomeIgnoreMigration.rewrite(lf, findings.get(file) ?? []),
      );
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

  static #keepingLineEnds<Rewrite extends { text: string }>(source: string, rewrite: (lf: string) => Rewrite): Rewrite {
    if (!source.includes("\r\n")) return rewrite(source);
    const rewritten = rewrite(source.replaceAll("\r\n", "\n"));
    return { ...rewritten, text: rewritten.text.replaceAll("\n", "\r\n") };
  }

  static async #format(root: string, reformat: boolean, report: LintMigrationReport) {
    if (FmtConfig.biomeConfigIn(root)) return;
    try {
      const { files, diagnostics } = await Formatter.run({ root, targets: [root], write: reformat });
      if (reformat) report.formatted = files.length;
      else report.unformatted = files.length;
      const [first] = diagnostics;
      if (first)
        report.manual.push(
          `\`bun fmt\` could not format ${diagnostics.length} file${diagnostics.length === 1 ? "" : "s"}, ${first.location?.path ?? "one"} among them: ${first.message}`,
        );
    } catch (error) {
      report.manual.push(`\`bun fmt\` did not run: ${error instanceof Error ? error.message : String(error)}`);
    }
  }

  //? The files the formatter and the commit hook cover: tracked or untracked-and-not-ignored TypeScript anywhere in the
  //? workspace. An env file is never read: it holds secrets, and `bun lint` skips a git-ignored file anyway.
  static async #filesWithIgnores(root: string) {
    const files = new Map<string, string>();
    for (const file of await TrackedSource.files(root, ["ts", "tsx"])) {
      if (LintMigration.#skipped.test(file) || WithheldEnvFile.isEnvFile(file)) continue;
      const source = await Bun.file(path.join(root, file))
        .text()
        .catch(() => "");
      if (source.includes("biome-ignore")) files.set(file, source);
    }
    return new Map([...files].sort(([left], [right]) => left.localeCompare(right)));
  }
}
