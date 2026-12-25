import { describe, expect, mock, spyOn, test } from "bun:test";
import path from "node:path";
import { createTempLib, tempRoots, writeJson, writeText } from "@akanjs/devkit/test/testHelpers";
import { LibSource } from "@akanjs/devkit/workspace/libSource";
import { Logger } from "akanjs/common";
import { ApplicationRunner } from "./application.runner";

const track = tempRoots();
const happyDom = "node_modules/@happy-dom/global-registrator";

//? The preload stops the whole run at a drawn file where happy-dom is missing; this one stands in for it.
const preload = `if (/\\.ui\\.test\\.tsx?$/.test(Bun.main) && !(await Bun.file("../../${happyDom}/index.js").exists())) process.exit(1);`;

const libraryWith = async ({ isInstalled, hasHappyDom }: { isInstalled: boolean; hasHappyDom: boolean }) => {
  const { root, lib } = track(await createTempLib("shared"));
  await writeJson(path.join(lib.cwdPath, "package.json"), { name: "@shared", version: "0.0.1" });
  await writeJson(`${root}/node_modules/akanjs/package.json`, {
    name: "akanjs",
    exports: { "./package.json": "./package.json" },
  });
  await writeText(`${root}/node_modules/akanjs/test/signalTest.preload.ts`, `${preload}\nexport {};\n`);
  if (hasHappyDom) {
    await writeJson(`${root}/${happyDom}/package.json`, { name: "@happy-dom/global-registrator", main: "index.js" });
    await writeText(`${root}/${happyDom}/index.js`, "");
  }
  const passing = 'import { test } from "bun:test";\ntest("passes", () => undefined);\n';
  for (const file of ["common/plain.test.ts", "ui/Drawn.ui.test.tsx", "webkit/useDrawn.ui.test.tsx"])
    await writeText(path.join(lib.cwdPath, file), passing);
  if (isInstalled) await new LibSource(lib).write({ origin: "akanjs", sha: "4.0.1" });
  return lib;
};

const runOf = async (lib: Awaited<ReturnType<typeof libraryWith>>, testPaths: string[] = []) => {
  const spawn = mock(async (_command: string, _args: string[]) => "");
  lib.spawn = spawn as never;
  const said = spyOn(Logger, "rawLog").mockImplementation(() => undefined);
  await new ApplicationRunner().test(lib, testPaths);
  const lines = said.mock.calls.map(([line]) => String(line));
  said.mockRestore();
  const { exitCode, stderr } = Bun.spawnSync([process.execPath, ...(spawn.mock.calls[0]?.[1] ?? [])], {
    cwd: lib.cwdPath,
  });
  return { exitCode, lines, passNum: Number(/(\d+) pass/.exec(Bun.stripANSI(stderr.toString()))?.[1] ?? 0) };
};

describe("akan test on a library with tests that draw", () => {
  test("runs the rest of an installed one where happy-dom is missing, and says what it left out", async () => {
    const { exitCode, passNum, lines } = await runOf(await libraryWith({ isInstalled: true, hasHappyDom: false }));

    expect({ exitCode, passNum }).toEqual({ exitCode: 0, passNum: 1 });
    expect(lines).toEqual([
      "Left out the tests of libs/shared that draw a component (2 *.ui.test.tsx): they came with the library, and happy-dom is not installed here. To run them too: bun add -d @happy-dom/global-registrator",
    ]);
  }, 30_000);

  test("runs every file where happy-dom is installed", async () => {
    const run = await runOf(await libraryWith({ isInstalled: true, hasHappyDom: true }));

    expect(run).toEqual({ exitCode: 0, passNum: 3, lines: [] });
  }, 30_000);

  test("still stops at a test the workspace wrote itself, or one asked for by name", async () => {
    const own = await runOf(await libraryWith({ isInstalled: false, hasHappyDom: false }));
    const named = await runOf(await libraryWith({ isInstalled: true, hasHappyDom: false }), ["./ui/Drawn.ui.test.tsx"]);

    for (const run of [own, named]) expect(run).toMatchObject({ exitCode: 1, lines: [] });
  }, 30_000);
});
