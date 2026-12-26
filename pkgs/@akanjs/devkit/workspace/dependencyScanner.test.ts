import { describe, expect, test } from "bun:test";
import path from "node:path";
import { tempDirs, writeText } from "../test/testHelpers";
import { TypeScriptDependencyScanner } from "./dependencyScanner";
import type { PackageJson } from "./types";

const makeTempRoot = tempDirs("akan-devkit-depscan-");

const write = async (root: string, relPath: string, content: string) => {
  const filePath = path.join(root, relPath);
  await writeText(filePath, content);
  return filePath;
};

const scannerFor = async (root: string, dependencies: Record<string, string> = {}) =>
  new TypeScriptDependencyScanner(path.join(root, "pkgs/@akanjs/devkit"), {
    workspaceRoot: root,
    tsconfig: { compilerOptions: { target: "esnext" } },
    rootPackageJson: { dependencies } as unknown as PackageJson,
  });

describe("TypeScriptDependencyScanner — getPackageBuildDependencies", () => {
  test("collects imports from ordinary source files", async () => {
    const root = await makeTempRoot();
    await write(root, "pkgs/@akanjs/devkit/linter.ts", `import chalk from "chalk";\nexport const x = chalk;\n`);
    const scanner = await scannerFor(root, { chalk: "^5.0.0" });

    const { npmDeps, missingDeps } = await scanner.getPackageBuildDependencies("@akanjs/devkit");

    expect(npmDeps).toEqual(["chalk"]);
    expect(missingDeps).toEqual([]);
  });

  test("reports an import that root package.json does not version", async () => {
    const root = await makeTempRoot();
    await write(root, "pkgs/@akanjs/devkit/linter.ts", `import clsx from "clsx";\nexport const x = clsx;\n`);
    const scanner = await scannerFor(root);

    expect((await scanner.getPackageBuildDependencies("@akanjs/devkit")).missingDeps).toEqual(["clsx"]);
  });

  test("skips __fixtures__, whose imports are lint violations rather than dependencies", async () => {
    const root = await makeTempRoot();
    await write(
      root,
      "pkgs/@akanjs/devkit/lint/__fixtures__/no-import-external-library/bad.tsx",
      `import clsx from "clsx";\nimport { cnst } from "@libs/shared/client";\nexport const x = [clsx, cnst];\n`,
    );
    const scanner = await scannerFor(root);

    const { npmDeps, npmDevDeps, missingDeps } = await scanner.getPackageBuildDependencies("@akanjs/devkit");

    expect(missingDeps).toEqual([]);
    expect(npmDeps).toEqual([]);
    expect(npmDevDeps).toEqual([]);
  });

  test("skips a nested __fixtures__ directory at any depth", async () => {
    const root = await makeTempRoot();
    await write(root, "pkgs/@akanjs/devkit/__fixtures__/bad.ts", `import a from "pkg-a";\nexport const x = a;\n`);
    await write(root, "pkgs/@akanjs/devkit/a/b/__fixtures__/c/bad.ts", `import b from "pkg-b";\nexport const x = b;\n`);
    const scanner = await scannerFor(root);

    expect((await scanner.getPackageBuildDependencies("@akanjs/devkit")).missingDeps).toEqual([]);
  });

  test("keeps a directory whose name merely contains the fixtures marker", async () => {
    const root = await makeTempRoot();
    await write(
      root,
      "pkgs/@akanjs/devkit/__fixtures__helper/keep.ts",
      `import a from "pkg-a";\nexport const x = a;\n`,
    );
    const scanner = await scannerFor(root);

    expect((await scanner.getPackageBuildDependencies("@akanjs/devkit")).missingDeps).toEqual(["pkg-a"]);
  });

  test("skips test files but still reports their non-test siblings", async () => {
    const root = await makeTempRoot();
    await write(root, "pkgs/@akanjs/devkit/linter.test.ts", `import a from "pkg-a";\nexport const x = a;\n`);
    await write(root, "pkgs/@akanjs/devkit/linter.ts", `import b from "pkg-b";\nexport const x = b;\n`);
    const scanner = await scannerFor(root);

    expect((await scanner.getPackageBuildDependencies("@akanjs/devkit")).missingDeps).toEqual(["pkg-b"]);
  });

  test("skips a *.fixture.* file, which only a test loads", async () => {
    const root = await makeTempRoot();
    await write(root, "pkgs/@akanjs/devkit/transforms/render.fixture.tsx", `await import("pkg-a/server.node");\n`);
    await write(root, "pkgs/@akanjs/devkit/quality/table.fixture.ts", `import b from "pkg-b";\nexport const x = b;\n`);
    await write(root, "pkgs/@akanjs/devkit/transforms/render.ts", `import c from "pkg-c";\nexport const x = c;\n`);
    const scanner = await scannerFor(root);

    expect((await scanner.getPackageBuildDependencies("@akanjs/devkit")).missingDeps).toEqual(["pkg-c"]);
  });
});

describe("TypeScriptDependencyScanner — getMonorepoDependencies", () => {
  const depsOf = async (files: Record<string, string>) => {
    const root = await makeTempRoot();
    for (const [file, source] of Object.entries(files)) await write(root, `apps/demo/${file}`, source);
    const scanner = new TypeScriptDependencyScanner(path.join(root, "apps/demo"), {
      workspaceRoot: root,
      tsconfig: { compilerOptions: { target: "esnext" } },
      rootPackageJson: {
        dependencies: { dayjs: "^1.0.0", lodash: "^4.0.0", react: "^19.0.0", zod: "^4.0.0" },
      } as unknown as PackageJson,
    });
    return await scanner.getMonorepoDependencies("demo", { pkgs: [], libs: ["util", "shared"] });
  };

  test("a file with a syntax error keeps the packages and libs it imports", async () => {
    const broken = await depsOf({
      "common/far.ts": `import { compact } from "lodash";\nimport type { ZodType } from "zod";\nexport const far = (_: ZodType) => compact([1]);\nexport const x = ;\n`,
      "page/_index.tsx": `import { Card } from "@libs/util/ui";\nexport { b } from "@libs/shared/common";\nexport default () => <Card>{import("dayjs")}</Car>;\n`,
    });
    expect({ ...broken, npmDeps: broken.npmDeps.sort(), libDeps: broken.libDeps.sort() }).toEqual({
      pkgDeps: [],
      libDeps: ["shared", "util"],
      npmDeps: ["dayjs", "lodash", "react"],
      npmDevDeps: ["zod"],
    });
  });

  test("a default beside a list of types is a value there too", async () => {
    const { npmDeps, npmDevDeps } = await depsOf({
      "common/day.ts": `import dayjs, { type Dayjs } from "dayjs";\nexport const day = (): Dayjs => dayjs();\nexport const x = ;\n`,
    });
    expect({ npmDeps, npmDevDeps }).toEqual({ npmDeps: ["dayjs"], npmDevDeps: [] });
  });

  test("a route or module folder named like a build output is read; the one at the app's root is not", async () => {
    const names = ["public", "ios", "android", "build", "dist"];
    const source = `import { formatBytes } from "@libs/util/common";\nimport dayjs from "dayjs";\nexport const a = [formatBytes, dayjs];\n`;
    for (const name of names) {
      const nested = await depsOf({ [`page/${name}/_index.tsx`]: source });
      expect([name, nested.libDeps, nested.npmDeps]).toEqual([name, ["util"], ["dayjs"]]);
      const atRoot = await depsOf({ [`${name}/_index.tsx`]: source });
      expect([name, atRoot.libDeps, atRoot.npmDeps]).toEqual([name, [], []]);
    }
    expect((await depsOf({ "native/scan/node_modules/x/index.ts": source })).npmDeps).toEqual([]);
  });

  test("a package named only in a type re-export or an import type is a dev dependency", async () => {
    const { npmDeps, npmDevDeps } = await depsOf({
      "common/types.ts": `export type { ZodType } from "zod";\nexport { type LodashStatic } from "lodash";\nexport type Day = import("dayjs").Dayjs;\n`,
    });
    expect(npmDeps).toEqual([]);
    expect(npmDevDeps.sort()).toEqual(["dayjs", "lodash", "zod"]);
  });
});
