import { describe, expect, spyOn, test } from "bun:test";
import { symlink } from "node:fs/promises";
import path from "node:path";
import { Executor, LibExecutor } from "@akanjs/devkit/executors";
import { LibReleasedTree } from "@akanjs/devkit/library/libReleasedTree";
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

const loadsOnMount = `"use client";
import { useEffect } from "react";

export const Loads = () => {
  useEffect(() => {
    void st.do.initTask();
  }, []);
  return null;
};
`;
const unsettled = "// settles\nexport const settle = async () => 1;\nexport const run = () => {\n  settle();\n};\n";

/** A library of `release` in a git repository, and what `akan verify` says of files in it. */
const linted = async (name: string) => {
  const { root, workspace } = await makeLib(name, release);
  await symlink(path.resolve(import.meta.dir, "../../../../node_modules"), path.join(root, "node_modules"));
  await writeText(
    path.join(root, Linter.configFile),
    'import { akan } from "@akanjs/devkit/lint";\n\nexport default akan.compose(akan.base, akan.typeAware);\n',
  );
  await writeText(path.join(root, FmtConfig.file), FmtConfig.block());
  const file = `libs/${name}/common/settle.ts`;
  await writeText(path.join(root, ".gitignore"), "node_modules\n.akan\n**/akan.*.json\n");
  const git = (...args: string[]) => new Executor("fixture", root).spawn("git", args);
  await git("init", "--quiet");
  const author = ["-c", "user.name=dev", "-c", "user.email=dev@example.com", "-c", "commit.gpgsign=false"];
  await git(...author, "commit", "--quiet", "--allow-empty", "-m", "start");
  const lib = LibExecutor.from(workspace, name);
  const applications = new ApplicationRunner();
  //? A temporary workspace has no akanjs for the library's barrels to resolve.
  spyOn(applications, "typecheckLibrary").mockResolvedValue([]);
  const results = async (files = [file]) => {
    const changes = files.map((changed) => ({ code: "??", file: changed }));
    const scope = VerifyScope.resolve(changes, { apps: [], libs: [name], pkgs: [] });
    return (await new VerifyPipeline(workspace, new WorkspaceRunner(), applications).run(scope)).diagnostics;
  };
  return {
    ...{ root, file, git, lib, results },
    write: async (text: string, to = file) => await writeText(path.join(root, to), text),
    stamp: async () => {
      await lib.scan();
      await new LibSource(lib).write(release);
    },
    warnings: async (files?: string[]) =>
      (await results(files)).map(({ file: named, line, severity, code }) => `${named}:${line} ${severity} ${code}`),
  };
};

describe("VerifyLibraries", () => {
  test("a type error in a library of an older release names its update, and one elsewhere does not", async () => {
    const { root, workspace } = await makeLib("late", release);
    const errors = [errorIn("libs/late/common/settle.ts"), errorIn("apps/shop/common/a.ts"), errorIn(null)];
    const fixesAt = async (version: string) => {
      await writeJson(path.join(root, "node_modules/akanjs/package.json"), { name: "akanjs", version });
      return (await VerifyLibraries.withUpdates(workspace, errors)).map(({ fix }) => fix);
    };
    const named =
      "libs/late is of a release before akanjs 4.0.1. Unless this code is your own: akan update-library late";

    expect((await VerifyLibraries.withUpdates(workspace, errors)).map(({ fix }) => fix)).toEqual([
      undefined,
      undefined,
      undefined,
    ]);
    expect(await fixesAt("4.0.0")).toEqual([undefined, undefined, undefined]);
    expect(await fixesAt("4.0.1")).toEqual([named, undefined, undefined]);
  });

  test("a type error in code this workspace wrote in the library names no update", async () => {
    const { root, workspace } = await makeLib("mixed", release);
    const [shipped, own, untracked] = ["settle", "own", "untracked"].map((name) => `libs/mixed/common/${name}.ts`);
    const git = (...args: string[]) => new Executor("fixture", root).spawn("git", args);
    await git("init", "--quiet");
    await git("add", "libs");
    const lib = LibExecutor.from(workspace, "mixed");
    await new LibReleasedTree(lib).write({ sha: release.sha, tree: (await git("write-tree")).trim() });
    await writeText(path.join(root, shipped), "export const settle = async () => 1;\nexport const mine = 1;\n");
    await writeText(path.join(root, own), "export const own = 1;\n");
    await git("add", "libs");
    await writeText(path.join(root, untracked), "export const untracked = 1;\n");
    await writeJson(path.join(root, "node_modules/akanjs/package.json"), { name: "akanjs", version: "4.0.1" });

    const errors: VerifyDiagnostic[] = [
      errorIn(shipped),
      { ...errorIn(shipped), line: 2 },
      { ...errorIn(shipped), line: null },
      errorIn(own),
      errorIn(untracked),
    ];
    const named = "libs/mixed is of a release before akanjs 4.0.1: akan update-library mixed";
    expect((await VerifyLibraries.withUpdates(workspace, errors)).map(({ fix }) => fix)).toEqual([
      named,
      undefined,
      named,
      undefined,
      undefined,
    ]);
  });

  test("verify passes over the warnings in a library as released, and reports them once it is edited", async () => {
    const { file, stamp, write, warnings } = await linted("quiet");
    await write(unsettled);
    await stamp();

    expect(await warnings()).toEqual([]);
    await write(`${unsettled}export const more = 1;\n`);
    expect(await warnings()).toEqual([
      `${file}:4 warning typescript/no-floating-promises`,
      `${file}:1 warning akan.comment.added`,
    ]);
  }, 60_000);

  test("after an update verify names no comment the release wrote, and no warning in a file nobody edited", async () => {
    const { file, git, lib, stamp, write, warnings } = await linted("merged");
    const [edited, own, env, shown, changed] = [
      ...["common/edited.ts", "common/own.ts", "env/env.server.example.ts"],
      ...["ui/Shown.tsx", "ui/Changed.tsx"],
    ].map((name) => `libs/merged/${name}`);
    await write(unsettled, env);
    await git("add", "libs/merged/env");
    await stamp();
    await write(unsettled);
    await write(unsettled, edited);
    for (const loads of [shown, changed]) await write(loadsOnMount, loads);
    await git("add", "libs");
    await new LibReleasedTree(lib).write({ sha: release.sha, tree: (await git("write-tree")).trim() });
    const mine = `${unsettled}// mine\nexport const more = 1;\n`;
    await write(mine, edited);
    await write("// also mine\nexport const own = 1;\n", own);
    await write(`${loadsOnMount}export const more = 1;\n`, changed);

    const files = [file, edited, own, shown, changed];
    expect((await warnings(files)).filter((warning) => warning.includes("akan.ssr"))).toEqual([
      `${changed}:6 warning akan.ssr.client-mount-load`,
    ]);
    expect(await warnings([file, edited, own])).toEqual([
      `${edited}:4 warning typescript/no-floating-promises`,
      `${edited}:6 warning akan.comment.added`,
      `${own}:1 warning akan.comment.added`,
    ]);
    expect(await warnings([env])).toContain(`${env}:4 warning typescript/no-floating-promises`);
  }, 60_000);

  test("verify names the line that brings an ignored baseline into git", async () => {
    const { root, file, stamp, write, results } = await linted("lost");
    await stamp();
    await write("{}\n", "libs/lost/akan.baseline.json");
    const messages = async () => (await results([file])).map(({ step, code, message }) => [step, code, message]);
    expect(await messages()).toEqual([
      [
        "sync",
        "akan.file.ignored",
        expect.stringMatching(
          /^libs\/lost\/akan\.baseline\.json is ignored by git .* add !akan\.baseline\.json as a line/,
        ),
      ],
    ]);
    await write("node_modules\n.akan\n**/akan.*.json\n!akan.baseline.json\n", ".gitignore");
    expect(await messages()).toEqual([]);
    expect(await Bun.file(path.join(root, file)).exists()).toBe(true);
  }, 60_000);
});
