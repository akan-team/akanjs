import { describe, expect, test } from "bun:test";
import path from "node:path";
import { browserName } from "../test/browserView.fixture";

//? Firefox alone: the Chrome that `Bun.WebView` starts keeps no page for a way back.
const enabled = process.env.AKAN_BROWSER_E2E === "1" && browserName === "firefox";

describe.skipIf(!enabled)("a page the browser gives back whole", () => {
  test("draws on: what changed as it was left, and what a press sets off", async () => {
    const proc = Bun.spawn([process.execPath, path.join(import.meta.dir, "frozenWork.browser.fixture.ts")], {
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr] = await Promise.all([
      new Response(proc.stdout).text(),
      new Response(proc.stderr).text(),
      proc.exited,
    ]);

    expect(stderr).toBe("");
    expect(JSON.parse(stdout.trim().split("\n").at(-1) || "{}")).toEqual({
      before: "0 1",
      isRestored: true,
      after: "2 2",
    });
  }, 60_000);
});
