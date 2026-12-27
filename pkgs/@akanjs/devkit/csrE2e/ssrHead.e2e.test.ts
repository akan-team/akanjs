import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { CsrE2eHarness } from "./csrE2eHarness.fixture";

interface HeadPage {
  __e2eRan?: string[];
  __e2eAnswers?: { page: string; partial: string | null }[];
  __AKAN_ROUTER__: { isInitialized: boolean; push: (href: string) => void };
}

const shown = '[data-e2e="shown"]';

//? In a browser, since a test DOM runs no script and knows no `:root` style.
describe.skipIf(!CsrE2eHarness.enabled)("the scripts and styles of a head as pages move (minimal, /e2e/head)", () => {
  let ssr: CsrE2eHarness;
  let end = async () => await Promise.resolve();

  beforeAll(async () => {
    ssr = await CsrE2eHarness.start({ app: "minimal", port: Number(process.env.AKAN_CSR_E2E_HEAD_PORT ?? 8499) });
    end = async () => await ssr.close();
    //? The dev server builds a route at its first visit, and may lose a move made meanwhile.
    for (const name of ["list", "about", "item/one", "sale/today"]) await open(name).catch(() => undefined);
  }, 240_000);

  afterAll(async () => {
    await end();
  }, 60_000);

  const open = async (name: string) => {
    await ssr.open(`/e2e/head/${name}`, { csr: false });
    await ssr.waitFor(() => (globalThis as unknown as HeadPage).__AKAN_ROUTER__.isInitialized, { timeout: 30_000 });
    await ssr.evaluate(() => {
      const page = globalThis as unknown as HeadPage;
      const answers: NonNullable<HeadPage["__e2eAnswers"]> = [];
      const send = globalThis.fetch.bind(globalThis);
      page.__e2eAnswers = answers;
      globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
        const response = await send(input, init);
        const url = new URL(String(input), location.origin);
        if (url.pathname === "/__rsc")
          answers.push({
            page: new URL(url.searchParams.get("url") ?? "/", location.origin).pathname.replace("/en/e2e/head/", ""),
            partial: response.headers.get("X-Akan-Rsc-Partial"),
          });
        return response;
      }) as typeof fetch;
    });
  };
  const push = async (name: string) => {
    await ssr.evaluate(
      (href: string) => (globalThis as unknown as HeadPage).__AKAN_ROUTER__.push(href),
      `/e2e/head/${name}`,
    );
    await ssr.waitForText(shown, [name.replace("item/", "").replace("sale/today", "sale")], { timeout: 10_000 });
    await Bun.sleep(200);
  };
  const back = async (name: string) => {
    await ssr.evaluate(() => window.history.back());
    await ssr.waitForText(shown, [name], { timeout: 10_000 });
    await Bun.sleep(200);
  };
  const head = async () =>
    await ssr.evaluate(() => {
      const root = getComputedStyle(document.documentElement);
      return {
        title: document.title,
        ran: ((globalThis as unknown as HeadPage).__e2eRan ?? []).map((name) => name.replace(/ at \d+$/, "")).sort(),
        named: [...document.querySelectorAll('script[type="application/ld+json"]')].map(
          (script) => (JSON.parse(script.textContent) as { name: string }).name,
        ),
        styles: ["--e2e-head", "--e2e-sale"].map((name) => root.getPropertyValue(name).trim()),
        layoutDrawn: document.querySelector('[data-e2e="layout-drawn"]')?.textContent,
      };
    });
  const answers = async () => await ssr.evaluate(() => (globalThis as unknown as HeadPage).__e2eAnswers ?? []);

  test("a page is left alone from its document on, and a script of the layout's head has run once", async () => {
    await open("list");
    const first = await head();
    expect(first).toMatchObject({ title: "list", ran: ["layout"], named: ["shop"], styles: ["shop", ""] });

    await push("about");
    expect(await head()).toEqual({ ...first, title: "about" });
    await push("list");
    expect(await head()).toEqual(first);
    expect(await answers()).toEqual([{ page: "about", partial: "patch" }]);
    expect(await ssr.reloaded()).toBe(false);
  }, 60_000);

  test("a JSON-LD of a page's own head follows the page, and what runs there runs once", async () => {
    await open("item/one");
    const first = await head();
    const ran = ["layout", "one", "tag of one"];
    expect(first).toMatchObject({ title: "one", ran, named: ["shop", "one"] });

    await push("about");
    expect(await head()).toEqual({ ...first, title: "about", named: ["shop"] });
    //? React loads the `async` file of a page moved to, and runs no inline script of it.
    await push("item/two");
    const ranLater = [...ran, "tag of two"];
    expect(await head()).toMatchObject({ title: "two", ran: ranLater, named: ["shop", "two"] });
    await back("about");
    expect(await head()).toMatchObject({ title: "about", ran: ranLater, named: ["shop"] });
    await back("one");
    expect(await head()).toMatchObject({ title: "one", ran: ranLater, named: ["shop", "one"] });
    expect((await answers()).slice(0, 2)).toEqual([
      { page: "about", partial: "patch" },
      { page: "item/two", partial: "full" },
    ]);
    expect(await ssr.reloaded()).toBe(false);
  }, 60_000);

  test("a style of a layout left behind goes, and the one of the layout that stays does not", async () => {
    await open("sale/today");
    expect(await head()).toMatchObject({ title: "sale", styles: ["shop", "on"] });

    await push("about");
    expect(await head()).toMatchObject({ title: "about", ran: ["layout"], styles: ["shop", ""] });
    await push("sale/today");
    expect(await head()).toMatchObject({ title: "sale", ran: ["layout"], styles: ["shop", "on"] });
    expect(await ssr.reloaded()).toBe(false);
  }, 60_000);
});
