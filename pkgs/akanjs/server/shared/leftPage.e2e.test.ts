import { describe, expect, test } from "bun:test";
import path from "node:path";

//? Drives a headless browser (`test/browserView.fixture.ts`): AKAN_BROWSER_E2E=1 turns it on. Only WebKit, which a Mac
//? has (AKAN_BROWSER=webkit), hands anything on without the script: about half of these reloads.
const enabled = process.env.AKAN_BROWSER_E2E === "1";

describe.skipIf(!enabled)("a page reloaded while its modules are still being read, in a browser", () => {
  test("hands nothing on to the page after it, and saves what it has to as it is left", async () => {
    const proc = Bun.spawn([process.execPath, path.join(import.meta.dir, "leftPage.browser.fixture.ts"), "told"], {
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr] = await Promise.all([
      new Response(proc.stdout).text(),
      new Response(proc.stderr).text(),
      proc.exited,
    ]);
    const run = JSON.parse(stdout.trim().split("\n").at(-1) || "{}");

    expect(stderr).toBe("");
    expect(run).toEqual({ strangers: 0, saved: run.turnNum, turnNum: run.turnNum, errors: [] });
    expect(run.turnNum).toBeGreaterThan(0);
  }, 90_000);
});
