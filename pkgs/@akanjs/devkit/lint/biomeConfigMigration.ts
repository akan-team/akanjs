import { FmtConfig, type FmtValue } from "./fmtConfig";

export interface BiomeFormatCarry {
  settings: Record<string, FmtValue>;
  ignorePatterns: string[];
  notCarried: string[];
}

export interface BiomeConfigContext {
  gitignore: string;
  exists: (file: string) => boolean;
}

type Json = string | number | boolean | null | Json[] | { [key: string]: Json };
type JsonObject = Record<string, Json>;

//* Reads what a workspace's own biome.json asked of the formatter, as the settings and ignore patterns of a `[fmt]`
//* table. A key `bun fmt` has no counterpart for is listed, never guessed at.
export class BiomeConfigMigration {
  static readonly #formatted = ["**", "**/*", "**/*.ts", "**/*.tsx", "**/*.json", "**/*.jsonc"];
  //? `bun fmt` never enters node_modules, and the table every workspace gets already skips .claude.
  static readonly #alwaysSkipped = /^(?:\*\*\/)?(?:node_modules|\.claude)(?:\/\*\*)?\/?$/;

  static readonly #defaults: Record<string, FmtValue> = {
    printWidth: FmtConfig.settings.printWidth,
    useTabs: false,
    tabWidth: 2,
    endOfLine: "lf",
    bracketSpacing: true,
    bracketSameLine: false,
    singleQuote: false,
    jsxSingleQuote: false,
    semi: true,
    trailingComma: "all",
    arrowParens: "always",
    quoteProps: "as-needed",
  };

  static carry(config: JsonObject, context: BiomeConfigContext): BiomeFormatCarry {
    const carry: BiomeFormatCarry = { settings: {}, ignorePatterns: [], notCarried: [] };
    const shared = BiomeConfigMigration.#objectOf(config.formatter);
    const script = BiomeConfigMigration.#objectOf(BiomeConfigMigration.#objectOf(config.javascript).formatter);
    BiomeConfigMigration.#layout(shared, "formatter", carry);
    BiomeConfigMigration.#layout(script, "javascript.formatter", carry);
    BiomeConfigMigration.#scriptStyle(script, carry);
    for (const language of ["json", "css", "graphql", "html", "grit"]) {
      const formatter = BiomeConfigMigration.#objectOf(BiomeConfigMigration.#objectOf(config[language]).formatter);
      carry.notCarried.push(...Object.keys(formatter).map((key) => `${language}.formatter.${key}`));
    }
    BiomeConfigMigration.#assist(BiomeConfigMigration.#objectOf(config.assist), "assist", carry);
    for (const [holder, label] of [
      [BiomeConfigMigration.#objectOf(config.files), "files.includes"],
      [shared, "formatter.includes"],
    ] as const)
      BiomeConfigMigration.#includes(holder.includes, label, carry);
    BiomeConfigMigration.#overrides(config.overrides, carry);
    const covered = BiomeConfigMigration.#gitignored(context.gitignore);
    carry.ignorePatterns = [...new Set(carry.ignorePatterns)].filter(
      (pattern) =>
        !BiomeConfigMigration.#alwaysSkipped.test(pattern) &&
        !FmtConfig.ignorePatterns.includes(pattern) &&
        !covered(pattern) &&
        (/[*?[{]/.test(pattern) || context.exists(pattern)),
    );
    for (const [key, value] of Object.entries(carry.settings))
      if (BiomeConfigMigration.#defaults[key] === value) delete carry.settings[key];
    return carry;
  }

  static #layout(formatter: JsonObject, label: string, { settings, notCarried }: BiomeFormatCarry) {
    const known = ["lineWidth", "indentStyle", "indentWidth", "lineEnding", "bracketSpacing", "bracketSameLine"];
    const { enabled, lineWidth, indentStyle, indentWidth, lineEnding, bracketSpacing, bracketSameLine } = formatter;
    if (enabled === false) notCarried.push(`${label}.enabled (the formatter was off: bun fmt has no such switch)`);
    if (typeof lineWidth === "number") settings.printWidth = lineWidth;
    if (indentStyle === "tab" || indentStyle === "space") settings.useTabs = indentStyle === "tab";
    if (typeof indentWidth === "number") settings.tabWidth = indentWidth;
    if (typeof lineEnding === "string") settings.endOfLine = lineEnding;
    if (typeof bracketSpacing === "boolean") settings.bracketSpacing = bracketSpacing;
    if (typeof bracketSameLine === "boolean") settings.bracketSameLine = bracketSameLine;
    const style = [
      "quoteStyle",
      "jsxQuoteStyle",
      "semicolons",
      "trailingCommas",
      "arrowParentheses",
      "quoteProperties",
    ];
    const read = label === "formatter" ? [...known, "enabled", "includes"] : [...known, "enabled", ...style];
    notCarried.push(
      ...Object.keys(formatter)
        .filter((key) => !read.includes(key))
        .map((key) => `${label}.${key}`),
    );
  }

  static #scriptStyle(formatter: JsonObject, { settings }: BiomeFormatCarry) {
    const { quoteStyle, jsxQuoteStyle, semicolons, trailingCommas, arrowParentheses, quoteProperties } = formatter;
    if (typeof quoteStyle === "string") settings.singleQuote = quoteStyle === "single";
    if (typeof jsxQuoteStyle === "string") settings.jsxSingleQuote = jsxQuoteStyle === "single";
    if (typeof semicolons === "string") settings.semi = semicolons !== "asNeeded";
    if (typeof trailingCommas === "string") settings.trailingComma = trailingCommas;
    if (typeof arrowParentheses === "string")
      settings.arrowParens = arrowParentheses === "asNeeded" ? "avoid" : "always";
    if (typeof quoteProperties === "string")
      settings.quoteProps = quoteProperties === "preserve" ? "preserve" : "as-needed";
  }

  static #assist(assist: JsonObject, label: string, { settings, notCarried }: BiomeFormatCarry) {
    const source = BiomeConfigMigration.#objectOf(BiomeConfigMigration.#objectOf(assist.actions).source);
    if (assist.enabled === false || source.organizeImports === "off") settings.sortImports = false;
    else if (typeof source.organizeImports === "object")
      notCarried.push(`${label}.actions.source.organizeImports (its groups: bun fmt orders imports its own way)`);
    notCarried.push(
      ...Object.keys(source)
        .filter((key) => key !== "organizeImports")
        .map((key) => `${label}.actions.source.${key}`),
    );
  }

  static #includes(includes: Json | undefined, label: string, { ignorePatterns, notCarried }: BiomeFormatCarry) {
    if (!Array.isArray(includes)) return;
    for (const pattern of includes) {
      if (typeof pattern !== "string") continue;
      if (pattern.startsWith("!")) ignorePatterns.push(pattern.replace(/^!+/, ""));
      else if (!BiomeConfigMigration.#formatted.includes(pattern))
        notCarried.push(
          `${label} ${JSON.stringify(pattern)} (bun fmt takes what it skips, not what it formats: see ignorePatterns)`,
        );
    }
  }

  static #overrides(overrides: Json | undefined, carry: BiomeFormatCarry) {
    if (!Array.isArray(overrides)) return;
    for (const [index, entry] of overrides.entries()) {
      const override = BiomeConfigMigration.#objectOf(entry);
      const formatter = BiomeConfigMigration.#objectOf(override.formatter);
      const includes = Array.isArray(override.includes)
        ? override.includes.filter((pattern) => typeof pattern === "string")
        : [];
      const rest = Object.keys(formatter).filter((key) => key !== "enabled");
      if (formatter.enabled === false)
        carry.ignorePatterns.push(...includes.filter((pattern) => !pattern.startsWith("!")));
      const named = [
        ...rest.map((key) => `formatter.${key}`),
        ...Object.keys(override).filter((key) => !["includes", "formatter", "linter", "plugins"].includes(key)),
      ];
      if (named.length)
        carry.notCarried.push(
          `overrides[${index}] ${named.join(", ")} for ${JSON.stringify(includes)} (a [fmt] table holds one set of settings)`,
        );
    }
  }

  //? A .gitignore line with no slash in it matches at any depth, so it also covers a longer path ending in its name.
  static #gitignored(gitignore: string) {
    const lines = gitignore
      .split("\n")
      .map((line) => line.trim())
      .filter((line) => line && !line.startsWith("#") && !line.startsWith("!"))
      .map((line) => BiomeConfigMigration.#formOf(line));
    return (pattern: string) => {
      const { anywhere, name } = BiomeConfigMigration.#formOf(pattern);
      return lines.some((line) =>
        line.anywhere ? name === line.name || name.endsWith(`/${line.name}`) : !anywhere && name === line.name,
      );
    };
  }

  static #formOf(pattern: string) {
    const trimmed = pattern.replace(/\/\*\*$/, "").replace(/\/$/, "");
    return {
      anywhere: trimmed.startsWith("**/") || !trimmed.includes("/"),
      name: trimmed.replace(/^(?:\*\*\/|\/)/, ""),
    };
  }

  static #objectOf(value: Json | undefined): JsonObject {
    return typeof value === "object" && value !== null && !Array.isArray(value) ? value : {};
  }
}
