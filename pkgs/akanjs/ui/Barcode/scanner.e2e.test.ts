import { describe, expect, test } from "bun:test";
import path from "node:path";

//? Drives a headless browser (`test/browserView.fixture.ts`) with a video file as its camera: AKAN_BROWSER_E2E=1 turns it on.
const enabled = process.env.AKAN_BROWSER_E2E === "1";
const ticket = "https://example.com/t/8K2P";

describe.skipIf(!enabled)("a scanner in a browser", () => {
  test("reads the camera and pictures with the app's own files, and leaves no camera on", async () => {
    const proc = Bun.spawn([process.execPath, path.join(import.meta.dir, "scanner.browser.fixture.ts")], {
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
    expect(run.beforeScan).toBeLessThan(1_000_000);
    expect(run.decoder).toBeGreaterThan(1_200_000);

    expect([run.scanned, run.whileHeld, run.again]).toEqual([true, [ticket], true]);
    expect(run.whileHidden).toEqual(["ended"]);
    expect(run.shownAgain).toEqual(["ended", "live"]);
    expect(run.left).toMatchObject({ hasCamera: true, denials: 0, cameras: ["ended", "ended"] });

    expect(run.focused).toBe(true);
    expect(run.answered).toMatchObject({ answers: [ticket, null], cameras: ["ended", "ended", "ended", "ended"] });
    expect(run.dialogs).toBe(0);

    expect(run.inPhoto).toEqual([{ value: "small in a large photo", format: "qr_code" }]);
    expect(run.onNothing).toEqual([
      { value: "black on nothing", format: "qr_code" },
      { value: "white on nothing", format: "qr_code" },
    ]);
    expect([run.noCode, run.noPicture]).toEqual([[], "pictureNotRead"]);

    expect(run.refusals.NotAllowedError).toEqual({
      denials: 1,
      notice: "The camera is off for this page. Allow it in the settings to scan.",
    });
    expect(run.refusals.NotFoundError).toEqual({ denials: 0, notice: "No camera was found." });
    expect(run.refusals.NotReadableError).toEqual({ denials: 0, notice: "The camera could not be started." });

    expect(run.withDetector).toBe(true);
    expect(run.lit).toEqual([{ torch: true }]);
  }, 120_000);
});
