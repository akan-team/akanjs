import { describe, expect, test } from "bun:test";
import path from "node:path";

//? Drives a headless browser (`test/browserView.fixture.ts`): AKAN_BROWSER_E2E=1 turns it on.
const enabled = process.env.AKAN_BROWSER_E2E === "1";

describe.skipIf(!enabled)("a chat in a browser", () => {
  test("lets the messages far above go at its end, moves none in sight, and has them all again further up", async () => {
    const proc = Bun.spawn([process.execPath, path.join(import.meta.dir, "chat.browser.fixture.ts")], {
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr] = await Promise.all([
      new Response(proc.stdout).text(),
      new Response(proc.stderr).text(),
      proc.exited,
    ]);
    const { places, ...run } = JSON.parse(stdout.trim().split("\n").at(-1) || "{}");

    expect(stderr).toBe("");
    expect(places).toHaveLength(1);
    const still = { came: 30, off: 0 };
    const meanwhile = { down: still, downAnchored: still, atEnd: still, atTop: still };
    const loaded = { home: 60, filled: 9 };
    expect(run).toEqual({ readBack: 130, rows: 30, all: 160, isInOrder: true, meanwhile, ...loaded, errors: [] });
  }, 180_000);
});
