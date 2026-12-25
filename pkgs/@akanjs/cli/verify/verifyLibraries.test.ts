import { describe, expect, spyOn, test } from "bun:test";
import { symlink } from "node:fs/promises";
import path from "node:path";
import { Executor, LibExecutor } from "@akanjs/devkit/executors";
import { FmtConfig } from "@akanjs/devkit/lint/fmtConfig";
import { Linter } from "@akanjs/devkit/lint/linter";
import { createTempLib, tempRoots, writeJson, writeText } from "@akanjs/devkit/test/testHelpers";
import type { VerifyDiagnostic } from "@akanjs/devkit/verify/verifyDiagnostics";
import { LibSource, type LibSourceOrigin } from "@akanjs/devkit/workspace/libSource";
import { ApplicationRunner } from "../application/application.runner";
import { LibraryRunner } from "../library/library.runner";
import { WorkspaceRunner } from "../workspace/workspace.runner";
import { VerifyLibraries } from "./verifyLibraries";
import { VerifyPipeline } from "./verifyPipeline";
import { VerifyScope } from "./verifyScope";

const track = tempRoots();
const release = { origin: "akanjs", sha: "4.0.0", version: "4.0.0" };

const makeLib = async (name: string, source: LibSourceOrigin) => {
  const { root, workspace } = track(await createTempLib(name));
  await new LibraryRunner().createLibrary(name, workspace);
  await writeText(path.join(root, `libs/${name}/common/settle.ts`), "export const settle = async () => 1;\n");
  await new LibSource(LibExecutor.from(workspace, name)).write(source);
  return { root, workspace };
};

const errorIn = (file: string | null): VerifyDiagnostic => ({
  ...{ step: "typecheck", file, line: 1, col: 1, code: "TS2305", severity: "error" },
  message: "Module has no exported member 'Try'.",
});

describe("VerifyLibraries", () => {
  test("a type error in a library of an older release names its update, and one elsewhere does not", async () => {
    const { root, workspace } = await makeLib("late", release);
    const errors = [errorIn("libs/late/common/settle.ts"), errorIn("apps/shop/common/a.ts"), errorIn(null)];
    const fixesAt = async (version: string) => {
      await writeJson(path.join(root, "node_modules/akanjs/package.json"), { name: "akanjs", version });
      return (await VerifyLibraries.withUpdates(workspace, errors)).map(({ fix }) => fix);
    };
    const named = "libs/late is of a release before akanjs 4.0.1: akan update-library late";

    expect((await VerifyLibraries.withUpdates(workspace, errors)).map(({ fix }) => fix)).toEqual([
      undefined,
      undefined,
      undefined,
    ]);
    expect(await fixesAt("4.0.0")).toEqual([undefined, undefined, undefined]);
    expect(await fixesAt("4.0.1")).toEqual([named, undefined, undefined]);
  });

  test("verify passes over the warnings in a library as released, and reports them once it is edited", async () => {
    const { root, workspace } = await makeLib("quiet", release);
    await symlink(path.resolve(import.meta.dir, "../../../../node_modules"), path.join(root, "node_modules"));
    await writeText(
      path.join(root, Linter.configFile),
      'import { akan } from "@akanjs/devkit/lint";\n\nexport default akan.compose(akan.base, akan.typeAware);\n',
    );
    await writeText(path.join(root, FmtConfig.file), FmtConfig.block());
    const file = "libs/quiet/common/settle.ts";
    const text = "// settles\nexport const settle = async () => 1;\nexport const run = () => {\n  settle();\n};\n";
    await writeText(path.join(root, ".gitignore"), "node_modules\n.akan\n**/akan.*.json\n");
    const git = (...args: string[]) => new Executor("fixture", root).spawn("git", args);
    await git("init", "--quiet");
    const author = ["-c", "user.name=dev", "-c", "user.email=dev@example.com", "-c", "commit.gpgsign=false"];
    await git(...author, "commit", "--quiet", "--allow-empty", "-m", "start");
    await writeText(path.join(root, file), text);
    const lib = LibExecutor.from(workspace, "quiet");
    await lib.scan();
    await new LibSource(lib).write(release);
    const scope = VerifyScope.resolve([{ code: "??", file }], { apps: [], libs: ["quiet"], pkgs: [] });
    const applications = new ApplicationRunner();
    //? A temporary workspace has no akanjs for the library's barrels to resolve.
    spyOn(applications, "typecheckLibrary").mockResolvedValue(undefined);
    const warnings = async () => {
      const result = await new VerifyPipeline(workspace, new WorkspaceRunner(), applications).run(scope);
      return result.diagnostics.map(({ code, line, severity }) => `${line} ${severity} ${code}`);
    };

    expect(await warnings()).toEqual([]);
    await writeText(path.join(root, file), `${text}export const more = 1;\n`);
    expect(await warnings()).toEqual(["4 warning typescript/no-floating-promises", "1 warning akan.comment.added"]);
  }, 60_000);
});
