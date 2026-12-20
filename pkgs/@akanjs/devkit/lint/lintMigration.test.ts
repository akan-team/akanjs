import { describe, expect, test } from "bun:test";
import { mkdir, readFile, symlink } from "node:fs/promises";
import path from "node:path";
import { hasBiome, tempDirs, writeText } from "../test/testHelpers";
import { LintCheck } from "./lintCheck";
import { Linter } from "./linter";
import { LintMigration } from "./lintMigration";

const makeTempRoot = tempDirs("akan-devkit-lint-migration-");
const devkitDir = path.resolve(import.meta.dir, "..");
const repoRoot = path.resolve(devkitDir, "../../..");
const templateDir = path.join(devkitDir, "templates/workspaceRoot");

const hookOf35 = `set -e

FILES=$(git diff --cached --name-only --diff-filter=ACMR | sed 's| |\\\\ |g')
[ -z "$FILES" ] && exit 0

LINT_FILES=$(echo "$FILES" | grep -E '(\\.ts|\\.tsx)$' || true)

if [ -n "$LINT_FILES" ]; then
  echo "$LINT_FILES" | xargs ./node_modules/.bin/biome check --write --no-errors-on-unmatched --diagnostic-level=error
  echo "$LINT_FILES" | xargs git add --
fi
`;

const page = `"use client";
import { useEffect } from "react";

// biome-ignore lint/suspicious/noExplicitAny: the vendor widget is untyped
export const widget: any = null;

export const Theme = () => {
  useEffect(() => {
    // biome-ignore lint/plugin: the theme is read before the client store boots
    const theme = localStorage.getItem("theme");
    document.documentElement.dataset.theme = theme ?? "light";
  }, []);
  // biome-ignore lint/plugin: a brand color once, removed since
  return <p className="text-foreground">theme</p>;
};
`;

const service = `// biome-ignore format: a table kept in columns
export const table = [1,  2];

export class PostService {
  // biome-ignore lint/complexity/noThisInStatic: the subclass is the receiver
  static of() {
    return new this();
  }
}
`;

const workspace35 = async () => {
  const root = await makeTempRoot();
  await mkdir(path.join(root, "node_modules", "@akanjs"), { recursive: true });
  await symlink(path.join(repoRoot, "node_modules/@biomejs"), path.join(root, "node_modules/@biomejs"));
  //? A junction needs no privilege on Windows, and the type is ignored elsewhere.
  await symlink(devkitDir, path.join(root, "node_modules", "@akanjs", "devkit"), "junction");
  await writeText(
    path.join(root, "biome.json"),
    JSON.stringify({
      extends: ["@akanjs/devkit/biome.base.json"],
      vcs: { enabled: false },
      files: { includes: ["**/*.ts", "**/*.tsx", "!!**/node_modules"] },
      linter: { rules: { suspicious: { noConsole: "off" }, style: { useTemplate: { level: "error", fix: "safe" } } } },
      overrides: [
        {
          includes: ["apps/demo/script/**"],
          linter: { rules: { suspicious: { noExplicitAny: "off", noArrayIndexKey: "error" }, a11y: "warn" } },
        },
        { includes: ["apps/demo/legacy/**"], linter: { enabled: false } },
        { includes: ["apps/demo/page/**"], plugins: ["./lint/house.grit"], formatter: { lineWidth: 100 } },
      ],
    }),
  );
  await writeText(
    path.join(root, "tsconfig.json"),
    JSON.stringify({ compilerOptions: { strict: true, jsx: "react-jsx" } }),
  );
  await writeText(path.join(root, ".husky/pre-commit"), hookOf35);
  await writeText(path.join(root, "apps/demo/ui/Theme.tsx"), page);
  await writeText(path.join(root, "apps/demo/lib/post/post.service.ts"), service);
  await writeText(
    path.join(root, "apps/demo/env/env.server.local.ts"),
    "// biome-ignore lint/suspicious/noExplicitAny: a secret\nexport const env: any = {};\n",
  );
  return root;
};

const read = (root: string, file: string) => readFile(path.join(root, file), "utf-8");

describe.skipIf(!hasBiome)("LintMigration", () => {
  test("moves a workspace that linted with Biome onto bun lint, and does nothing the second time", async () => {
    const root = await workspace35();
    const first = await LintMigration.run(root);

    expect(first.changes.map(({ path: file, action }) => `${action} ${file}`)).toEqual([
      `create ${Linter.configFile}`,
      "modify biome.json",
      "modify .husky/pre-commit",
      "modify apps/demo/ui/Theme.tsx",
    ]);
    expect(await read(root, Linter.configFile)).toBe(Linter.workspaceConfig);
    expect(JSON.parse(await read(root, "biome.json"))).toEqual({
      extends: ["@akanjs/devkit/biome.base.json"],
      vcs: { enabled: false },
      files: { includes: ["**/*.ts", "**/*.tsx", "!!**/node_modules"] },
      overrides: [{ includes: ["apps/demo/page/**"], formatter: { lineWidth: 100 } }],
    });
    expect(await read(root, ".husky/pre-commit")).toBe(
      hookOf35.replace(
        '  echo "$LINT_FILES" | xargs git add --\n',
        '  echo "$LINT_FILES" | xargs git add --\n  echo "$LINT_FILES" | xargs bun lint --no-script --no-type-aware --no-error-on-unmatched-pattern --quiet\n',
      ),
    );
    expect(await read(root, "apps/demo/ui/Theme.tsx")).toBe(
      page
        .replace(
          "// biome-ignore lint/suspicious/noExplicitAny: the vendor widget is untyped",
          "// eslint-disable-next-line typescript/no-explicit-any -- the vendor widget is untyped",
        )
        .replace(
          "// biome-ignore lint/plugin: the theme is read before the client store boots",
          "// eslint-disable-next-line akan/no-web-storage -- the theme is read before the client store boots",
        ),
    );
    expect(await read(root, "apps/demo/lib/post/post.service.ts")).toBe(service);
    expect(await read(root, "apps/demo/env/env.server.local.ts")).toContain("biome-ignore");
    expect(first.leftovers).toEqual([
      {
        path: "apps/demo/lib/post/post.service.ts",
        line: 5,
        biomeRule: "lint/complexity/noThisInStatic",
        why: "no-finding",
      },
      { path: "apps/demo/ui/Theme.tsx", line: 13, biomeRule: "lint/plugin", why: "no-finding" },
    ]);
    const unmapped = "not a rule the akan preset turns on: `bun lint --no-script --rules` lists the names";
    expect(first.manual).toEqual([
      `biome.json set suspicious/noConsole to "off" (eslint/no-console); style/useTemplate to "error" (eslint/prefer-template). Set the ones still wanted in oxlint.config.ts: akan.compose(akan.base, akan.typeAware, { rules: { "<rule>": "<level>" } }).`,
      `biome.json set suspicious/noExplicitAny to "off" (typescript/no-explicit-any); suspicious/noArrayIndexKey to "error" (${unmapped}); every a11y rule to "warn" (${unmapped}) for ["apps/demo/script/**"]. Set the ones still wanted in oxlint.config.ts: akan.compose(akan.base, akan.typeAware, { overrides: [{ files: ["apps/demo/script/**"], rules: { "<rule>": "<level>" } }] }).`,
      expect.stringMatching(
        /^biome\.json set the linter off \(not a rule: list the files in the layer's ignorePatterns\) for \["apps\/demo\/legacy\/\*\*"\]\. /,
      ),
    ]);

    const second = await LintMigration.run(root);
    expect(second).toEqual({ changes: [], leftovers: first.leftovers, manual: [] });

    const printed: string[] = [];
    const failure = await LintCheck.run({
      root,
      targets: [path.join(root, "apps/demo")],
      configPath: path.join(root, "biome.json"),
      write: false,
      typeAware: true,
      maxDiagnostics: 0,
      color: false,
      print: (text) => printed.push(text),
    }).catch((error: unknown) => error);
    expect([failure, printed.filter((text) => text.includes(" error "))]).toEqual([undefined, []]);
  }, 120_000);

  test("leaves a hook and a Biome config it cannot read to the person, saying what to change", async () => {
    const root = await workspace35();
    await writeText(path.join(root, ".husky/pre-commit"), "npx lint-staged && biome check .\n");
    await writeText(path.join(root, "biome.json"), '{\n  // house rules\n  "linter": { "enabled": true }\n}\n');
    await writeText(path.join(root, Linter.configFile), "export default {};\n");

    const { changes, manual } = await LintMigration.run(root);

    expect(changes.map(({ path: file }) => file)).toEqual([]);
    expect(await read(root, Linter.configFile)).toBe("export default {};\n");
    expect(manual).toEqual([
      expect.stringContaining("biome.json is not plain JSON"),
      expect.stringContaining(".husky/pre-commit runs Biome"),
    ]);
  }, 60_000);

  test("writes the config a new workspace is created with", async () => {
    expect(await readFile(path.join(templateDir, `${Linter.configFile}.template`), "utf-8")).toBe(
      Linter.workspaceConfig,
    );
    expect(await readFile(path.join(templateDir, ".husky/pre-commit.template"), "utf-8")).toContain(
      'echo "$LINT_FILES" | xargs bun lint --no-script --no-type-aware --no-error-on-unmatched-pattern --quiet\n',
    );
  });
});
