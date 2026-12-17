import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { CsrE2eHarness } from "./csrE2eHarness.fixture";

const CURRENT = '[id^="pageContainer-"]:not([aria-hidden="true"])';
const ITEM = "/e2e/stack/item?id=1";

describe.skipIf(!CsrE2eHarness.enabled)("a CSR page with nothing under it (minimal)", () => {
  let csr: CsrE2eHarness;

  beforeAll(async () => {
    csr = await CsrE2eHarness.start({ app: "minimal", port: Number(process.env.AKAN_CSR_E2E_EMPTY_PORT ?? 8499) });
  }, 240_000);

  afterAll(async () => {
    // biome-ignore lint/suspicious/noUnnecessaryConditions: unassigned when beforeAll threw before the harness started
    await csr?.close();
  }, 60_000);

  //? A finger's drag as the pointer events the gesture reads; a headless view has no touch screen to put one on.
  const swipe = async (from: [number, number], to: [number, number]) => {
    await csr.evaluate(
      async (scope: string, [fromX, fromY]: number[], [toX, toY]: number[]) => {
        const page = document.querySelector(`${scope} .akan-page-content`);
        if (!page) throw new Error("no page on screen");
        const send = (target: EventTarget, type: string, x: number, y: number, buttons: number) =>
          target.dispatchEvent(
            new PointerEvent(type, {
              ...{ bubbles: true, cancelable: true, pointerId: 7, pointerType: "touch", isPrimary: true },
              ...{ clientX: x, clientY: y, buttons, button: type === "pointermove" ? -1 : 0 },
            }),
          );
        send(page, "pointerdown", fromX, fromY, 1);
        for (let step = 1; step <= 8; step++) {
          await new Promise((resolve) => setTimeout(resolve, 16));
          send(page, "pointermove", fromX + ((toX - fromX) * step) / 8, fromY + ((toY - fromY) * step) / 8, 1);
        }
        send(page, "pointerup", toX, toY, 0);
      },
      CURRENT,
      from,
      to,
    );
  };
  const offsetOf = async () =>
    await csr.evaluate((scope: string) => {
      const page = document.querySelector(`${scope} .akan-page-content`);
      return page ? Math.round(page.getBoundingClientRect().left) : null;
    }, CURRENT);
  const settled = async (pathname: string) => {
    await csr.waitFor((end: string) => window.location.pathname.endsWith(end), { args: [pathname], timeout: 5_000 });
    await Bun.sleep(600);
  };

  test("a swipe back with nothing under it goes to the app's first page", async () => {
    await csr.open(`${ITEM}&akanMobileIndexPath=/e2e/stack/tab-a`);
    await swipe([10, 400], [360, 400]);
    await settled("/e2e/stack/tab-a");
    expect(await offsetOf()).toBe(0);
    expect(await csr.reloaded()).toBe(false);
  }, 60_000);

  test("on the first page itself the swiped page comes back to its place", async () => {
    await csr.open(`${ITEM}&akanMobileIndexPath=/e2e/stack/item`);
    await swipe([10, 400], [360, 400]);
    await Bun.sleep(800);
    expect(await csr.currentPath()).toContain("/e2e/stack/item?id=1");
    expect(await offsetOf()).toBe(0);
  }, 60_000);

  test("with a page under it a swipe still goes back", async () => {
    await csr.open("/e2e/stack/tab-a");
    await csr.navigate(ITEM);
    await swipe([10, 400], [360, 400]);
    await settled("/e2e/stack/tab-a");
    expect(await offsetOf()).toBe(0);
  }, 60_000);

  const click = async () =>
    await csr.evaluate(() => {
      const button = document.querySelector('[data-e2e="kept-button"]');
      for (const [type, buttons] of [
        ["pointerdown", 1],
        ["pointerup", 0],
      ] as const)
        button?.dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true, buttons, pointerId: 9 }));
      button?.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, detail: 1 }));
    });

  test("a button whose window keeps touches to itself takes its first click, and one after a drag of the page", async () => {
    await csr.open("/e2e/stack/keeps-touch");
    await click();
    await csr.waitForText('[data-e2e="kept-button"]', ["1"]);
    await swipe([10, 400], [60, 400]);
    await Bun.sleep(400);
    await click();
    await csr.waitForText('[data-e2e="kept-button"]', ["2"]);
  }, 60_000);

  const under = '[id^="pageContainer-"][aria-hidden="true"] [data-e2e-probe="guarded"] [data-e2e="item-id"]';
  const front = `${CURRENT} [data-e2e-probe="guarded"] [data-e2e="item-id"]`;
  const guardRuns = async () =>
    await csr.evaluate(() => (globalThis as { __e2eGuardRuns?: number }).__e2eGuardRuns ?? 0);
  const reloadOverGuarded = async () => {
    await csr.open("/e2e/stack/guarded");
    await csr.waitForText(front, ["guarded"]);
    await csr.navigate("/e2e/stack/item?id=2&csr=true&akanMobileTarget=e2e");
    await csr.reload();
  };

  test("a reload draws the guarded page under the current one without asking its guard, which runs in front", async () => {
    await reloadOverGuarded();
    await csr.waitForText(under, ["guarded"]);
    expect(await guardRuns()).toBe(0);
    await swipe([10, 400], [360, 400]);
    await settled("/e2e/stack/guarded");
    await csr.waitForText(front, ["guarded"]);
    expect(await guardRuns()).toBe(1);
  }, 60_000);

  test("a guard that refuses once its restored page is in front still moves the visitor on", async () => {
    await reloadOverGuarded();
    await csr.evaluate(() => {
      (globalThis as { __e2eSignedOut?: boolean }).__e2eSignedOut = true;
    });
    await csr.back();
    await settled("/e2e/stack/tab-b");
    expect(await csr.text(front)).toEqual([]);
  }, 60_000);

  test("a root-boundary layout draws the query it declares when only the query moves", async () => {
    await csr.open("/e2e/board/home");
    await csr.waitForText(`${CURRENT} [data-e2e="board"]`, ["none"]);
    await csr.navigate("/e2e/board/home?board=calendar");
    await csr.waitForText(`${CURRENT} [data-e2e="board"]`, ["calendar"]);
    await csr.navigate("/e2e/board/home", "replace");
    await csr.waitForText(`${CURRENT} [data-e2e="board"]`, ["none"]);
  }, 60_000);
});
