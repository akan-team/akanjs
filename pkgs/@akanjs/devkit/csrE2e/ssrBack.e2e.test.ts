import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { CsrE2eHarness } from "./csrE2eHarness.fixture";

interface PageAsk {
  page: string;
  isPatch: boolean;
}

interface GuardedPage {
  __e2eAsks?: PageAsk[];
  __AKAN_STALE_READS__?: Set<() => void>;
  __e2eAsked?: number;
  __e2eRelease?: () => void;
  __AKAN_SHELL_STATE__?: { state: { path: string } };
  __AKAN_ROUTER__: {
    isInitialized: boolean;
    back: () => void;
    push: (href: string, options?: { shallow?: boolean }) => void;
    addNavigationGuard: (guard: (navigation: { kind: string }) => boolean | Promise<boolean>) => () => void;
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
  const push = async (href: string, { shallow = false } = {}) =>
    await ssr.evaluate(
      (to: string, isShallow: boolean) =>
        (globalThis as unknown as GuardedPage).__AKAN_ROUTER__.push(to, { shallow: isShallow }),
      href,
      shallow,
    );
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

  //? A browser runs microtasks between two listeners of one pop, which the history of the unit tests does not.
  test("a page pressed as an allowed one is made again opens over the page gone back to", async () => {
    await openOnSecondPage();
    await ssr.evaluate(() => {
      const { __AKAN_ROUTER__: router } = globalThis as unknown as GuardedPage;
      router.addNavigationGuard(({ kind }) => {
        if (kind !== "pop") return true;
        return new Promise((resolve) => setTimeout(resolve, 100, true));
      });
      const go = window.history.go.bind(window.history);
      window.history.go = (steps?: number) => {
        go(steps);
        if (steps !== -1) return;
        queueMicrotask(() => {
          router.push("/e2e/stack/item/1");
        });
      };
      window.history.back();
    });
    await ssr.waitForText(idOf("item"), ["1"], { timeout: 10_000 });
    expect(await ssr.currentPath()).toStartWith("/en/e2e/stack/item/1");
    await Bun.sleep(500);
    expect(await ssr.text(idOf("item"))).toEqual(["1"]);
    expect(await ssr.reloaded()).toBe(false);
  }, 60_000);

  const pathInStore = async () =>
    await ssr.evaluate(() => (globalThis as unknown as GuardedPage).__AKAN_SHELL_STATE__?.state.path);

  test("leaves the store on the page on screen once a pressed page is given up", async () => {
    await openOnSecondPage();
    await push("/e2e/slow");
    await Bun.sleep(100);
    expect(await pathInStore()).toBe("/e2e/slow");
    await pressBack(1_500);
    await expectOn("tab-b");
    expect(await pathInStore()).toBe("/e2e/stack/tab-b");
  }, 60_000);

  test("then a page asked for in the same press opens over the page gone back to", async () => {
    await openOnSecondPage();
    await ssr.evaluate(() => {
      const { __AKAN_ROUTER__: router } = globalThis as unknown as GuardedPage;
      router.back();
      router.push("/e2e/stack/item/1");
    });
    await ssr.waitForText(idOf("item"), ["1"], { timeout: 10_000 });
    expect(await ssr.currentPath()).toStartWith("/en/e2e/stack/item/1");
    await pressBack(1_200);
    await expectOn("tab-a");
    expect(await ssr.reloaded()).toBe(false);
  }, 60_000);

  test("a page asked for after two backs in one press stays open", async () => {
    await openOnSecondPage();
    await push("/e2e/stack/item/2");
    await ssr.waitForText(idOf("item"), ["2"], { timeout: 10_000 });
    await Bun.sleep(500);
    await ssr.evaluate(() => {
      const { __AKAN_ROUTER__: router } = globalThis as unknown as GuardedPage;
      router.back();
      router.back();
      router.push("/e2e/stack/item/1");
    });
    await ssr.waitForText(idOf("item"), ["1"], { timeout: 10_000 });
    await Bun.sleep(500);
    expect(await ssr.currentPath()).toStartWith("/en/e2e/stack/item/1");
    expect(await ssr.text(idOf("item"))).toEqual(["1"]);
    expect(await ssr.reloaded()).toBe(false);
  }, 60_000);

  const onSlowLine = async (ms: number) =>
    await ssr.evaluate((waitMs: number) => {
      const page = globalThis as unknown as GuardedPage;
      const asks: PageAsk[] = [];
      const send = globalThis.fetch.bind(globalThis);
      page.__e2eAsks = asks;
      globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = new URL(String(input), location.origin);
        if (url.pathname !== "/__rsc") return await send(input, init);
        await new Promise((resolve) => setTimeout(resolve, waitMs));
        const response = await send(input, init);
        const { pathname, search } = new URL(url.searchParams.get("url") ?? "/", location.origin);
        asks.push({ page: pathname + search, isPatch: response.headers.get("X-Akan-Rsc-Partial") === "patch" });
        return response;
      }) as typeof fetch;
    }, ms);
  const asks = async () => await ssr.evaluate(() => (globalThis as unknown as GuardedPage).__e2eAsks ?? []);
  const asksFor = async (name: string) => (await asks()).filter(({ page }) => page.includes(name));
  const drawnAfterBack = async () =>
    await ssr.evaluate(async (selector: string) => {
      const from = performance.now();
      window.history.back();
      while (!document.querySelector(selector) && performance.now() - from < 5_000)
        await new Promise((resolve) => requestAnimationFrame(resolve));
      return Math.round(performance.now() - from);
    }, idOf("tab-b"));

  test("draws the page under a window of another frame at once, and keeps what is typed as its fresh answer lands", async () => {
    await openOnSecondPage();
    await push("/lab/tokens");
    await ssr.waitForText(idOf("tab-b"), [], { timeout: 30_000 });
    await openOnSecondPage();
    await ssr.evaluate(() => {
      document.documentElement.style.minHeight = "3000px";
      window.scrollTo(0, 400);
    });
    await push("/e2e/stack/tab-b?pane=files", { shallow: true });
    await onSlowLine(700);
    await push("/lab/tokens");
    await ssr.waitForText(idOf("tab-b"), [], { timeout: 10_000 });

    const recentMs = await drawnAfterBack();
    await Bun.sleep(1_200);
    globalThis.console.info(`[page below] recent: ${recentMs} ms, asks ${JSON.stringify(await asks())}`);
    expect(await ssr.currentPath()).toBe("/en/e2e/stack/tab-b?pane=files");
    expect(await asksFor("tab-b")).toEqual([]);
    expect(recentMs).toBeLessThan(400);
    expect(await ssr.evaluate(() => window.scrollY)).toBe(400);

    await push("/lab/tokens");
    await ssr.waitForText(idOf("tab-b"), [], { timeout: 10_000 });
    await ssr.evaluate(() => {
      for (const mark of (globalThis as unknown as GuardedPage).__AKAN_STALE_READS__ ?? []) mark();
    });
    const writtenMs = await drawnAfterBack();
    const { mountId } = (await ssr.probe("tab-b")) ?? {};
    await ssr.type(`[data-e2e-probe="tab-b"] [data-e2e="input"]`, "half a sentence");
    await ssr.waitFor(
      () => ((globalThis as unknown as GuardedPage).__e2eAsks ?? []).some(({ page }) => page.includes("tab-b")),
      { timeout: 10_000 },
    );
    await Bun.sleep(1_000);
    globalThis.console.info(`[page below] written: ${writtenMs} ms, asks ${JSON.stringify(await asks())}`);
    expect(writtenMs).toBeLessThan(400);
    expect(await asksFor("tab-b")).toHaveLength(1);
    expect((await ssr.probe("tab-b"))?.mountId).toBe(mountId ?? "");
    expect(await ssr.values(`[data-e2e-probe="tab-b"] [data-e2e="input"]`)).toEqual(["half a sentence"]);
    expect(await ssr.reloaded()).toBe(false);
  }, 90_000);
});
