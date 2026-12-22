import { describe, expect, test } from "bun:test";
import { existsSync } from "node:fs";
import { mkdir, readFile, symlink } from "node:fs/promises";
import path from "node:path";
import { tempDirs, writeText } from "../test/testHelpers";
import { FmtConfig } from "./fmtConfig";
import { FmtMigration } from "./fmtMigration";
import { LintCheck } from "./lintCheck";
import { Linter } from "./linter";
import { LintMigration } from "./lintMigration";

const makeTempRoot = tempDirs("akan-devkit-lint-migration-");
const devkitDir = path.resolve(import.meta.dir, "..");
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

describe("LintMigration", () => {
  test("moves a workspace that ran Biome onto bun lint and bun fmt, and does nothing the second time", async () => {
    const root = await workspace35();
    const first = await LintMigration.run(root);

    expect(first.changes.map(({ path: file, action }) => `${action} ${file}`)).toEqual([
      `create ${Linter.configFile}`,
      `create ${FmtConfig.file}`,
      "remove biome.json",
      "modify .husky/pre-commit",
      "modify apps/demo/lib/post/post.service.ts",
      "modify apps/demo/ui/Theme.tsx",
    ]);
    expect(await read(root, Linter.configFile)).toBe(Linter.workspaceConfig);
    expect(await read(root, FmtConfig.file)).toBe(FmtConfig.block());
    expect(existsSync(path.join(root, "biome.json"))).toBe(false);
    expect(await read(root, ".husky/pre-commit")).toBe(FmtMigration.hook);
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
    expect(await read(root, "apps/demo/lib/post/post.service.ts")).toBe(
      service.replace(
        "// biome-ignore format: a table kept in columns",
        "// a table kept in columns\n// prettier-ignore",
      ),
    );
    expect(await read(root, "apps/demo/env/env.server.local.ts")).toContain("biome-ignore");
    expect(first.leftovers).toEqual([
      {
        path: "apps/demo/lib/post/post.service.ts",
        line: 6,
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
      'biome.json set overrides[2] formatter.lineWidth for ["apps/demo/page/**"] (a [fmt] table holds one set of settings). `bun fmt` has no setting for these, so they are not in bunfig.toml.',
    ]);
    //? The fixture's tsconfig.json is on one line: counted, and left for the owner's one formatting commit.
    expect(first).toMatchObject({ unformatted: 1, formatted: 0 });

    const second = await LintMigration.run(root);
    expect(second).toEqual({ changes: [], leftovers: first.leftovers, manual: [], unformatted: 1, formatted: 0 });

    const printed: string[] = [];
    const failure = await LintCheck.run({
      root,
      targets: [path.join(root, "apps/demo")],
      write: false,
      typeAware: true,
      maxDiagnostics: 0,
      color: false,
      print: (text) => printed.push(text),
    }).catch((error: unknown) => error);
    expect([failure, printed.filter((text) => text.includes(" error "))]).toEqual([undefined, []]);
  }, 120_000);

  test("rewrites a biome-ignore comment in any folder the formatter covers, not only apps, libs and pkgs", async () => {
    const root = await workspace35();
    await writeText(
      path.join(root, "infra/deploy/render.test.ts"),
      "// biome-ignore lint/suspicious/noExplicitAny: the fixture is untyped\nexport const fixture: any = null;\n",
    );
    await writeText(
      path.join(root, "scripts/build.ts"),
      "// biome-ignore lint/suspicious/noExplicitAny: a loose bag\nexport const bag: any = null;\n",
    );

    const { changes } = await LintMigration.run(root);

    expect(changes.map(({ path: file }) => file)).toEqual(
      expect.arrayContaining(["infra/deploy/render.test.ts", "scripts/build.ts"]),
    );
    expect(await read(root, "infra/deploy/render.test.ts")).toContain(
      "// eslint-disable-next-line typescript/no-explicit-any -- the fixture is untyped",
    );
  }, 120_000);

  test("lists a linter domain the workspace had off, and a @types/bun below the Bun 1.5 types", async () => {
    const root = await workspace35();
    const biome = JSON.parse(await read(root, "biome.json")) as { linter: Record<string, unknown> };
    biome.linter.domains = { types: "none", project: "recommended" };
    await writeText(path.join(root, "biome.json"), JSON.stringify(biome));
    await writeText(
      path.join(root, "package.json"),
      JSON.stringify({ name: "demo", devDependencies: { "@types/bun": "^1.4.2" } }),
    );

    const { manual } = await LintMigration.run(root);

    expect(manual).toContainEqual(
      expect.stringMatching(
        /^biome\.json set linter\.domains types to "none", so the workspace had the typed rules off\..*removing akan\.typeAware from it keeps them off\.$/,
      ),
    );
    expect(manual).toContainEqual(
      expect.stringMatching(/^package\.json declares @types\/bun below \^1\.5\.0.*`akan update` raises it\.$/),
    );
    expect(await read(root, Linter.configFile)).toBe(Linter.workspaceConfig);
  }, 120_000);

  test("keeps @biomejs/biome while source still uses it, and names the files", async () => {
    const root = await workspace35();
    await writeText(
      path.join(root, "package.json"),
      JSON.stringify({ name: "demo", devDependencies: { "@biomejs/biome": "2.5.15" } }),
    );
    for (let index = 0; index < 11; index++)
      await writeText(
        path.join(root, `scripts/use${String(index).padStart(2, "0")}.ts`),
        `export const where = Bun.resolveSync("@biomejs/biome/package.json", import.meta.dir);\n`,
      );

    const { manual, changes } = await LintMigration.run(root);

    expect(JSON.parse(await read(root, "package.json"))).toEqual({
      name: "demo",
      devDependencies: { "@biomejs/biome": "2.5.15" },
    });
    expect(changes.map(({ path: file }) => file)).not.toContain("package.json");
    const [note] = manual.filter((entry) => entry.startsWith("@biomejs/biome stays in package.json"));
    expect(note).toContain("scripts/use00.ts:1, scripts/use01.ts:1");
    expect(note).toContain("scripts/use09.ts:1 and 1 more still use it");
    expect(note).toContain("or keep the dependency");
  }, 120_000);

  test("writes the config a new workspace is created with", async () => {
    expect(await readFile(path.join(templateDir, `${Linter.configFile}.template`), "utf-8")).toBe(
      Linter.workspaceConfig,
    );
  });
});
