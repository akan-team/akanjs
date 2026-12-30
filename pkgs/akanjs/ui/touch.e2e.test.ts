import { describe, expect, test } from "bun:test";
import path from "node:path";

//? Drives a headless browser (`test/browserView.fixture.ts`) with emulated touches: AKAN_BROWSER_E2E=1 turns it on.
const enabled = process.env.AKAN_BROWSER_E2E === "1";

describe.skipIf(!enabled)("a finger in a browser", () => {
  test("reorders a list without scrolling the page, drags a sheet shut, and swipes a navigator on", async () => {
    const proc = Bun.spawn([process.execPath, path.join(import.meta.dir, "touch.browser.fixture.ts")], {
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
    expect(run.errors).toEqual([]);
    expect(run.draggedDown.indexOf("one")).toBeGreaterThan(1);
    expect(run.draggedUp.indexOf(run.draggedDown[3])).toBeLessThan(2);
    expect(run.draggedWhileOneCame.indexOf("one")).toBeGreaterThan(1);
    expect(run.draggedWhileOneCame).toHaveLength(5);
    expect(run.draggedWhileItWent).toEqual(["two", "three", "four"]);
    expect(run.scrolled).toBe(0);
    expect([run.sheetOpened, run.sheetDragged]).toEqual([true, false]);
    expect(run.chosen).toEqual([-390, 0, 390]);
    expect(run.swiped).toEqual([-780, -390, 0]);
    expect(run.turned).toEqual([-1400, -700, 0]);
    expect(run.stops).toEqual(["to chat", "me"]);
    expect(run.afterTab).toEqual([-1400, -700, 0]);
  }, 60_000);
});
