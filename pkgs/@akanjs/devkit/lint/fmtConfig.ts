import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { CliError } from "../util/cliError";

export interface FmtSettings {
  flavor: string;
  printWidth: number;
  sortPackageJson: boolean;
  sortImports: { newlinesBetween: boolean; partitionByNewline: boolean };
  sortTailwindcss: { stylesheet: string; functions: string[]; attributes: string[] };
}

export type FmtValue = string | number | boolean;

export interface FmtAdditions {
  settings?: Record<string, FmtValue>;
  ignorePatterns?: string[];
}

//* The `[fmt]` table `bun fmt` reads from the workspace's `bunfig.toml`. TOML has no `extends`, so the table is
//* written into each workspace, and this is the one copy it is written from.
export class FmtConfig {
  static readonly file = "bunfig.toml";
  static readonly biomeFiles = ["biome.json", "biome.jsonc"];

  static readonly settings: FmtSettings = {
    flavor: "oxfmt",
    printWidth: 120,
    //? The oxfmt flavor sorts the keys of every package.json unless told not to.
    sortPackageJson: false,
    //? A blank line between imports stays where the author put it, and no group gets one added.
    sortImports: { newlinesBetween: false, partitionByNewline: true },
    //? One stylesheet for every app and lib: the framework's tokens are known, and an app's own utility sorts first.
    sortTailwindcss: {
      stylesheet: "node_modules/@akanjs/devkit/lint/classOrder.css",
      functions: ["cn"],
      attributes: ["classList"],
    },
  };

  //? Bun also formats languages it guesses from a name (an .inc read as HTML, a README as Markdown, .webmanifest,
  //? .babelrc), so the table lists what to format and skips the rest: an Akan workspace formats TypeScript and JSON.
  static readonly formatted = ["*", "!*/", "!*.{ts,tsx,json,jsonc}"];

  //? The first entry the tables of 4.0 release candidates carried: every extension left as written, named one by one.
  static readonly legacyDenyList =
    "*.{cjs,css,cts,example,gql,graphql,handlebars,hbs,htm,html,js,json5,jsx,less,markdown,md,mdx,mjs,mts,scss,svelte,toml,vue,yaml,yml}";

  //? Under the oxfmt flavor a path named on the command line or given as --stdin-filepath is formatted even when
  //? .gitignore lists it, and a syntax error quotes the line: the env files that hold secrets are named here as well.
  static readonly ignorePatterns = [
    ...FmtConfig.formatted,
    ".claude/",
    "**/env/env.client.*.ts",
    "!**/env/env.client.type.ts",
    "!**/env/env.client.example.ts",
    "**/env/env.server.*.ts",
    "!**/env/env.server.example.ts",
  ];

  static block({ settings = {}, ignorePatterns = [] }: FmtAdditions = {}) {
    const { flavor, printWidth, sortPackageJson, sortImports, sortTailwindcss } = FmtConfig.settings;
    const list = (values: string[]) => `[${values.map((value) => JSON.stringify(value)).join(", ")}]`;
    const lines: Record<string, string> = {
      flavor: JSON.stringify(flavor),
      printWidth: String(printWidth),
      sortPackageJson: String(sortPackageJson),
      sortImports: `{ newlinesBetween = ${sortImports.newlinesBetween}, partitionByNewline = ${sortImports.partitionByNewline} }`,
      sortTailwindcss: `{ stylesheet = ${JSON.stringify(sortTailwindcss.stylesheet)}, functions = ${list(sortTailwindcss.functions)}, attributes = ${list(sortTailwindcss.attributes)} }`,
    };
    for (const [key, value] of Object.entries(settings)) lines[key] = JSON.stringify(value);
    return [
      "[fmt]",
      ...Object.entries(lines).map(([key, value]) => `${key} = ${value}`),
      "ignorePatterns = [",
      ...[...FmtConfig.ignorePatterns, ...ignorePatterns].map((pattern) => `  ${JSON.stringify(pattern)},`),
      "]",
      "",
    ].join("\n");
  }

  static read(root: string): Record<string, unknown> | null {
    const file = path.join(root, FmtConfig.file);
    if (!existsSync(file)) return null;
    try {
      const { fmt } = Bun.TOML.parse(readFileSync(file, "utf8")) as { fmt?: Record<string, unknown> };
      return fmt && typeof fmt === "object" ? fmt : null;
    } catch {
      return null;
    }
  }

  static isConfigured(root: string) {
    return FmtConfig.read(root) !== null;
  }

  static biomeConfigIn(root: string) {
    return FmtConfig.biomeFiles.find((name) => existsSync(path.join(root, name))) ?? null;
  }

  //? Without the table `bun fmt` formats at 80 columns in Prettier's style, and every file in the workspace changes.
  static assertConfigured(root: string) {
    const biome = FmtConfig.biomeConfigIn(root);
    if (FmtConfig.isConfigured(root) && !biome) return;
    throw new CliError(
      "refused",
      `${biome ? `${biome} is still at the workspace root` : `No [fmt] table in ${FmtConfig.file} at the workspace root`}. Formatting runs on \`bun fmt\`: run \`akan repair lint\` to move the workspace off Biome.`,
    );
  }

  static rootOf(dir: string): string {
    if (FmtConfig.isConfigured(dir)) return dir;
    const parent = path.dirname(dir);
    if (parent === dir) throw new CliError("refused", `No ${FmtConfig.file} with a [fmt] table found from ${dir}`);
    return FmtConfig.rootOf(parent);
  }
}
