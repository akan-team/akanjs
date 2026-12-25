import { describe, expect, test } from "bun:test";
import { existsSync } from "node:fs";
import { mkdir, readFile, symlink } from "node:fs/promises";
import path from "node:path";
import { tempDirs, writeText } from "../test/testHelpers";
import { BiomeConfigMigration } from "./biomeConfigMigration";
import { FmtConfig } from "./fmtConfig";
import { FmtMigration } from "./fmtMigration";
import { FormatIgnoreMigration } from "./formatIgnoreMigration";
import { LintCheck } from "./lintCheck";
import { Linter } from "./linter";
import { LintMigration } from "./lintMigration";

const makeTempRoot = tempDirs("akan-devkit-fmt-migration-");
const devkitDir = path.resolve(import.meta.dir, "..");
const repoRoot = path.resolve(devkitDir, "../../..");
const templateDir = path.join(devkitDir, "templates/workspaceRoot");

const hookOf35 = `set -e

# Find commit files
echo "Finding commit files..."
FILES=$(git diff --cached --name-only --diff-filter=ACMR | sed 's| |\\\\ |g')
[ -z "$FILES" ] && exit 0

# Filter out ts, tsx, json files, should not exit when there are no lint files
LINT_FILES=$(echo "$FILES" | grep -E '(\\.ts|\\.tsx)$' || true)

echo "Checking commit files with Biome..."
# Run Biome autofix if there are lint files. Any remaining errors fail the commit.
if [ -n "$LINT_FILES" ]; then
  echo "$LINT_FILES" | xargs ./node_modules/.bin/biome check --write --no-errors-on-unmatched --diagnostic-level=error
  echo "$LINT_FILES" | xargs git add --
fi
`;

const hookOfLintMove = hookOf35.replace(
  '  echo "$LINT_FILES" | xargs git add --\n',
  '  echo "$LINT_FILES" | xargs git add --\n  echo "$LINT_FILES" | xargs bun lint --no-script --no-type-aware --no-error-on-unmatched-pattern --quiet\n',
);

const biomeEditor = {
  "typescript.tsdk": "node_modules/typescript/lib",
  "editor.defaultFormatter": "biomejs.biome",
  "editor.formatOnSave": true,
  "editor.codeActionsOnSave": { "source.fixAll.biome": "always" },
  "[typescript]": { "editor.defaultFormatter": "biomejs.biome" },
  "[typescriptreact]": { "editor.defaultFormatter": "biomejs.biome" },
  "[javascript]": { "editor.defaultFormatter": "biomejs.biome" },
  "[javascriptreact]": { "editor.defaultFormatter": "biomejs.biome" },
  "[json]": { "editor.defaultFormatter": "biomejs.biome" },
};

const templateBiome = {
  $schema: "https://biomejs.dev/schemas/2.5.15/schema.json",
  extends: ["@akanjs/devkit/biome.base.json"],
  files: {
    includes: [
      "**/*.ts",
      "**/*.tsx",
      "**/*.json",
      "**/*.jsonc",
      "!infra/master/createRecords.ts",
      "!pkgs/contract/env.ts",
      "!!**/node_modules",
      "!!**/dist",
      "!!**/.akan",
      "!!**/.claude",
      "!!**/dump",
      "!!**/local",
      "!!**/ios/DerivedData",
    ],
  },
};

const unformatted = 'import { b } from "./b";\nimport { a } from "./a";\n\nexport const sum = [a,\n  b];\n';

//? The workspace a release with lint on `bun lint` and formatting still on Biome scaffolded.
const workspaceAfterLintMove = async () => {
  const root = await makeTempRoot();
  await mkdir(path.join(root, "node_modules", "@akanjs"), { recursive: true });
  //? A junction needs no privilege on Windows, and the type is ignored elsewhere.
  await symlink(devkitDir, path.join(root, "node_modules", "@akanjs", "devkit"), "junction");
  await symlink(
    path.join(repoRoot, "node_modules/tailwindcss"),
    path.join(root, "node_modules/tailwindcss"),
    "junction",
  );
  await writeText(path.join(root, "biome.json"), `${JSON.stringify(templateBiome, null, 2)}\n`);
  await writeText(path.join(root, Linter.configFile), Linter.workspaceConfig);
  await writeText(path.join(root, "bunfig.toml"), "");
  await writeText(
    path.join(root, ".gitignore"),
    "**/dist\n**/node_modules\n**/.akan\n.vscode/*\ndump\nlocal\nDerivedData\n",
  );
  await writeText(
    path.join(root, "package.json"),
    `${JSON.stringify({ name: "demo", dependencies: { akanjs: "4.0.0" }, devDependencies: { "@biomejs/biome": "2.5.15", typescript: "6.0.0" } }, null, 2)}\n`,
  );
  await writeText(path.join(root, "tsconfig.json"), '{\n  "compilerOptions": { "strict": true }\n}\n');
  await writeText(path.join(root, ".husky/pre-commit"), hookOfLintMove);
  await writeText(path.join(root, ".vscode/settings.json"), `${JSON.stringify(biomeEditor, null, 2)}\n`);
  await writeText(
    path.join(root, ".devcontainer/devcontainer.json"),
    `${JSON.stringify({ name: "demo", customizations: { extensions: ["oven.bun-vscode", "biomejs.biome"], settings: biomeEditor } }, null, 2)}\n`,
  );
  await writeText(path.join(root, "apps/demo/common/sum.ts"), unformatted);
  await writeText(
    path.join(root, "apps/demo/common/table.ts"),
    "// biome-ignore format: a table kept in columns\nexport const table = [1,  2];\n",
  );
  return root;
};

const read = (root: string, file: string) => readFile(path.join(root, file), "utf-8");

describe("FmtMigration", () => {
  test("moves a workspace whose lint already moved off Biome, and does nothing the second time", async () => {
    const root = await workspaceAfterLintMove();
    const first = await LintMigration.run(root);

    expect(first.changes.map(({ path: file, action }) => `${action} ${file}`)).toEqual([
      "create bunfig.toml",
      "remove biome.json",
      "modify package.json",
      "modify .husky/pre-commit",
      "modify .vscode/settings.json",
      "modify .devcontainer/devcontainer.json",
      "modify .devcontainer/devcontainer.json",
      "modify apps/demo/common/table.ts",
    ]);
    expect(await read(root, "bunfig.toml")).toBe(FmtConfig.block());
    expect(existsSync(path.join(root, "biome.json"))).toBe(false);
    expect(JSON.parse(await read(root, "package.json"))).toEqual({
      name: "demo",
      dependencies: { akanjs: "4.0.0" },
      devDependencies: { typescript: "6.0.0" },
    });
    expect(await read(root, ".husky/pre-commit")).toBe(FmtMigration.hook);
    expect(await read(root, ".vscode/settings.json")).toBe(await read(templateDir, ".vscode/settings.json.template"));
    expect(JSON.parse(await read(root, ".devcontainer/devcontainer.json"))).toEqual({
      name: "demo",
      customizations: {
        vscode: {
          extensions: ["oven.bun-vscode", "akanjs.akan"],
          settings: JSON.parse(await read(templateDir, ".vscode/settings.json.template")),
        },
      },
    });
    expect(await read(root, "apps/demo/common/table.ts")).toBe(
      "// a table kept in columns\n// prettier-ignore\nexport const table = [1,  2];\n",
    );
    expect(await read(root, "apps/demo/common/sum.ts")).toBe(unformatted);
    expect(first).toMatchObject({ leftovers: [], manual: [], unformatted: 1, formatted: 0 });

    const second = await LintMigration.run(root);
    expect(second).toEqual({ changes: [], leftovers: [], manual: [], unformatted: 1, formatted: 0 });

    const third = await LintMigration.run(root, { reformat: true });
    expect(third).toEqual({ changes: [], leftovers: [], manual: [], unformatted: 0, formatted: 1 });
    expect(await read(root, "apps/demo/common/sum.ts")).toBe(
      'import { a } from "./a";\nimport { b } from "./b";\n\nexport const sum = [a, b];\n',
    );
    expect(await read(root, "apps/demo/common/table.ts")).toContain("[1,  2]");

    const printed: string[] = [];
    const failure = await LintCheck.run({
      root,
      targets: [path.join(root, "apps/demo")],
      write: false,
      typeAware: false,
      maxDiagnostics: 0,
      color: false,
      print: (text) => printed.push(text),
    }).catch((error: unknown) => error);
    expect([failure, printed.filter((text) => text.includes(" error "))]).toEqual([undefined, []]);
  }, 120_000);

  test("keeps the tables of a bunfig.toml that had none for the formatter, and what a custom hook does besides", async () => {
    const root = await workspaceAfterLintMove();
    await writeText(path.join(root, "bunfig.toml"), "[test]\npreload = []\n");
    await writeText(
      path.join(root, ".husky/pre-commit"),
      'npx lint-staged\necho "$LINT_FILES" | xargs biome check --write\necho "$LINT_FILES" | xargs git add --\n',
    );

    await LintMigration.run(root);

    expect(await read(root, "bunfig.toml")).toBe(`[test]\npreload = []\n\n${FmtConfig.block()}`);
    expect(await read(root, ".husky/pre-commit")).toBe(
      'npx lint-staged\nbun fmt --no-script --staged\necho "$LINT_FILES" | xargs bun lint --no-script --no-type-aware --no-error-on-unmatched-pattern --quiet\n',
    );
  }, 60_000);

  test("leaves a hook, an editor file and a Biome config it cannot read to the person, saying what to change", async () => {
    const root = await workspaceAfterLintMove();
    await writeText(path.join(root, ".husky/pre-commit"), "npx lint-staged && biome check .\n");
    await writeText(
      path.join(root, ".vscode/settings.json"),
      '{\n  // ours\n  "editor.defaultFormatter": "biomejs.biome"\n}\n',
    );
    await writeText(path.join(root, "biome.json"), "{ formatter: \n");

    const { changes, manual } = await LintMigration.run(root);

    expect(changes.map(({ path: file }) => file)).not.toContain(".husky/pre-commit");
    expect(existsSync(path.join(root, "biome.json"))).toBe(true);
    expect(await read(root, ".vscode/settings.json")).toContain("biomejs.biome");
    expect(manual).toEqual([
      expect.stringContaining("biome.json could not be read"),
      expect.stringContaining(".husky/pre-commit runs Biome in a form this repair does not know"),
      expect.stringContaining(".vscode/settings.json names the Biome extension and is not plain JSON"),
    ]);
    await expect(
      LintCheck.run({
        root,
        targets: [path.join(root, "apps/demo")],
        write: false,
        typeAware: false,
        maxDiagnostics: 0,
        color: false,
        print: () => {},
      }),
    ).rejects.toThrow("biome.json is still at the workspace root");
  }, 60_000);

  test("lists a file a whole-file comment kept as written, so formatting the workspace leaves it alone", async () => {
    const root = await workspaceAfterLintMove();
    const table = "export const rows = [\n  [1,   2],\n  [10, 20],\n];\n";
    await writeText(
      path.join(root, "apps/demo/page/[id]/table.ts"),
      `// biome-ignore-all format: pasted from the sheet\n${table}`,
    );

    const first = await LintMigration.run(root, { reformat: true });

    expect(await read(root, "bunfig.toml")).toBe(
      FmtConfig.block({ ignorePatterns: ["apps/demo/page/\\[id\\]/table.ts"] }),
    );
    expect(first.changes.filter(({ path: file }) => file.endsWith("table.ts"))).toEqual([
      { path: "apps/demo/common/table.ts", action: "modify", reason: expect.stringContaining("prettier-ignore") },
      { path: "apps/demo/page/[id]/table.ts", action: "modify", reason: expect.stringContaining("ignorePatterns") },
    ]);
    expect(first.leftovers).toEqual([]);
    expect(await read(root, "apps/demo/page/[id]/table.ts")).toBe(`// pasted from the sheet\n${table}`);

    const second = await LintMigration.run(root, { reformat: true });
    expect(second).toEqual({ changes: [], leftovers: [], manual: [], unformatted: 0, formatted: 0 });
  }, 120_000);

  test("rewrites the deny-list a 4.0 release candidate wrote into an allow-list, and keeps what the owner added", async () => {
    const root = await workspaceAfterLintMove();
    const owned = ['"apps/demo/legacy/"', '"!**/env/env.server.example.ts"'];
    await writeText(
      path.join(root, "bunfig.toml"),
      `[fmt]\nprintWidth = 90\nignorePatterns = [\n  ${JSON.stringify(FmtConfig.legacyDenyList)},\n  ${owned.join(",\n  ")},\n]\n`,
    );

    const { changes } = await LintMigration.run(root);

    expect(await read(root, "bunfig.toml")).toBe(
      `[fmt]\nprintWidth = 90\nignorePatterns = [\n  "*",\n  "!*/",\n  "!*.{ts,tsx,json,jsonc}",\n  ${owned.join(",\n  ")},\n]\n`,
    );
    expect(changes).toContainEqual({
      path: "bunfig.toml",
      action: "modify",
      reason: expect.stringContaining("TypeScript and JSON"),
    });
    const again = await LintMigration.run(root);
    expect(again.changes).toEqual([]);
  }, 120_000);

  test("says what a [fmt] table that was already there did not get, and what else still runs Biome, and keeps CRLF", async () => {
    const root = await workspaceAfterLintMove();
    await writeText(path.join(root, "bunfig.toml"), "[fmt]\nprintWidth = 90\n");
    await writeText(
      path.join(root, "biome.json"),
      `${JSON.stringify({ ...templateBiome, formatter: { lineWidth: 100 } }, null, 2)}\n`,
    );
    await writeText(
      path.join(root, "package.json"),
      `${JSON.stringify({ name: "demo", scripts: { check: "biome ci .", build: "akan build" }, devDependencies: { "@biomejs/biome": "2.5.15" } }, null, 2)}\n`,
    );
    await writeText(path.join(root, ".github/workflows/ci.yml"), "steps:\n  - run: bunx biome ci .\n");
    await writeText(path.join(root, ".github/workflows/deploy.yml"), "steps:\n  - run: akan build demo\n");
    await writeText(
      path.join(root, "apps/demo/common/sheet.ts"),
      "// biome-ignore-all format: pasted from the sheet\nexport const rows = [1,  2];\n",
    );

    await writeText(
      path.join(root, "apps/demo/common/crlf.ts"),
      "// biome-ignore format: a pair per row\r\nexport const pairs = [1,  2];\r\n",
    );

    const { manual, leftovers } = await LintMigration.run(root);

    expect(await read(root, "bunfig.toml")).toBe("[fmt]\nprintWidth = 90\n");
    expect(manual).toEqual([
      expect.stringMatching(
        /^bunfig\.toml already had a \[fmt\] table, so it was left as it is and printWidth = 100 from biome\.json is not in it\./,
      ),
      expect.stringMatching(/^package\.json still runs Biome in "check" under scripts: /),
      expect.stringMatching(/^\.github\/workflows\/ci\.yml still runs Biome: /),
    ]);
    expect(leftovers).toEqual([{ path: "apps/demo/common/sheet.ts", line: 1, why: "format-file" }]);
    expect(await read(root, "apps/demo/common/sheet.ts")).toContain("biome-ignore-all format");
    expect(await read(root, "apps/demo/common/crlf.ts")).toBe(
      "// a pair per row\r\n// prettier-ignore\r\nexport const pairs = [1,  2];\r\n",
    );
  }, 60_000);

  test("has the hook look among the workspace's dependencies for a Bun that is listed there", async () => {
    const root = await workspaceAfterLintMove();
    await LintMigration.run(root);
    const oldHook = FmtMigration.hook.replace(/# A host with only Node.*\nPATH=.*\n/, "");
    expect(oldHook).not.toContain("node_modules/.bin");
    await writeText(path.join(root, ".husky/pre-commit"), oldHook);

    expect((await LintMigration.run(root)).changes).toEqual([]);
    expect(await read(root, ".husky/pre-commit")).toBe(oldHook);

    await writeText(path.join(root, "package.json"), '{ "name": "demo", "dependencies": { "bun": "1.5.0" } }\n');
    expect((await LintMigration.run(root)).changes).toEqual([
      {
        path: ".husky/pre-commit",
        action: "modify",
        reason: "the hook finds the Bun that package.json lists, on a host with none of its own",
      },
    ]);
    expect(await read(root, ".husky/pre-commit")).toBe(FmtMigration.hook);
    expect((await LintMigration.run(root)).changes).toEqual([]);
  }, 60_000);

  test("moves the devcontainer's extensions and settings to where the editor reads them, and keeps the rest", async () => {
    const root = await workspaceAfterLintMove();
    await LintMigration.run(root);
    const file = path.join(root, ".devcontainer/devcontainer.json");
    const settings = { "editor.formatOnSave": true, "editor.tabSize": 2 };
    const written = (customizations: object) => writeText(file, JSON.stringify({ name: "demo", customizations }));
    const customizations = async () =>
      (JSON.parse(await readFile(file, "utf-8")) as { customizations: object }).customizations;

    await written({ extensions: ["akanjs.akan"], settings, jetbrains: { backend: "IntelliJ" } });
    expect((await LintMigration.run(root)).changes.map((change) => change.path)).toEqual([
      ".devcontainer/devcontainer.json",
    ]);
    expect(await customizations()).toEqual({
      jetbrains: { backend: "IntelliJ" },
      vscode: { extensions: ["akanjs.akan"], settings },
    });
    expect((await LintMigration.run(root)).changes).toEqual([]);

    await written({
      extensions: ["akanjs.akan"],
      settings,
      vscode: { extensions: ["my.own", "akanjs.akan"], settings: { "editor.tabSize": 4 } },
    });
    await LintMigration.run(root);
    expect(await customizations()).toEqual({
      vscode: {
        extensions: ["my.own", "akanjs.akan"],
        settings: { "editor.formatOnSave": true, "editor.tabSize": 4 },
      },
    });

    await writeText(file, '{ // mine\n "customizations": { "extensions": ["a.b"] } }\n');
    const { changes, manual } = await LintMigration.run(root);
    expect(changes).toEqual([]);
    expect(manual).toEqual([expect.stringContaining('put "extensions" and "settings" under "customizations.vscode"')]);
  }, 60_000);

  test("writes the hook and the editor settings a new workspace is created with", async () => {
    const devcontainer = JSON.parse(await read(templateDir, ".devcontainer/devcontainer.json.template")) as {
      customizations: { vscode: { extensions: string[]; settings: object } };
    };
    expect(Object.keys(devcontainer.customizations)).toEqual(["vscode"]);
    expect(devcontainer.customizations.vscode.extensions).toEqual(["oven.bun-vscode", FmtMigration.extension]);
    expect(devcontainer.customizations.vscode.settings).toEqual(
      JSON.parse(await read(templateDir, ".vscode/settings.json.template")),
    );
    expect(await read(templateDir, ".husky/pre-commit.template")).toBe(FmtMigration.hook);
    expect(await read(templateDir, ".vscode/settings.json.template")).toContain(
      `"editor.defaultFormatter": "${FmtMigration.extension}"`,
    );
    expect(JSON.parse(await read(templateDir, ".vscode/extensions.json.template"))).toEqual({
      recommendations: [FmtMigration.extension, "oven.bun-vscode"],
    });
    expect(existsSync(path.join(templateDir, "biome.json.template"))).toBe(false);
  });
});

describe("BiomeConfigMigration", () => {
  const context = { gitignore: "**/dist\n/local\ndump/\n", exists: (file: string) => file === "apps/demo/legacy.ts" };

  test("carries nothing from the config a workspace was created with", () => {
    const gitignore = "**/dist\n**/.akan\ndump\nlocal\nDerivedData\n";
    expect(BiomeConfigMigration.carry(templateBiome, { ...context, gitignore })).toEqual({
      settings: {},
      ignorePatterns: [],
      notCarried: [],
    });
    expect(BiomeConfigMigration.carry(templateBiome, { ...context, gitignore: "/dump\n" }).ignorePatterns).toEqual([
      "**/dist",
      "**/.akan",
      "**/dump",
      "**/local",
      "**/ios/DerivedData",
    ]);
  });

  test("carries the settings that differ, the files left out, and lists what bun fmt has no setting for", () => {
    const carry = BiomeConfigMigration.carry(
      {
        formatter: { lineWidth: 100, indentStyle: "space", indentWidth: 4, attributePosition: "multiline" },
        javascript: {
          formatter: {
            quoteStyle: "single",
            semicolons: "asNeeded",
            trailingCommas: "all",
            arrowParentheses: "asNeeded",
          },
        },
        json: { formatter: { trailingCommas: "none" } },
        assist: { actions: { source: { organizeImports: "off", useSortedKeys: "on" } } },
        files: {
          includes: ["**", "**/*.css", "!apps/demo/legacy.ts", "!apps/demo/gone.ts", "!!**/dist", "!**/*.gen.ts"],
        },
        overrides: [
          { includes: ["apps/demo/vendor/**"], formatter: { enabled: false } },
          { includes: ["apps/demo/page/**"], formatter: { lineWidth: 80 } },
        ],
      },
      context,
    );

    expect(carry.settings).toEqual({
      printWidth: 100,
      tabWidth: 4,
      singleQuote: true,
      semi: false,
      arrowParens: "avoid",
      sortImports: false,
    });
    expect(carry.ignorePatterns).toEqual(["apps/demo/legacy.ts", "**/*.gen.ts", "apps/demo/vendor/**"]);
    expect(carry.notCarried).toEqual([
      "formatter.attributePosition",
      "json.formatter.trailingCommas",
      "assist.actions.source.useSortedKeys",
      expect.stringContaining('files.includes "**/*.css"'),
      expect.stringContaining('overrides[1] formatter.lineWidth for ["apps/demo/page/**"]'),
    ]);
    const block = FmtConfig.block(carry);
    expect(block).toContain("printWidth = 100\n");
    expect(block).toContain("sortImports = false\n");
    expect(block).toContain('arrowParens = "avoid"\n');
    expect(block).toContain('  "apps/demo/vendor/**",\n]');
    expect(Bun.TOML.parse(block)).toMatchObject({ fmt: { printWidth: 100, semi: false, singleQuote: true } });
  });
});

describe("FormatIgnoreMigration", () => {
  test("turns a format or class-order comment into prettier-ignore under its reason, and lists a range and a whole file", () => {
    const source = [
      "// biome-ignore-all format: generated",
      "// biome-ignore format: a table kept in columns",
      "export const table = [1,  2];",
      "export const Card = () => (",
      "  <div>",
      "    {/* biome-ignore lint/nursery/useSortedClasses: the order is the animation's */}",
      '    <p className="b a" />',
      "    {/* biome-ignore format: */}",
      "    <p />",
      "  </div>",
      ");",
      "// biome-ignore-start format: kept",
      "// biome-ignore lint/suspicious/noExplicitAny: not this class's",
      "",
    ].join("\n");

    expect(FormatIgnoreMigration.rewrite(source)).toEqual({
      text: [
        "// biome-ignore-all format: generated",
        "// a table kept in columns",
        "// prettier-ignore",
        "export const table = [1,  2];",
        "export const Card = () => (",
        "  <div>",
        "    {/* the order is the animation's */}",
        "    {/* prettier-ignore */}",
        '    <p className="b a" />',
        "    {/* prettier-ignore */}",
        "    <p />",
        "  </div>",
        ");",
        "// biome-ignore-start format: kept",
        "// biome-ignore lint/suspicious/noExplicitAny: not this class's",
        "",
      ].join("\n"),
      converted: 3,
      left: [
        { line: 1, why: "format-file" },
        { line: 14, why: "format-range" },
      ],
      listed: false,
    });
  });

  test("leaves only the reason of a whole-file comment whose file the table lists", () => {
    const source = '// biome-ignore-all format: pasted from the sheet\n"use client";\nexport const rows = [1,  2];\n';

    expect(FormatIgnoreMigration.ignoresFile(source)).toBe(true);
    expect(FormatIgnoreMigration.ignoresFile("// biome-ignore-all lint/nursery/useSortedClasses: ours\n")).toBe(false);
    expect(FormatIgnoreMigration.ignoresFile("// biome-ignore format: one statement\n")).toBe(false);
    expect(FormatIgnoreMigration.rewrite(source, { listed: true })).toEqual({
      text: '// pasted from the sheet\n"use client";\nexport const rows = [1,  2];\n',
      converted: 0,
      left: [],
      listed: true,
    });
    expect(FormatIgnoreMigration.patternOf("apps/demo/page/[id]/{a}/table.ts")).toBe(
      "apps/demo/page/\\[id\\]/\\{a\\}/table.ts",
    );
  });
});
