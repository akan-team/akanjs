import { describe, expect, test } from "bun:test";
import path from "node:path";

//? Drives a headless browser (`test/browserView.fixture.ts`): AKAN_BROWSER_E2E=1 turns it on. Only WebKit, which a Mac
//? has (AKAN_BROWSER=webkit), hands anything on without the script: about half of these reloads.
const enabled = process.env.AKAN_BROWSER_E2E === "1";

const runOf = async (...args: string[]) => {
  const fixture = path.join(import.meta.dir, "leftPage.browser.fixture.ts");
  const proc = Bun.spawn([process.execPath, fixture, "told", ...args], { stdout: "pipe", stderr: "pipe" });
  const [stdout, stderr] = await Promise.all([
    new Response(proc.stdout).text(),
    new Response(proc.stderr).text(),
    proc.exited,
  ]);
  expect(stderr).toBe("");
  return JSON.parse(stdout.trim().split("\n").at(-1) || "{}");
};

describe.skipIf(!enabled)("a page reloaded while its modules are still being read, in a browser", () => {
  test("hands nothing on to the page after it, and saves what it has to as it is left", async () => {
    const run = await runOf();

    expect(run).toEqual({ strangers: 0, saved: run.turnNum, turnNum: run.turnNum, errors: [] });
    expect(run.turnNum).toBeGreaterThan(0);
  }, 90_000);

  //? WebKit tells a page neither `pagehide` nor `unload` before that page's `load` event.
  test("hands nothing on where it is left before its `load` event, with an image still on its way", async () => {
    const run = await runOf("loading");

    expect(run.turnNum).toBeGreaterThan(0);
    expect(run.strangers).toBe(0);
  }, 90_000);
});
