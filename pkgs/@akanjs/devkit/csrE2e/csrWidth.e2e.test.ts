import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { CsrE2eHarness } from "./csrE2eHarness.fixture";

const PHONE = [390, 844] as const;
const WIDE = [1280, 844] as const;
const at = (name: string) => `/e2e/width/${name}`;
const shownInput = (name: string) => `[data-e2e-probe="${name}"] input`;

interface Watched {
  __widthSlides: number;
  __widthShown: string[];
}

describe.skipIf(!CsrE2eHarness.enabled)("a CSR page whose transition follows the width (minimal, /e2e/width)", () => {
  let csr: CsrE2eHarness;
  const started: CsrE2eHarness[] = [];

  beforeAll(async () => {
    csr = await CsrE2eHarness.start({ app: "minimal" });
    started.push(csr);
    //? Chrome takes a size only once a page is open.
    await csr.open(at("home"));
  }, 240_000);

  afterAll(async () => {
    for (const harness of started) await harness.close();
  }, 60_000);

  const openAt = async (name: string, [width, height]: readonly [number, number]) => {
    await csr.resize(width, height);
    await csr.open(at(name));
    //? The slide moves a page container through the browser's own animations; nothing else animates one.
    await csr.evaluate(() => {
      const watched = window as unknown as Watched;
      watched.__widthSlides = 0;
      const animate = Element.prototype.animate;
      Element.prototype.animate = function (this: Element, ...args) {
        if (this.closest('[id^="pageContainer"]') && !this.closest("[data-e2e-probe]")) watched.__widthSlides += 1;
        return animate.apply(this, args);
      };
    });
  };
  const slides = async () =>
    await csr.evaluate(() => {
      const watched = window as unknown as Watched;
      const count = watched.__widthSlides;
      watched.__widthSlides = 0;
      return count > 0;
    });
  const showing = async () =>
    await csr.evaluate(() =>
      [...document.querySelectorAll<HTMLElement>("[data-e2e-probe]")]
        .filter((element) => element.checkVisibility() && !element.closest("[inert]"))
        .map((element) => element.dataset.e2eProbe),
    );
  //? The page on its way is laid out all the same: at no opacity, or not visible under a layout that keeps.
  const isLoadingSeen = async () =>
    await csr.evaluate(() =>
      [...document.querySelectorAll<HTMLElement>('[data-e2e="width-loading"]')].some((element) =>
        element.checkVisibility({ opacityProperty: true, visibilityProperty: true }),
      ),
    );
  const waitShown = async (name: string, timeout = 8_000) =>
    await csr.waitFor(
      (probe: string) =>
        [...document.querySelectorAll<HTMLElement>(`[data-e2e-probe="${probe}"]`)].some(
          (element) => element.checkVisibility() && !element.closest("[inert]"),
        ),
      { args: [name], timeout },
    );
  const pressLink = async (name: string) =>
    await csr.evaluate((link: string) => {
      const shown = [...document.querySelectorAll<HTMLElement>(`[data-e2e="go-${link}"]`)].find(
        (element) => element.checkVisibility() && !element.closest("[inert]"),
      );
      if (!shown) throw new Error(`no link to ${link} on screen`);
      shown.click();
    }, name);

  test("slides on a phone, is switched in place on a wide window, there and back", async () => {
    await openAt("home", PHONE);
    await csr.navigate(at("detail"));
    expect([await showing(), await slides()]).toEqual([["width-detail"], true]);
    await csr.back();
    expect([await showing(), await slides()]).toEqual([["width-home"], true]);

    await openAt("home", WIDE);
    await csr.navigate(at("detail"));
    expect([await showing(), await slides()]).toEqual([["width-detail"], false]);
    await csr.back();
    expect([await showing(), await slides()]).toEqual([["width-home"], false]);
  }, 60_000);

  test("one that slid in leaves in place once the window is wide, keeping what was typed", async () => {
    await openAt("home", PHONE);
    await csr.navigate(at("detail"));
    await csr.type(shownInput("width-detail"), "typed");
    expect(await slides()).toBe(true);
    const mountId = (await csr.probe("width-detail"))?.mountId;
    await csr.resize(...WIDE);
    await Bun.sleep(500);
    expect((await csr.probe("width-detail"))?.mountId).toBe(mountId);
    expect(await csr.values(shownInput("width-detail"))).toEqual(["typed"]);
    await csr.back();
    expect([await showing(), await slides()]).toEqual([["width-home"], false]);
  }, 60_000);

  test("one switched in place under a layout that keeps stays there on a narrow window, and leaves in place", async () => {
    await openAt("home", WIDE);
    await csr.navigate(at("detail"));
    await csr.type(shownInput("width-detail"), "typed");
    const mountId = (await csr.probe("width-detail"))?.mountId;
    await csr.resize(...PHONE);
    await Bun.sleep(500);
    expect((await csr.probe("width-detail"))?.mountId).toBe(mountId);
    expect([await csr.values(shownInput("width-detail")), await showing()]).toEqual([["typed"], ["width-detail"]]);
    await csr.back();
    expect([await showing(), await slides()]).toEqual([["width-home"], false]);
    await csr.navigate(at("detail"));
    expect([await showing(), await slides()]).toEqual([["width-detail"], true]);
  }, 60_000);

  test("the window turned in the middle of a slide ends it where it began to go", async () => {
    await openAt("home", PHONE);
    await csr.evaluate(() => {
      const { __AKAN_ROUTER__: router } = globalThis as unknown as { __AKAN_ROUTER__: { push: (to: string) => void } };
      router.push("/e2e/width/detail");
    });
    await csr.waitFor(() => (window as unknown as Watched).__widthSlides > 0);
    await csr.resize(...WIDE);
    await waitShown("width-detail");
    await Bun.sleep(600);
    const box = await csr.evaluate(() => {
      const rect = document.querySelector('[data-e2e-probe="width-detail"]')?.getBoundingClientRect();
      return { left: rect?.left, width: rect?.width };
    });
    expect([await showing(), box.left]).toEqual([["width-detail"], 0]);
    expect(box.width).toBeGreaterThan(1000);
  }, 60_000);

  test("the page left in place can be pressed, scrolled and typed into all the while the next one is read", async () => {
    await openAt("home", WIDE);
    await csr.click(shownInput("width-home"));
    await pressLink("late");
    await Bun.sleep(2_500);
    expect([await showing(), await isLoadingSeen()]).toEqual([["width-home"], false]);
    expect(await csr.text("[data-pending]")).toEqual(["late"]);
    const ticks = (await csr.probe("width-home"))?.ticks ?? 0;
    await csr.type(shownInput("width-home"), "typed");
    await csr.click('[data-e2e-probe="width-home"] [data-e2e="bump"]');
    await csr.scroll(400);
    await csr.waitFor(() =>
      [...document.querySelectorAll<HTMLElement>('[id^="pageContainer"], [id^="pageContainer"] *')].some(
        (element) => element.scrollTop > 200,
      ),
    );
    expect(await csr.values(shownInput("width-home"))).toEqual(["typed"]);
    expect((await csr.probe("width-home"))?.ticks ?? 0).toBeGreaterThan(ticks);
    await waitShown("width-late");
    expect([await showing(), await csr.text("[data-pending]"), await slides()]).toEqual([["width-late"], [], false]);
  }, 60_000);

  test("a second press takes the place of the first, however long that one would take", async () => {
    await openAt("home", WIDE);
    await pressLink("late");
    await Bun.sleep(2_500);
    expect(await showing()).toEqual(["width-home"]);
    await pressLink("other");
    await waitShown("width-other");
    await Bun.sleep(2_500);
    expect([await showing(), (await csr.currentPath()).split("?")[0]]).toEqual([
      ["width-other"],
      "/en/e2e/width/other",
    ]);
    await csr.back();
    expect(await showing()).toEqual(["width-home"]);
  }, 60_000);

  test("the window turned while the page before it waits: the next one is switched in place as it began", async () => {
    await openAt("home", WIDE);
    await pressLink("late");
    await Bun.sleep(1_000);
    await csr.resize(...PHONE);
    await Bun.sleep(1_500);
    expect(await showing()).toEqual(["width-home"]);
    await waitShown("width-late");
    expect(await slides()).toBe(false);
  }, 60_000);

  test("the icon that goes back is the one of the width, on the server's page and the app's", async () => {
    for (const csrOn of [true, false]) {
      await csr.resize(...PHONE);
      await csr.open(at("sheet"), { csr: csrOn });
      const icons = async () =>
        await csr.evaluate(() => {
          const button = [...document.querySelectorAll<HTMLElement>("button")].find(
            (element) => element.checkVisibility() && element.querySelectorAll("svg").length === 2,
          );
          return [...(button?.querySelectorAll("svg") ?? [])].map((icon) => icon.checkVisibility());
        });
      expect(await icons()).toEqual([true, false]);
      await csr.resize(...WIDE);
      expect(await icons()).toEqual([false, true]);
    }
  }, 90_000);
});
