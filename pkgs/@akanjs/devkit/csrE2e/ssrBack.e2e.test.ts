import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { CsrE2eHarness } from "./csrE2eHarness.fixture";

interface GuardedPage {
  __e2eAsked?: number;
  __e2eRelease?: () => void;
  __AKAN_ROUTER__: {
    isInitialized: boolean;
    push: (href: string) => void;
    addNavigationGuard: (guard: () => boolean | Promise<boolean>) => () => void;
  };
}

const idOf = (name: string) => `[data-e2e-probe="${name}"] [data-e2e="item-id"]`;

//? In a browser, since a test DOM calls a window's capturing listeners first and Chrome does not.
describe.skipIf(!CsrE2eHarness.enabled)("the browser's Back on a server-rendered page (minimal, /e2e)", () => {
  let ssr: CsrE2eHarness;

  beforeAll(async () => {
    ssr = await CsrE2eHarness.start({ app: "minimal", port: Number(process.env.AKAN_CSR_E2E_BACK_PORT ?? 8498) });
    //? The dev server builds a route at its first visit, and may lose a move made meanwhile.
    for (const path of ["/e2e/slow", "/e2e/stack/tab-b"]) await ssr.open(path, { csr: false });
    await openOnSecondPage().catch(() => undefined);
  }, 240_000);

  afterAll(async () => {
    // eslint-disable-next-line typescript/no-unnecessary-condition -- unassigned when beforeAll threw before the harness started
    await ssr?.close();
  }, 60_000);

  //? Not `ssr.navigate`: the dev server's own event it sends keeps guards from being asked for a second.
  const push = async (href: string) =>
    await ssr.evaluate((to: string) => (globalThis as unknown as GuardedPage).__AKAN_ROUTER__.push(to), href);
  const openOnSecondPage = async () => {
    await ssr.open("/e2e/stack/tab-a", { csr: false });
    await ssr.waitFor(() => (globalThis as unknown as GuardedPage).__AKAN_ROUTER__.isInitialized, { timeout: 30_000 });
    await push("/e2e/stack/tab-b");
    await ssr.waitForText(idOf("tab-b"), [""], { timeout: 10_000 });
    await Bun.sleep(500);
  };
  const guardWith = async (answer: "refuse" | "allowLater") =>
    await ssr.evaluate((how: string) => {
      const page = globalThis as unknown as GuardedPage;
      page.__e2eAsked = 0;
      page.__e2eRelease = page.__AKAN_ROUTER__.addNavigationGuard(async () => {
        page.__e2eAsked = (page.__e2eAsked ?? 0) + 1;
        await new Promise((resolve) => setTimeout(resolve, how === "refuse" ? 0 : 200));
        return how !== "refuse";
      });
    }, answer);
  const asked = async () => await ssr.evaluate(() => (globalThis as unknown as GuardedPage).__e2eAsked);
  const pressBack = async (waitMs: number) => {
    await ssr.evaluate(() => window.history.back());
    await Bun.sleep(waitMs);
  };
  const expectOn = async (name: "tab-a" | "tab-b") => {
    expect(await ssr.currentPath()).toStartWith(`/en/e2e/stack/${name}`);
    await ssr.waitForText(idOf(name), [""]);
    await ssr.waitForText(idOf(name === "tab-a" ? "tab-b" : "tab-a"), []);
  };

  test("stays where a navigation guard refuses it, and goes once one has allowed it", async () => {
    await openOnSecondPage();
    await guardWith("refuse");
    for (const times of [1, 2]) {
      await pressBack(800);
      await expectOn("tab-b");
      expect(await asked()).toBe(times);
    }

    await ssr.evaluate(() => (globalThis as unknown as GuardedPage).__e2eRelease?.());
    await guardWith("allowLater");
    await pressBack(1_200);
    await expectOn("tab-a");
    expect(await asked()).toBe(1);
    expect(await ssr.reloaded()).toBe(false);
  }, 60_000);

  test("before a pressed page has come gives that page up, and leaves the one on screen where it stands", async () => {
    await openOnSecondPage();
    for (const isGuarded of [false, true]) {
      await push("/e2e/slow");
      await Bun.sleep(100);
      if (isGuarded) await guardWith("refuse");
      await pressBack(1_500);
      await expectOn("tab-b");
    }
    expect(await asked()).toBe(0);

    await ssr.evaluate(() => (globalThis as unknown as GuardedPage).__e2eRelease?.());
    await pressBack(800);
    await expectOn("tab-a");
    expect(await ssr.reloaded()).toBe(false);
  }, 60_000);
});
