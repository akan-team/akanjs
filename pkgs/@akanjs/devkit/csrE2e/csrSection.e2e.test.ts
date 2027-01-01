import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { CsrE2eHarness } from "./csrE2eHarness.fixture";

const second = encodeURIComponent("두번째");

describe.skipIf(!CsrE2eHarness.enabled)("A link to a section of a CSR page (minimal, /e2e/sections)", () => {
  let csr: CsrE2eHarness;
  let stop = async () => {};

  beforeAll(async () => {
    csr = await CsrE2eHarness.start({ app: "minimal" });
    stop = async () => await csr.close();
  }, 240_000);

  afterAll(async () => await stop(), 60_000);

  //? A pixel either way: WebKit scrolls to whole ones alone.
  const isAt = async (id: string, top: number) =>
    await csr.evaluate(
      (name: string, wanted: number) => {
        const box = document.querySelector("[data-page-type=current] .akan-page-content");
        const section = box?.querySelector(`[id="${name}"]`);
        if (!box || !section) return "not drawn";
        const at = section.getBoundingClientRect().top - box.getBoundingClientRect().top;
        return Math.abs(at - wanted) <= 1 || at;
      },
      id,
      top,
    );
  const scrolled = async () =>
    await csr.evaluate(
      () => document.querySelector("[data-page-type=current] .akan-page-content")?.scrollTop ?? Number.NaN,
    );
  const comesTo = async (step: number) =>
    await csr.waitFor(
      (wanted: string) => document.querySelector(`[data-e2e-probe=sections][data-step="${wanted}"]`) !== null,
      { args: [String(step)], timeout: 10_000 },
    );
  //? From another page: an address that differs in its fragment alone loads no document.
  const openCold = async (section: string) => {
    await csr.open("/e2e/line/home");
    await csr.open(`/e2e/sections#${section}`);
  };
  const settled = async () => await Bun.sleep(150);

  test("opens at the section its address names, and stays there as a part above it comes late", async () => {
    await openCold("first");
    expect(await isAt("first", 40)).toBe(true);
    await comesTo(2);
    await settled();
    expect(await isAt("first", 40)).toBe(true);
  }, 60_000);

  test("opens at a section that itself comes late, whatever script its name is in", async () => {
    await openCold(second);
    await comesTo(2);
    await settled();
    expect(await isAt("두번째", 0)).toBe(true);
  }, 60_000);

  test("leaves a person where they scrolled meanwhile", async () => {
    await openCold(second);
    await csr.scroll(300);
    await csr.waitFor(
      () => (document.querySelector("[data-page-type=current] .akan-page-content")?.scrollTop ?? 0) > 0,
    );
    await comesTo(2);
    await settled();
    expect(await scrolled()).toBeLessThan(1_000);
  }, 60_000);

  test("shows a page opened from another one at its section in every frame", async () => {
    await csr.open("/e2e/line/home");
    await csr.evaluate(() => {
      const host = globalThis as unknown as { __e2eTops: Set<number>; __AKAN_ROUTER__: { push: (to: string) => void } };
      host.__e2eTops = new Set();
      const start = performance.now();
      const look = () => {
        const page = document.querySelector("[data-page-type=current]:has([data-e2e-probe=sections])");
        if (page) host.__e2eTops.add(page.querySelector(".akan-page-content")?.scrollTop ?? Number.NaN);
        if (performance.now() - start < 800) requestAnimationFrame(look);
      };
      requestAnimationFrame(look);
      host.__AKAN_ROUTER__.push("/e2e/sections#first");
    });
    await Bun.sleep(1_000);
    const tops = await csr.evaluate(() => [...(globalThis as unknown as { __e2eTops: Set<number> }).__e2eTops]);
    expect(tops).toEqual([await scrolled()]);
    expect(await isAt("first", 40)).toBe(true);
  }, 60_000);

  test("opens at it and stays there where the app's CSS has everything scroll smoothly", async () => {
    await csr.open("/e2e/line/home");
    await csr.evaluate(() => {
      const style = document.head.appendChild(document.createElement("style"));
      style.textContent = "* { scroll-behavior: smooth; }";
    });
    await csr.navigate("/e2e/sections#first", "push", { settleMs: 1_000 });
    expect(await isAt("first", 40)).toBe(true);
  }, 60_000);

  test("goes to it from another page, back to where it was left, and to it again at a press", async () => {
    await csr.open("/e2e/line/home");
    await csr.navigate("/e2e/sections#first");
    expect(await isAt("first", 40)).toBe(true);
    await comesTo(2);
    await csr.evaluate(() => document.querySelector("[data-page-type=current] .akan-page-content")?.scrollTo(0, 90));
    await settled();
    expect(await scrolled()).toBe(90);
    await csr.navigate("/e2e/line/next");
    await csr.back();
    expect(await scrolled()).toBe(90);
    await csr.click("[data-page-type=current] [data-e2e=to-first]");
    await settled();
    expect(await isAt("first", 40)).toBe(true);
  }, 60_000);

  test("keeps the query of the page at a press on a link to a section", async () => {
    await csr.open("/e2e/sections?tab=2");
    await csr.click("[data-page-type=current] [data-e2e=to-first]");
    await settled();
    expect(await csr.evaluate(() => [new URLSearchParams(location.search).get("tab"), location.hash])).toEqual([
      "2",
      "#first",
    ]);
    expect(await isAt("first", 40)).toBe(true);
  }, 60_000);

  test("follows the way back and forward between sections the browser itself went to", async () => {
    await openCold(second);
    await comesTo(2);
    await csr.evaluate(() => {
      window.location.hash = "first";
    });
    await settled();
    expect(await isAt("first", 40)).toBe(true);
    await csr.evaluate(() => window.history.back());
    await settled();
    expect(await isAt("두번째", 0)).toBe(true);
    await csr.evaluate(() => window.history.forward());
    await settled();
    expect(await isAt("first", 40)).toBe(true);
  }, 60_000);
});
