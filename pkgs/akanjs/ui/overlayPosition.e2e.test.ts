import { describe, expect, test } from "bun:test";
import path from "node:path";

//? Drives a headless browser (`test/browserView.fixture.ts`): AKAN_BROWSER_E2E=1 turns it on.
const enabled = process.env.AKAN_BROWSER_E2E === "1";

describe.skipIf(!enabled)("an open overlay in a browser", () => {
  test("stays on its trigger while the page moves the trigger and the menu grows", async () => {
    const proc = Bun.spawn([process.execPath, path.join(import.meta.dir, "overlayPosition.browser.fixture.ts")], {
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
    const under = { below: 4, left: 0 };
    expect(run.opened).toMatchObject({ ...under, height: 60 });
    expect(run.grown).toMatchObject({ ...under, height: 120 });
    expect(run.pushedDown).toMatchObject(under);
    expect(run.pushedAside).toMatchObject(under);
    expect(run.shrunkThenMoved).toMatchObject(under);
    expect(run.nearBottom).toMatchObject({ above: 4, left: 0 });
  }, 60_000);
});
