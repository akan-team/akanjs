import { describe, expect, test } from "bun:test";
import { mkdir, symlink } from "node:fs/promises";
import path from "node:path";
import { tempDirs, writeText } from "../test/testHelpers";
import { CliError } from "../util/cliError";
import { Linter } from "./linter";

const makeTempRoot = tempDirs("akan-devkit-linter-");
const devkitDir = path.resolve(import.meta.dir, "..");

const workspace = async ({ config = true }: { config?: boolean } = {}) => {
  const root = await makeTempRoot();
  //? A junction needs no privilege on Windows, and the type is ignored elsewhere.
  await mkdir(path.join(root, "node_modules", "@akanjs"), { recursive: true });
  await symlink(devkitDir, path.join(root, "node_modules", "@akanjs", "devkit"), "junction");
  if (config)
    await writeText(
      path.join(root, Linter.configFile),
      'import { akan } from "@akanjs/devkit/lint";\n\nexport default akan.compose(akan.base, akan.typeAware);\n',
    );
  await writeText(
    path.join(root, "tsconfig.json"),
    JSON.stringify({ compilerOptions: { strict: true, jsx: "react-jsx" } }),
  );
  await writeText(
    path.join(root, "apps/demo/lib/user/user.service.ts"),
    'const settle = async () => 1;\n\nexport const load = (id: string) => {\n  settle();\n  if (!id) throw new Error("가나다 missing");\n  return id;\n};\n',
  );
  return root;
};

const linesOf = (diagnostics: Awaited<ReturnType<typeof Linter.run>>) =>
  diagnostics
    .map(({ severity, category, location }) => `${location?.path}:${location?.start?.line} ${severity} ${category}`)
    .sort((left, right) => left.localeCompare(right));

describe("Linter", () => {
  test("reads a bun lint report into diagnostics that name each rule as a suppression does", () => {
    const report = JSON.stringify({
      diagnostics: [
        {
          message: "Unexpected console statement.",
          code: "eslint(no-console)",
          severity: "error",
          help: "Supported methods are: assert, error, info, warn.",
          filename: "apps\\demo\\main.ts",
          labels: [{ span: { offset: 62, length: 11, line: 2, column: 30 } }],
        },
        { message: "Async assertions must be awaited.", code: "bun:test(valid-expect)", severity: "warning" },
      ],
      number_of_files: 1,
    });
    expect(Linter.parseReport(`warn: a note printed first\n${report}`)).toEqual([
      {
        severity: "error",
        message: "Unexpected console statement.",
        help: "Supported methods are: assert, error, info, warn.",
        category: "eslint/no-console",
        location: { path: "apps/demo/main.ts", start: { line: 2, column: 30 }, bytes: { offset: 62, length: 11 } },
      },
      {
        severity: "warning",
        message: "Async assertions must be awaited.",
        category: "bun:test/valid-expect",
        location: {},
      },
    ]);
    expect(Linter.parseReport("error: unknown rule")).toBeNull();
    expect(Linter.parseReport('{"summary":{}}')).toBeNull();
  });

  test("runs the akan rules and the built-in ones, and the rules that need types only when asked", async () => {
    const root = await workspace();
    const untyped = await Linter.run({ root, targets: [path.join(root, "apps/demo")], typeAware: false });
    expect(linesOf(untyped)).toEqual(["apps/demo/lib/user/user.service.ts:5 error akan/no-throw-raw-error"]);
    const typed = await Linter.run({ root, targets: ["apps/demo/lib/user/user.service.ts"], typeAware: true });
    expect(linesOf(typed)).toEqual([
      "apps/demo/lib/user/user.service.ts:4 warning typescript/no-floating-promises",
      "apps/demo/lib/user/user.service.ts:5 error akan/no-throw-raw-error",
    ]);
    expect(await Linter.run({ root, targets: ["apps/absent"], typeAware: false })).toEqual([]);
  }, 60_000);

  //? `bun lint` finds a `lint` script in package.json and runs it in place of the linter.
  test("lints a workspace whose package.json has a lint script", async () => {
    const root = await workspace();
    await writeText(path.join(root, "package.json"), JSON.stringify({ scripts: { lint: "exit 7" } }));
    expect(await Linter.run({ root, targets: ["apps"], typeAware: false })).toHaveLength(1);
  }, 60_000);

  describe("a tsconfig TypeScript 7 refuses", () => {
    const refusedIn = async (rootOptions: string) => {
      const root = await workspace();
      const project = (options: object) =>
        JSON.stringify({ extends: "../../tsconfig.json", compilerOptions: options, include: ["./**/*.ts"] }, null, 2);
      await writeText(path.join(root, "tsconfig.json"), `{\n  "compilerOptions": ${rootOptions}\n}\n`);
      await writeText(path.join(root, "apps/demo/tsconfig.json"), project({ allowJs: true }));
      await writeText(path.join(root, "libs/util/tsconfig.json"), project({ allowJs: true }));
      await writeText(path.join(root, "libs/util/common/one.ts"), "export const one = 1;\n");
      const found = await Linter.run({ root, targets: ["apps", "libs"], typeAware: true });
      const refused = found.filter(({ category }) => category === Linter.tsconfigError);
      return { found, refused: refused.map(({ location, message, help }) => ({ location, message, help })) };
    };
    const said = "Invalid tsconfig, so the rules that read types skipped its files:";

    test("is named once, where the option is written, with what to write there", async () => {
      const { found, refused } = await refusedIn('{ "strict": true, "baseUrl": "." }');
      expect(refused).toEqual([
        {
          location: { path: "tsconfig.json", start: { line: 2, column: 40 } },
          message: `${said} Option 'baseUrl' has been removed. Please remove it from your configuration.`,
          help: `Use '"paths": {"*": ["./*"]}' instead.`,
        },
      ]);
      expect(linesOf(found)).toContain("apps/demo/lib/user/user.service.ts:5 error akan/no-throw-raw-error");
    }, 60_000);

    test("is named for each path without its leading ./", async () => {
      const { refused } = await refusedIn('{ "paths": { "@apps/*": ["apps/*"], "@libs/*": ["libs/*"] } }');
      expect(refused.map(({ location, message }) => [location?.start?.column, message])).toEqual([
        [47, `${said} Non-relative paths are not allowed. Write "./apps/*".`],
        [70, `${said} Non-relative paths are not allowed. Write "./libs/*".`],
      ]);
    }, 60_000);

    test("is said in the linter's words where the cause is another", async () => {
      const { refused } = await refusedIn('{ "nonsense": 1 }');
      expect(refused).toEqual([
        {
          location: { path: "tsconfig.json", start: { line: 2, column: 24 } },
          message: `${said} Unknown compiler option 'nonsense'.`,
          help: undefined,
        },
      ]);
    }, 60_000);
  });

  test("refuses a workspace with no lint config, naming the repair that writes one", async () => {
    const root = await workspace({ config: false });
    const error = await Linter.run({ root, targets: ["apps"], typeAware: false }).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(CliError);
    expect((error as CliError).message).toContain("akan repair lint");
    expect((error as CliError).message).toContain("oxlint.config.ts");
  });

  test("fails in the linter's own words on a config it cannot load", async () => {
    const root = await workspace();
    await writeText(path.join(root, Linter.configFile), 'export default { rules: { "eslint/no-console": "loud" } };\n');
    const error = await Linter.run({ root, targets: ["apps"], typeAware: false }).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(CliError);
    expect((error as CliError).message).toContain("loud");
  }, 60_000);
});
