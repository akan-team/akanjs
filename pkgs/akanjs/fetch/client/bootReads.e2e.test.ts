import { describe, expect, test } from "bun:test";
import path from "node:path";

//? Drives a headless browser (`test/browserView.fixture.ts`): AKAN_BROWSER_E2E=1 turns it on.
const enabled = process.env.AKAN_BROWSER_E2E === "1";

describe.skipIf(!enabled)("the reads sent ahead of a bundle a phone takes long to run", () => {
  test("answer the app once it asks, and are not sent again", async () => {
    const proc = Bun.spawn([process.execPath, path.join(import.meta.dir, "bootReads.browser.fixture.ts")], {
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr] = await Promise.all([
      new Response(proc.stdout).text(),
      new Response(proc.stderr).text(),
      proc.exited,
    ]);
    expect(stderr).toBe("");
    const run = JSON.parse(stdout || "{}");
    expect(run.answers).toEqual(["/api/self", "/api/rooms", "/api/files"]);
    expect(run.served.toSorted()).toEqual(["/api/files", "/api/rooms", "/api/self"]);
    expect(run.aborted).toEqual([]);
  }, 60_000);
});
