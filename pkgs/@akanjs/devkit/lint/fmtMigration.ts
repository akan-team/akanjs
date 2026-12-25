import { existsSync } from "node:fs";
import { rm } from "node:fs/promises";
import path from "node:path";
import { JsonFormatter } from "../util/jsonFormatter";
import { BiomeConfigMigration } from "./biomeConfigMigration";
import { FmtConfig } from "./fmtConfig";
import type { LintMigrationReport } from "./lintMigration";
import { TrackedSource } from "./trackedSource";
import { WithheldEnvFile } from "./withheldEnvFile";

type Json = string | number | boolean | null | Json[] | { [key: string]: Json };
type JsonObject = Record<string, Json>;

export interface BiomeConfigFile {
  file: string;
  //? Null when the file could not be parsed: it is left where it is, for a person to move.
  config: JsonObject | null;
}

//* Moves a workspace that formatted with Biome onto `bun fmt`; each step leaves alone what is already moved.
export class FmtMigration {
  static readonly extension = "akanjs.akan";
  static readonly bulkFormat = "bun fmt --no-script";
  static readonly hookFile = ".husky/pre-commit";
  static readonly #hookPath = `# A host with only Node has Bun among the workspace's dependencies, and nowhere else.
PATH="$PWD/node_modules/.bin:$PATH"
`;
  static readonly hook = `set -e
${FmtMigration.#hookPath}
echo "Formatting commit files..."
# bun fmt lays the staged files out, orders their imports and sorts their classes, then stages them again. A file
# with unstaged changes as well is checked, not written.
bun fmt --no-script --staged

FILES=$(git diff --cached --name-only --diff-filter=ACMR | sed 's| |\\\\ |g')
[ -z "$FILES" ] && exit 0

# Should not exit when there are no lint files
LINT_FILES=$(echo "$FILES" | grep -E '(\\.ts|\\.tsx)$' || true)

echo "Linting commit files..."
# bun lint fails the commit on any error left. The rules that need types are left to akan verify: they load the
# whole project.
if [ -n "$LINT_FILES" ]; then
  echo "$LINT_FILES" | xargs bun lint --no-script --no-type-aware --no-error-on-unmatched-pattern --quiet
fi
`;
  static readonly #hookFormat = "bun fmt --no-script --staged";
  static readonly #hookLint = "bun lint --no-script --no-type-aware --no-error-on-unmatched-pattern --quiet";
  static readonly #biomeExtension = "biomejs.biome";
  static readonly #biomeInHook = /^(\s*)echo "\$LINT_FILES" \| xargs \S*biome (?:check|format) --write\b.*$/;
  static readonly #stageInHook = /^\s*echo "\$LINT_FILES" \| xargs git add --\s*$/;
  //? The hook of a 3.5 workspace, and of one whose lint already moved, with its comments and echo lines taken out.
  static readonly #templateHook = [
    /^set -e$/,
    /^FILES=\$\(git diff --cached --name-only --diff-filter=ACMR \| sed .*\)$/,
    /^\[ -z "\$FILES" \] && exit 0$/,
    /^LINT_FILES=\$\(echo "\$FILES" \| grep -E .* \|\| true\)$/,
    /^if \[ -n "\$LINT_FILES" \]; then$/,
    FmtMigration.#biomeInHook,
    FmtMigration.#stageInHook,
    /^fi$/,
  ];
  static readonly #editorFiles = [
    ".vscode/settings.json",
    ".vscode/extensions.json",
    ".devcontainer/devcontainer.json",
  ];
  static readonly #workflowDir = ".github/workflows";
  static readonly #languages = ["typescript", "typescriptreact", "json", "jsonc"];
  static readonly #dependencyFields = ["dependencies", "devDependencies", "optionalDependencies", "peerDependencies"];

  static async run(
    root: string,
    biome: BiomeConfigFile | null,
    report: LintMigrationReport,
    leftAsWritten: string[] = [],
  ) {
    await FmtMigration.#writeTable(root, biome, report, leftAsWritten);
    await FmtMigration.#removeBiomeConfig(root, biome, report);
    await FmtMigration.#dropDependency(root, report);
    await FmtMigration.#moveHook(root, report);
    await FmtMigration.#pathInHook(root, report);
    for (const file of FmtMigration.#editorFiles) await FmtMigration.#moveEditor(root, file, report);
    await FmtMigration.#nestDevcontainer(root, report);
    await FmtMigration.#noteWorkflows(root, report);
  }

  static async #noteWorkflows(root: string, report: LintMigrationReport) {
    const dir = path.join(root, FmtMigration.#workflowDir);
    if (!existsSync(dir)) return;
    const running: string[] = [];
    for await (const name of new Bun.Glob("*.{yml,yaml}").scan({ cwd: dir }))
      if (/\bbiome\b/.test(await Bun.file(path.join(dir, name)).text()))
        running.push(`${FmtMigration.#workflowDir}/${name}`);
    if (running.length)
      report.manual.push(
        `${running.toSorted().join(", ")} still run${running.length === 1 ? "s" : ""} Biome: a CI step runs \`${FmtMigration.bulkFormat} --check\` and \`bun lint --no-script --type-aware\` in its place.`,
      );
  }

  static async #writeTable(
    root: string,
    biome: BiomeConfigFile | null,
    report: LintMigrationReport,
    leftAsWritten: string[],
  ) {
    const file = path.join(root, FmtConfig.file);
    const gitignore = path.join(root, ".gitignore");
    const { settings, ignorePatterns, notCarried } = BiomeConfigMigration.carry(biome?.config ?? {}, {
      gitignore: existsSync(gitignore) ? await Bun.file(gitignore).text() : "",
      exists: (pattern) => existsSync(path.join(root, pattern)),
    });
    const carried = [
      ...Object.entries(settings).map(([key, value]) => `${key} = ${JSON.stringify(value)}`),
      ...ignorePatterns.map((pattern) => `ignorePatterns ${JSON.stringify(pattern)}`),
    ];
    if (FmtConfig.isConfigured(root)) {
      await FmtMigration.#allowListTable(root, report);
      if (biome?.config)
        report.manual.push(
          `${FmtConfig.file} already had a [fmt] table, so it was left as it is${carried.length ? ` and ${carried.join(", ")} from ${biome.file} ${carried.length === 1 ? "is" : "are"} not in it` : ""}. An Akan.js workspace's table sets flavor = "oxfmt", sortImports, sortTailwindcss and the ignorePatterns that leave CSS, Markdown and the env files as written: to have it written, delete the [fmt] table and run \`akan repair lint\` again.`,
        );
      return;
    }
    const existing = existsSync(file) ? (await Bun.file(file).text()).trimEnd() : "";
    await Bun.write(
      file,
      `${existing ? `${existing}\n\n` : ""}${FmtConfig.block({ settings, ignorePatterns: [...ignorePatterns, ...leftAsWritten] })}`,
    );
    report.changes.push({
      path: FmtConfig.file,
      action: existing ? "modify" : "create",
      reason: `the [fmt] table \`bun fmt\` reads${carried.length ? `, with ${carried.join(", ")} from ${biome?.file}` : ""}`,
    });
    if (notCarried.length)
      report.manual.push(
        `${biome?.file} set ${notCarried.join("; ")}. \`bun fmt\` has no setting for these, so they are not in ${FmtConfig.file}.`,
      );
  }

  static async #allowListTable(root: string, report: LintMigrationReport) {
    const file = path.join(root, FmtConfig.file);
    const text = await Bun.file(file).text();
    const old = JSON.stringify(FmtConfig.legacyDenyList);
    const at = text.indexOf(old);
    if (at < 0) return;
    const indent = /^[ \t]*$/.test(text.slice(text.lastIndexOf("\n", at) + 1, at))
      ? text.slice(text.lastIndexOf("\n", at) + 1, at)
      : "";
    const multiline = indent !== "" || text[at - 1] === "\n";
    const entries = FmtConfig.formatted.map((pattern) => JSON.stringify(pattern));
    await Bun.write(
      file,
      `${text.slice(0, at)}${entries.join(multiline ? `,\n${indent}` : ", ")}${text.slice(at + old.length)}`,
    );
    report.changes.push({
      path: FmtConfig.file,
      action: "modify",
      reason:
        "`bun fmt` formats TypeScript and JSON only: the ignorePatterns list what to format, not each extension to skip",
    });
  }

  static async #removeBiomeConfig(root: string, biome: BiomeConfigFile | null, report: LintMigrationReport) {
    if (!biome?.config) return;
    await rm(path.join(root, biome.file));
    report.changes.push({ path: biome.file, action: "remove", reason: "Biome is not run any more" });
  }

  static async #dropDependency(root: string, report: LintMigrationReport) {
    const file = path.join(root, "package.json");
    if (!existsSync(file)) return;
    const packageJson = (await Bun.file(file).json()) as JsonObject;
    const declared = FmtMigration.#dependencyFields.some((field) => {
      const dependencies = packageJson[field];
      return typeof dependencies === "object" && dependencies !== null && "@biomejs/biome" in dependencies;
    });
    const users = declared ? await FmtMigration.#biomeUsers(root) : [];
    let dropped = false;
    for (const field of users.length ? [] : FmtMigration.#dependencyFields) {
      const dependencies = packageJson[field];
      if (typeof dependencies !== "object" || dependencies === null || Array.isArray(dependencies)) continue;
      if (!("@biomejs/biome" in dependencies)) continue;
      delete dependencies["@biomejs/biome"];
      dropped = true;
    }
    if (users.length)
      report.manual.push(
        `@biomejs/biome stays in package.json: ${users.slice(0, 10).join(", ")}${users.length > 10 ? ` and ${users.length - 10} more` : ""} still use${users.length === 1 ? "s" : ""} it. Port ${users.length === 1 ? "that" : "those"} to \`${FmtMigration.bulkFormat}\`, or keep the dependency.`,
      );
    if (
      !users.length &&
      Array.isArray(packageJson.trustedDependencies) &&
      packageJson.trustedDependencies.includes("@biomejs/biome")
    ) {
      packageJson.trustedDependencies = packageJson.trustedDependencies.filter((name) => name !== "@biomejs/biome");
      dropped = true;
    }
    const scripts = packageJson.scripts;
    const running =
      typeof scripts === "object" && scripts !== null && !Array.isArray(scripts)
        ? Object.keys(scripts).filter((name) => /\bbiome\b/.test(String(scripts[name])))
        : [];
    if (running.length)
      report.manual.push(
        `package.json still runs Biome in ${running.map((name) => `"${name}"`).join(", ")} under scripts: \`${FmtMigration.bulkFormat}\` formats, \`${FmtMigration.bulkFormat} --check\` checks, and \`akan lint-all\` lints.`,
      );
    if (!dropped) return;
    await Bun.write(file, JsonFormatter.stringify(packageJson, "package.json"));
    report.changes.push({
      path: "package.json",
      action: "modify",
      reason: "@biomejs/biome is not a dependency any more: `bun install` takes it out of node_modules",
    });
  }

  static async #biomeUsers(root: string) {
    const users: string[] = [];
    for (const file of (await TrackedSource.files(root, ["ts", "tsx", "js", "mjs", "cjs", "mts", "cts"])).toSorted()) {
      if (/(?:^|\/)(?:node_modules|dist)\//.test(file) || WithheldEnvFile.isEnvFile(file)) continue;
      const lines = (
        await Bun.file(path.join(root, file))
          .text()
          .catch(() => "")
      ).split("\n");
      const at = lines.findIndex((line) => line.includes("@biomejs/biome"));
      if (at >= 0) users.push(`${file}:${at + 1}`);
    }
    return users;
  }

  static async #moveHook(root: string, report: LintMigrationReport) {
    const hookPath = path.join(root, FmtMigration.hookFile);
    if (!existsSync(hookPath)) return;
    const text = await Bun.file(hookPath).text();
    if (!/\bbiome\b/.test(text)) return;
    const moved = FmtMigration.#isTemplateHook(text) ? FmtMigration.hook : FmtMigration.#hookWithoutBiome(text);
    if (!moved) {
      report.manual.push(
        `${FmtMigration.hookFile} runs Biome in a form this repair does not know, so it was left as it is: run \`${FmtMigration.#hookFormat}\` in its place, then \`${FmtMigration.#hookLint} <files>\`.`,
      );
      return;
    }
    await Bun.write(hookPath, moved);
    report.changes.push({
      path: FmtMigration.hookFile,
      action: "modify",
      reason: "the hook formats the staged files with `bun fmt` and lints them with `bun lint`",
    });
  }

  static async #pathInHook(root: string, report: LintMigrationReport) {
    const [hookPath, manifestPath] = [path.join(root, FmtMigration.hookFile), path.join(root, "package.json")];
    if (!existsSync(hookPath) || !existsSync(manifestPath)) return;
    const text = await Bun.file(hookPath).text();
    const manifest = (await Bun.file(manifestPath).json()) as Record<string, Record<string, string> | undefined>;
    if (!manifest.dependencies?.bun && !manifest.devDependencies?.bun) return;
    if (!/^\s*bun (?:fmt|lint)\b/m.test(text) || text.includes("node_modules/.bin") || !/^set -e$/m.test(text)) return;
    await Bun.write(
      hookPath,
      text.replace(/^set -e\n/m, (line) => line + FmtMigration.#hookPath),
    );
    report.changes.push({
      path: FmtMigration.hookFile,
      action: "modify",
      reason: "the hook finds the Bun that package.json lists, on a host with none of its own",
    });
  }

  static #isTemplateHook(text: string) {
    const code = text
      .split("\n")
      .map((line) => line.trim())
      .filter((line) => line && !line.startsWith("#") && !/^echo "[^"$]*"$/.test(line) && !/\bbun lint\b/.test(line));
    return (
      code.length === FmtMigration.#templateHook.length &&
      code.every((line, index) => FmtMigration.#templateHook[index]?.test(line))
    );
  }

  static #hookWithoutBiome(text: string) {
    const lines = text.split("\n");
    const format = lines.findIndex((line) => FmtMigration.#biomeInHook.test(line));
    const [, indent] = lines[format]?.match(FmtMigration.#biomeInHook) ?? [];
    if (indent === undefined) return null;
    const staged = FmtMigration.#stageInHook.test(lines[format + 1] ?? "");
    const linted = lines.some((line) => /\bbun lint\b/.test(line));
    lines.splice(
      format,
      staged ? 2 : 1,
      `${indent}${FmtMigration.#hookFormat}`,
      ...(linted ? [] : [`${indent}echo "$LINT_FILES" | xargs ${FmtMigration.#hookLint}`]),
    );
    return lines.join("\n");
  }

  static async #moveEditor(root: string, file: string, report: LintMigrationReport) {
    const filePath = path.join(root, file);
    if (!existsSync(filePath)) return;
    const text = await Bun.file(filePath).text();
    if (!/biome/i.test(text)) return;
    let settings: Json;
    try {
      settings = JSON.parse(text) as Json;
    } catch {
      report.manual.push(
        `${file} names the Biome extension and is not plain JSON, so it was left as it is: set "editor.defaultFormatter" to "${FmtMigration.extension}" for ${FmtMigration.#languages.join(", ")}, and delete the other Biome entries.`,
      );
      return;
    }
    await Bun.write(filePath, JsonFormatter.stringify(FmtMigration.#withoutBiome(settings, null), file));
    report.changes.push({
      path: file,
      action: "modify",
      reason: `the editor formats with the Akan.js extension (${FmtMigration.extension}), not Biome's`,
    });
  }

  //* The devcontainer specification puts an editor's extensions and settings under `customizations.<editor>`; right
  //* under `customizations`, where workspaces were created with them, no editor reads them.
  static async #nestDevcontainer(root: string, report: LintMigrationReport) {
    const file = ".devcontainer/devcontainer.json";
    const filePath = path.join(root, file);
    if (!existsSync(filePath)) return;
    const text = await Bun.file(filePath).text();
    const objectOf = (value: Json | undefined): JsonObject =>
      typeof value === "object" && value !== null && !Array.isArray(value) ? value : {};
    const listOf = (value: Json | undefined) => (Array.isArray(value) ? value : []);
    let devcontainer: JsonObject;
    try {
      devcontainer = objectOf(Bun.JSONC.parse(text) as Json);
    } catch {
      return;
    }
    const { extensions, settings, vscode, ...others } = objectOf(devcontainer.customizations);
    if (extensions === undefined && settings === undefined) return;
    const own = objectOf(vscode);
    const nested = {
      ...own,
      extensions: [...new Set([...listOf(own.extensions), ...listOf(extensions)])],
      settings: { ...objectOf(settings), ...objectOf(own.settings) },
    };
    try {
      JSON.parse(text);
    } catch {
      report.manual.push(
        `${file} is not plain JSON, so it was left as it is: put "extensions" and "settings" under "customizations.vscode", since the editor reads them nowhere else.`,
      );
      return;
    }
    const moved = { ...devcontainer, customizations: { ...others, vscode: nested } };
    await Bun.write(filePath, JsonFormatter.stringify(moved, file));
    report.changes.push({
      path: file,
      action: "modify",
      reason: "its extensions and settings are under customizations.vscode, where VS Code and Codespaces read them",
    });
  }

  static #withoutBiome(value: Json, block: string | null): Json {
    if (typeof value === "string") return value === FmtMigration.#biomeExtension ? FmtMigration.extension : value;
    if (Array.isArray(value)) return [...new Set(value.map((member) => FmtMigration.#withoutBiome(member, null)))];
    if (value === null || typeof value !== "object") return value;
    const moved: JsonObject = {};
    let wasDefault = false;
    for (const [key, member] of Object.entries(value)) {
      if (key === "editor.defaultFormatter" && member === FmtMigration.#biomeExtension) {
        wasDefault = true;
        continue;
      }
      const isBlock = /^(?:\[[^\]]+\])+$/.test(key);
      const next =
        key === "editor.codeActionsOnSave"
          ? FmtMigration.#actionsWithoutBiome(member)
          : FmtMigration.#withoutBiome(member, isBlock ? key : null);
      const emptied = typeof next === "object" && next !== null && Object.keys(next).length === 0;
      if (emptied && (isBlock || key === "editor.codeActionsOnSave")) continue;
      moved[key] = next;
    }
    if (!wasDefault) return moved;
    const akan = { "editor.defaultFormatter": FmtMigration.extension };
    if (block) return FmtMigration.#formats(block) ? { ...moved, ...akan } : moved;
    for (const language of FmtMigration.#languages) {
      const existing = moved[`[${language}]`];
      const settings = typeof existing === "object" && existing !== null && !Array.isArray(existing) ? existing : {};
      moved[`[${language}]`] = { ...akan, ...settings };
    }
    return moved;
  }

  static #formats(block: string) {
    return [...block.matchAll(/\[([^\]]+)\]/g)].every(([, language = ""]) =>
      FmtMigration.#languages.includes(language),
    );
  }

  static #actionsWithoutBiome(actions: Json): Json {
    const isBiome = (name: Json) => typeof name === "string" && name.endsWith(".biome");
    if (Array.isArray(actions)) return actions.filter((name) => !isBiome(name));
    if (typeof actions !== "object" || actions === null) return actions;
    return Object.fromEntries(Object.entries(actions).filter(([name]) => !isBiome(name)));
  }
}
