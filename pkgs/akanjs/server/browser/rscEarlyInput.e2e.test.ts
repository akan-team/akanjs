import { describe, expect, test } from "bun:test";
import path from "node:path";
import { browserName } from "../../test/browserView.fixture";

//? Drives a headless browser (`test/browserView.fixture.ts`): AKAN_BROWSER_E2E=1 turns it on.
const enabled = process.env.AKAN_BROWSER_E2E === "1";

describe.skipIf(!enabled)("what a person does before hydration, in a browser under the script policy", () => {
  test("reaches the page once it is live, and once", async () => {
    const proc = Bun.spawn([process.execPath, path.join(import.meta.dir, "rscEarlyInput.browser.fixture.tsx")], {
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
    expect(run.errors).toEqual([]);
    expect(run.before.log).toEqual([]);
    expect(run.presses.log).toEqual(["other", "press"]);
    expect(run.pressedLive.log).toEqual(["other", "press", "press"]);
    expect(run.fields).toMatchObject({ state: "hello true large", text: "hello" });
    expect(run.chosen.log).toEqual(["keep true"]);
    expect(run.submitted).toMatchObject({ log: ["submit sent false small"], text: "sent", documents: 1 });
    expect(run.typedLive).toBe("typed live");
    expect(run.beforeChunk.log).toEqual([]);
    expect(run.afterChunk.log).toEqual(["late"]);
    expect(run.typedLate).toEqual({ value: "typed early", state: "typed early" });
    expect(run.typedOn).toEqual({ value: "typed early and on", state: "typed early and on" });
    expect(run.filledLate).toEqual({ value: "filled in", state: "filled in", told: 1 });
    if (browserName === "chrome")
      expect(run.composed).toEqual([
        { value: "한글", state: "한글" },
        { value: "drawn한글", state: "drawn한글" },
        { value: "한글", state: "한글" },
        { value: "drawn한글", state: "drawn한글" },
      ]);
    expect(run.leftAndTicked.name).toEqual({ value: "typed", state: "typed" });
    expect(run.leftAndTicked.about.value).toMatch(/^(?:drawntyped|typeddrawn)$/);
    expect(run.leftAndTicked.about.state).toBe(run.leftAndTicked.about.value);
    expect(run.leftAndTicked).toMatchObject({ picked: "true green", log: ["name typed"] });
    expect(run.draft).toEqual({ value: "kept new", state: "kept new" });
    expect(run.deed).toMatchObject({ log: ["deed", "aside"], num: "1", documents: 1 });
    //? Firefox keeps what a field held through a reload and on the way back. Chrome gives the page itself on the way back,
    //? unless a connection was open; then it fills in, but not a text, whose `value` attribute React keeps up with.
    const kept = "kept true large";
    const isFirefox = browserName === "firefox";
    const reloaded = isFirefox ? kept : " false small";
    const cameBack = isFirefox || run.cameBack.isWhole ? kept : " true large";
    expect(run.reloaded).toMatchObject({ shown: reloaded, state: reloaded, isNextOff: true });
    expect(run.filled).toMatchObject({ shown: kept, state: kept, isNextOff: false });
    expect(run.cameBack).toMatchObject({ shown: cameBack, state: cameBack });
    expect(run.walks).toHaveLength(20);
    for (const { seed, steps, got, meant } of run.walks)
      expect({ seed, steps, left: got }).toEqual({ seed, steps, left: meant });
  }, 60_000);
});
