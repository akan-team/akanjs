import { describe, expect, test } from "bun:test";
import path from "node:path";

//? Drives a headless browser (`test/browserView.fixture.ts`): AKAN_BROWSER_E2E=1 turns it on.
const enabled = process.env.AKAN_BROWSER_E2E === "1";

describe.skipIf(!enabled)("a box that scrolls, in a browser", () => {
  test("shows no bar of the browser's own", async () => {
    const proc = Bun.spawn([process.execPath, path.join(import.meta.dir, "scrollbar.browser.fixture.ts")], {
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr] = await Promise.all([
      new Response(proc.stdout).text(),
      new Response(proc.stderr).text(),
      proc.exited,
    ]);

    expect(stderr).toBe("");
    expect(JSON.parse(stdout.trim().split("\n").at(-1) || "{}")).toEqual({ hasBars: true, ours: "0 0" });
  }, 60_000);
});
