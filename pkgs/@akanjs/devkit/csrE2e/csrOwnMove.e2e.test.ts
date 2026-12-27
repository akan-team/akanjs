import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { CsrE2eHarness } from "./csrE2eHarness.fixture";

interface LinkedPage {
  __e2eHeld?: Promise<void>;
  __e2eAnswer?: () => void;
  __e2eAsks?: number;
  __e2eSignedOut?: boolean;
  __e2eLeavesAfter?: number;
  __e2eDrawnFrom?: string | null;
  __AKAN_ROUTER__: {
    enterDeepLink: (href: string) => boolean;
    push: (href: string) => void;
    replace: (href: string) => void;
    back: () => void;
  };
}

const START = "/e2e/stack/tab-a";
const AWAY = "/e2e/stack/tab-b";
const ROOM = "/e2e/linked/room/7";
const LIST = "/e2e/linked/list";
const CURRENT = "#pageContainers > [data-page-type='current']";

describe.skipIf(!CsrE2eHarness.enabled)("a move a CSR page makes by itself (minimal, /e2e/linked)", () => {
  let csr: CsrE2eHarness;
  const started: CsrE2eHarness[] = [];

  beforeAll(async () => {
    csr = await CsrE2eHarness.start({ app: "minimal" });
    started.push(csr);
  }, 240_000);

  afterAll(async () => {
    for (const harness of started) await harness.close();
  }, 60_000);

  const enterLink = async (href: string) =>
    await csr.evaluate((to: string) => (globalThis as unknown as LinkedPage).__AKAN_ROUTER__.enterDeepLink(to), href);
  const holdGuard = async () =>
    await csr.evaluate(() => {
      const host = globalThis as unknown as LinkedPage;
      host.__e2eAsks = 0;
      host.__e2eHeld = new Promise((resolve) => {
        host.__e2eAnswer = resolve;
      });
    });
  const answerGuard = async (isSignedOut = false) =>
    await csr.evaluate((refuses: boolean) => {
      const host = globalThis as unknown as LinkedPage;
      host.__e2eSignedOut = refuses;
      host.__e2eAnswer?.();
      host.__e2eHeld = undefined;
    }, isSignedOut);
  const asks = async () => await csr.evaluate(() => (globalThis as unknown as LinkedPage).__e2eAsks);
  const shownAt = async (path: string) =>
    await csr.waitFor((wanted: string) => location.pathname.endsWith(wanted), { args: [path], timeout: 10_000 });
  const pathNow = async () => (await csr.currentPath()).split("?")[0].replace(/^\/en/, "");
  const query = async () => await csr.evaluate(() => new URLSearchParams(location.search).get("from"));

  //? The room stands behind another tab with a word typed and a place scrolled to; a push brings it back.
  const openRoomByPush = async () => {
    await csr.open(START);
    await csr.navigate(ROOM);
    await csr.type(`${CURRENT} input`, "typed");
    await csr.navigate(AWAY);
    await holdGuard();
    await enterLink(`${ROOM}?from=push`);
    await shownAt(ROOM);
    await csr.waitFor(() => new URLSearchParams(location.search).get("from") === null);
    //? The browser has the cleaned address before the page is drawn for it, and drawing it puts the page's place back.
    await csr.waitFor(() => (globalThis as unknown as LinkedPage).__e2eDrawnFrom === null);
    await csr.evaluate((selector: string) => {
      const page = document.querySelector<HTMLElement>(`${selector} .akan-page-content`);
      page?.scrollTo(0, 300);
    }, CURRENT);
  };
  const place = async () =>
    await csr.evaluate(
      (selector: string) => document.querySelector<HTMLElement>(`${selector} .akan-page-content`)?.scrollTop,
      CURRENT,
    );

  test("cleaning the address while the layout's guard waits keeps the page, what was typed and the place", async () => {
    await openRoomByPush();
    const mountedAs = (await csr.probe("linked-room"))?.mountId;
    await answerGuard();
    await Bun.sleep(600);
    expect([await pathNow(), await query()]).toEqual([ROOM, null]);
    expect((await csr.probe("linked-room"))?.mountId).toBe(mountedAs);
    expect(await csr.values(`${CURRENT} input`)).toEqual(["typed"]);
    expect(await place()).toBe(300);
    expect(await asks()).toBe(1);
  }, 60_000);

  test("a guard that refuses after the address was cleaned still sends the visitor on", async () => {
    await openRoomByPush();
    await answerGuard(true);
    await shownAt(AWAY);
    expect(await csr.text(`${CURRENT} [data-e2e-probe]`)).toHaveLength(1);
  }, 60_000);

  for (const after of [0, 430, 470])
    test(`the page under a deep link that leaves after ${after} ms does not take the place of the page pressed`, async () => {
      await csr.open(START);
      await csr.evaluate((ms: number) => {
        (globalThis as unknown as LinkedPage).__e2eLeavesAfter = ms;
      }, after);
      await enterLink(ROOM);
      await shownAt(ROOM);
      await Bun.sleep(1500);
      expect(await pathNow()).toBe(ROOM);
      expect(await csr.text(`${CURRENT} [data-e2e="item-id"]`)).toEqual(["7"]);
      expect(await csr.probe("linked-list")).toBeNull();

      await csr.evaluate(() => (globalThis as unknown as LinkedPage).__AKAN_ROUTER__.back());
      await shownAt(AWAY);
    }, 60_000);

  test("the page on screen that leaves by itself as a deep link opens does so once the visitor is back on it", async () => {
    await csr.open(START);
    await holdGuard();
    await csr.evaluate(
      (to: string, away: string) => {
        const router = (globalThis as unknown as LinkedPage).__AKAN_ROUTER__;
        router.enterDeepLink(to);
        router.replace(away);
      },
      ROOM,
      AWAY,
    );
    await shownAt(ROOM);
    await answerGuard();
    await csr.waitForText(`${CURRENT} [data-e2e="item-id"]`, ["7"]);
    expect(await pathNow()).toBe(ROOM);

    await csr.back();
    await csr.waitForText(`${CURRENT} [data-e2e="item-id"]`, ["list"]);
    await csr.evaluate(() => (globalThis as unknown as LinkedPage).__AKAN_ROUTER__.back());
    await shownAt(AWAY);
  }, 60_000);

  test("the page under a deep link is drawn as the visitor goes back to it, and the one before it after that", async () => {
    await csr.open(START);
    await enterLink(ROOM);
    await shownAt(ROOM);
    await Bun.sleep(600);
    await csr.back();
    await csr.waitForText(`${CURRENT} [data-e2e="item-id"]`, ["list"]);
    expect(await pathNow()).toBe(LIST);
    await csr.back();
    expect(await pathNow()).toBe(START);
    expect(await csr.reloaded()).toBe(false);
  }, 60_000);

  test("after a reload the page under is still not made before the visitor goes back to it", async () => {
    await csr.open(START);
    await enterLink(ROOM);
    await shownAt(ROOM);
    await Bun.sleep(600);
    await csr.reload();
    await csr.waitForText(`${CURRENT} [data-e2e="item-id"]`, ["7"]);
    expect(await csr.probe("linked-list")).toBeNull();
    await csr.back();
    await csr.waitForText(`${CURRENT} [data-e2e="item-id"]`, ["list"]);
  }, 60_000);
});
