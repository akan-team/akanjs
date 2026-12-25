import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { CsrE2eHarness } from "./csrE2eHarness.fixture";

const turn = (tab: string) => `/e2e/turn/${tab}`;

interface TurnFrame {
  at: number;
  shown: string[];
  isBlank: boolean;
}

describe.skipIf(!CsrE2eHarness.enabled)("CSR tab turns under a kept, guarded layout (minimal, /e2e/turn)", () => {
  let csr: CsrE2eHarness;

  beforeAll(async () => {
    csr = await CsrE2eHarness.start({ app: "minimal" });
  }, 240_000);

  afterAll(async () => {
    // eslint-disable-next-line typescript/no-unnecessary-condition -- unassigned when beforeAll threw before the harness started
    await csr?.close();
  }, 60_000);

  //? Taps on the page's own clock, on the tab bar's links or through the app's router, and reads every frame: which tab
  //? shows, and whether the layout shows its fallback in place of every tab.
  const tapAndWatch = async (
    tabs: string[],
    gapMs: number,
    watchMs: number,
    by: "link" | "router" = "link",
  ): Promise<TurnFrame[]> => {
    await csr.evaluate(
      (names: string[], gap: number, watch: number, isByLink: boolean) => {
        const frames: { at: number; shown: string[]; isBlank: boolean }[] = [];
        (window as unknown as { __turnFrames: typeof frames }).__turnFrames = frames;
        const start = performance.now();
        const sample = () => {
          frames.push({
            at: Math.round(performance.now() - start),
            shown: [...document.querySelectorAll<HTMLElement>("[data-e2e-probe]")]
              .filter((element) => element.checkVisibility())
              .map((element) => element.dataset.e2eProbe ?? ""),
            isBlank: [...document.querySelectorAll<HTMLElement>('[data-e2e="turn-blank"]')].some((element) =>
              element.checkVisibility(),
            ),
          });
          if (performance.now() - start < watch) requestAnimationFrame(sample);
        };
        requestAnimationFrame(sample);
        const tap = (name: string) => {
          if (!isByLink) {
            const { __AKAN_ROUTER__: router } = globalThis as unknown as {
              __AKAN_ROUTER__: { replace: (to: string) => void };
            };
            router.replace(`/e2e/turn/${name}`);
            return;
          }
          const links = [...document.querySelectorAll<HTMLElement>(`[data-e2e="tab-${name}"]`)];
          const shown = links.find((link) => link.checkVisibility());
          if (!shown) throw new Error(`no tab ${name} on screen`);
          shown.click();
        };
        names.forEach((name, idx) => void setTimeout(() => tap(name), idx * gap));
      },
      tabs,
      gapMs,
      watchMs,
      by === "link",
    );
    await Bun.sleep(watchMs + 300);
    return await csr.evaluate(() => (window as unknown as { __turnFrames: TurnFrame[] }).__turnFrames);
  };
  const firstShown = (frames: TurnFrame[], probe: string) =>
    frames.find((frame) => frame.shown.includes(probe))?.at ?? null;

  test("a tab passed over before it drew keeps drawing, so a tap back to it shows it once its first draw ends", async () => {
    await csr.open(turn("a"));
    await csr.waitForText('[data-e2e-probe="turn-a"] [data-e2e="item-id"]', [""], { timeout: 10_000 });
    const frames = await tapAndWatch(["b", "c", "b"], 120, 1_600);
    expect(frames.filter((frame) => frame.isBlank)).toEqual([]);
    expect(frames.at(-1)?.shown).toEqual(["turn-b"]);
    //? The guards wait 300ms and the page 300ms: drawn from the first tap, b shows near 600ms; started over at the
    //? second tap on it (240ms), it shows past 840ms.
    expect(firstShown(frames, "turn-b")).toBeLessThan(780);
    expect(frames.some((frame) => frame.shown.includes("turn-c"))).toBe(false);
  }, 60_000);

  //? The router alone cannot tell such a move from a refusal of the guard still running, which it asks once more.
  test("a tab passed over and come back to by the app's own router draws too", async () => {
    await csr.open(turn("a"));
    await csr.waitForText('[data-e2e-probe="turn-a"] [data-e2e="item-id"]', [""], { timeout: 10_000 });
    const frames = await tapAndWatch(["b", "c", "b"], 120, 1_900, "router");
    expect(frames.filter((frame) => frame.isBlank)).toEqual([]);
    expect(frames.at(-1)?.shown).toEqual(["turn-b"]);
    expect(frames.some((frame) => frame.shown.includes("turn-c"))).toBe(false);
  }, 60_000);

  test("a tab left while its guards are asked again leaves the layout drawn for the tab tapped next", async () => {
    await csr.open(turn("a"));
    await csr.waitForText('[data-e2e-probe="turn-a"] [data-e2e="item-id"]', [""], { timeout: 10_000 });
    await csr.navigate(turn("b"), "replace", { settleMs: 1_200 });
    const frames = await tapAndWatch(["a", "b"], 100, 1_200);
    expect(frames.filter((frame) => frame.isBlank)).toEqual([]);
    expect(frames.at(-1)?.shown).toEqual(["turn-b"]);
  }, 60_000);

  test("a tab tapped while a refresh asks the layout's guards again keeps every tab drawn", async () => {
    await csr.open(turn("a"));
    await csr.waitForText('[data-e2e-probe="turn-a"] [data-e2e="item-id"]', [""], { timeout: 10_000 });
    await csr.navigate(turn("b"), "replace", { settleMs: 1_200 });
    await csr.navigate(turn("a"), "replace", { settleMs: 1_200 });
    await csr.evaluate(() => {
      setTimeout(() =>
        (globalThis as unknown as { __AKAN_ROUTER__: { refresh: () => void } }).__AKAN_ROUTER__.refresh(),
      );
    });
    const frames = await tapAndWatch(["b"], 0, 1_200);
    expect(frames.filter((frame) => frame.isBlank)).toEqual([]);
    expect(frames.at(-1)?.shown).toEqual(["turn-b"]);
  }, 60_000);
});
