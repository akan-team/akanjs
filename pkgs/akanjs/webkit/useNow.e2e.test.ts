import { describe, expect, test } from "bun:test";
import path from "node:path";

//? Drives a headless browser (`test/browserView.fixture.ts`): AKAN_BROWSER_E2E=1 turns it on.
const enabled = process.env.AKAN_BROWSER_E2E === "1";

describe.skipIf(!enabled)("a page drawn yesterday, in a browser under the script policy", () => {
  test("marks today once it is live and counts on, where one that reads the clock itself keeps yesterday", async () => {
    const proc = Bun.spawn([process.execPath, path.join(import.meta.dir, "useNow.browser.fixture.tsx")], {
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr] = await Promise.all([
      new Response(proc.stdout).text(),
      new Response(proc.stderr).text(),
      proc.exited,
    ]);
    expect(stderr).toBe("");
    const { served, errors, texts, days } = JSON.parse(stdout.trim().split("\n").at(-1) || "{}");
    const [yesterday] = served;
    expect(served).toEqual([yesterday, yesterday, yesterday]);
    expect(errors).toEqual([]);
    const [counting, today, byTheClock] = days;
    expect(today).not.toBe(yesterday);
    expect(counting).toBe(today);
    expect(byTheClock).toBe(yesterday);
    expect(new Set(texts).size).toBeGreaterThanOrEqual(3);
  }, 60_000);
});
