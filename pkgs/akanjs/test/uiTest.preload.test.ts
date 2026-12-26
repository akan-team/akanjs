import { describe, expect, test } from "bun:test";
import { cpSync, mkdirSync, symlinkSync, writeFileSync } from "node:fs";
import path from "node:path";
import { TestFolders } from "./testFolders";

const here = import.meta.dir;

const run = async (cwd: string, preload: string) => {
  const proc = Bun.spawn([process.execPath, "test", "--isolate", "--preload", preload], {
    cwd,
    env: { ...process.env, AKAN_TEST_SIGNAL: "1", AKAN_TEST_LIVE: "0" },
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([
    new Response(proc.stdout).text(),
    new Response(proc.stderr).text(),
    proc.exited,
  ]);
  return { text: Bun.stripANSI(stdout + stderr), exitCode };
};

describe("uiTest.preload", () => {
  test("puts a page around a *.ui.test file alone, and fails a call nobody waited for by the endpoint's name", async () => {
    const { dir } = TestFolders.make("akan-ui-test");
    const fromHere = (file: string) => JSON.stringify(path.join(here, file));
    writeFileSync(
      path.join(dir, "a.ui.test.ts"),
      `import { expect, test } from "bun:test";
import { mount } from ${fromHere("ui/index.ts")};
import { fetch } from ${fromHere("ui/taskApp.fixture.tsx")};
test("calls and leaves", async () => {
  await mount("drawn");
  fetch.nudgeTask("0123456789abcdef01234567");
});
test("comes after it", async () => {
  await mount("drawn");
  expect(document.body.textContent).toContain("drawn");
});`,
    );
    writeFileSync(
      path.join(dir, "b.test.ts"),
      `import { expect, test } from "bun:test";
test("has no page", () => expect(typeof window).toBe("undefined"));`,
    );
    const { text } = await run(dir, path.join(here, "signalTest.preload.ts"));

    expect(text).toContain("The page called nudgeTask, which this test does not answer.");
    expect(text).toContain("(fail) calls and leaves");
    expect(text).toContain("2 pass");
    expect(text).toContain("1 fail");
  }, 30_000);

  test("without happy-dom, says how to install it and nothing else", async () => {
    const { dir } = TestFolders.make("akan-ui-test-bare");
    mkdirSync(path.join(dir, "node_modules"));
    symlinkSync(path.resolve(here, ".."), path.join(dir, "node_modules/akanjs"), "junction");
    for (const file of ["uiTest.preload.ts", "signalSandbox.ts", "testBaseEnv.ts", "ui/registerPage.ts"])
      cpSync(path.join(here, file), path.join(dir, "copy", file));
    writeFileSync(path.join(dir, "a.ui.test.ts"), 'throw new Error("no test runs");');
    const { text, exitCode } = await run(dir, "./copy/uiTest.preload.ts");

    //? Before each file Bun prints a `::group::` line on GitHub, its name in another CI, and nothing for an agent.
    const said = text.trim().split("\n").slice(1);
    expect(said.filter((line) => line && !line.startsWith("::") && line !== "a.ui.test.ts:")).toEqual([
      "A *.ui.test.tsx draws on happy-dom, which is not installed here. Run: bun add -d @happy-dom/global-registrator",
    ]);
    expect(exitCode).toBe(1);
  }, 30_000);
});
