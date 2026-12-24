import { describe, expect, test } from "bun:test";
import path from "node:path";
import { tempDirs, writeText } from "@akanjs/devkit/test/testHelpers";
import { GitStatus } from "@akanjs/devkit/workspace/gitStatus";
import { VerifyScope } from "./verifyScope";

const makeTempRoot = tempDirs("akan-verify-scope-");

const names = { apps: ["minimal"], libs: ["shared"], pkgs: ["@akanjs/cli", "akanjs"] };

describe("VerifyScope", () => {
  test("resolves the changed targets and nothing else", () => {
    const scope = VerifyScope.resolve(
      [
        { code: " M", file: "apps/minimal/ui/Card.tsx" },
        { code: " M", file: "pkgs/@akanjs/cli/index.ts" },
        { code: " M", file: "pkgs/akanjs-extra/index.ts" },
        { code: " M", file: "README.md" },
      ],
      names,
    );
    expect(scope.targets.map((target) => [target.type, target.name, target.files])).toEqual([
      ["app", "minimal", ["apps/minimal/ui/Card.tsx"]],
      ["pkg", "@akanjs/cli", ["pkgs/@akanjs/cli/index.ts"]],
    ]);
    expect(scope.touchesTsx).toBe(true);
  });

  test("a requested target without changes covers the whole target", () => {
    const scope = VerifyScope.resolve([], names, ["shared"]);
    expect(scope.targets).toEqual([{ type: "lib", name: "shared", dir: "libs/shared", files: [] }]);
    expect(scope.touchesTsx).toBe(false);
  });

  test("adds the apps and libs that use a changed lib, through other libs too, as dependents", () => {
    const workspace = { apps: ["minimal", "akan", "solo"], libs: ["util", "shared", "other"], pkgs: [] };
    const libDeps = new Map([
      ["apps/minimal", ["shared"]],
      ["apps/akan", ["util"]],
      ["apps/solo", ["other"]],
      ["libs/shared", ["util"]],
    ]);
    const scope = VerifyScope.resolve([{ code: " M", file: "libs/util/common/value.ts" }], workspace).withDependents(
      workspace,
      libDeps,
    );
    expect(scope.targets.map((target) => [target.name, target.files, target.dependent ?? false])).toEqual([
      ["util", ["libs/util/common/value.ts"], false],
      ["minimal", [], true],
      ["akan", [], true],
      ["shared", [], true],
    ]);
  });

  test("a root file every app reads selects them all, typechecked only, when nothing else changed", () => {
    const at = (file: string) => ({ code: " M", file });
    const readersOf = (...files: string[]) =>
      VerifyScope.resolve(files.map(at), names)
        .orReadersOf(files.map(at), names)
        .targets.map((target) => [target.name, target.files, target.dependent ?? false]);
    for (const file of ["package.json", "tsconfig.json", "bunfig.toml", "bun.lock"])
      expect(readersOf(file)).toEqual([
        ["minimal", [], true],
        ["shared", [], true],
      ]);
    expect(readersOf("README.md", "infra/tsconfig.json")).toEqual([]);
    expect(readersOf("package.json", "apps/minimal/main.ts")).toEqual([["minimal", ["apps/minimal/main.ts"], false]]);
  });

  test("a staged move between libs selects both, so what lost the file is checked", () => {
    const changes = GitStatus.parse("R  libs/util/common/x.ts\0libs/shared/common/x.ts\0");
    const scope = VerifyScope.resolve(changes, { apps: [], libs: ["shared", "util"], pkgs: [] });
    expect(scope.targets.map((target) => target.name)).toEqual(["shared", "util"]);
  });

  test("a changed app or an unchanged requested lib pulls in no dependent", () => {
    const libDeps = new Map([["apps/minimal", ["shared"]]]);
    const changedApp = VerifyScope.resolve([{ code: " M", file: "apps/minimal/main.ts" }], names);
    expect(changedApp.withDependents(names, libDeps).targets.map((target) => target.name)).toEqual(["minimal"]);
    const requested = VerifyScope.resolve([], names, ["shared"]);
    expect(requested.withDependents(names, libDeps).targets.map((target) => target.name)).toEqual(["shared"]);
  });

  test("reads each app's and lib's lib imports from its sources, type-only ones included, and not from a manifest", async () => {
    const root = await makeTempRoot();
    const files = {
      "apps/demo/akan.app.json": JSON.stringify({ libDeps: ["other"] }),
      "apps/demo/main.ts": 'import type { Port } from "@libs/util/common";\nexport const at: Port = 1;\n',
      "apps/demo/ui/Note.tsx": 'export const Note = () => <p>{`import x from "@libs/other"`}</p>; // "@libs/other"\n',
      "apps/demo/node_modules/dep/index.ts": 'import "@libs/other";\n',
      "libs/shared/index.ts": 'export * from "@libs/util";\nexport * from "@libs/shared/common";\n',
      "libs/util/index.ts": "export type Port = number;\n",
    };
    for (const [file, content] of Object.entries(files)) await writeText(path.join(root, file), content);

    const libDeps = await VerifyScope.libDepsIn(root, { apps: ["demo"], libs: ["shared", "util"], pkgs: [] });

    expect(Object.fromEntries(libDeps)).toEqual({ "apps/demo": ["util"], "libs/shared": ["util"], "libs/util": [] });
  });

  test("an unknown requested target is a usage error", () => {
    expect(() => VerifyScope.resolve([], names, ["nope"])).toThrow("nope is not an app, library or package");
  });
});
