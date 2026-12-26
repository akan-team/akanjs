import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { CsrE2eHarness } from "./csrE2eHarness.fixture";

interface Heard {
  __e2eSaid?: string[];
}

const list = "/e2e/reader/list";
const item = (id: number) => `/e2e/reader/item/${id}`;
const tab = (name: string) => `nav a[href$="/reader/${name}"], nav a[data-href$="/reader/${name}"]`;

describe.skipIf(!CsrE2eHarness.enabled)("A page that comes without a document load (minimal, /e2e/reader)", () => {
  let browser: CsrE2eHarness;
  let stop = async () => {};

  beforeAll(async () => {
    browser = await CsrE2eHarness.start({ app: "minimal", port: Number(process.env.AKAN_CSR_E2E_READER_PORT ?? 8499) });
    stop = async () => await browser.close();
    //? The dev server builds a route at its first visit, and may lose a move made meanwhile.
    for (const path of [list, item(3), "/e2e/reader/notes"]) await browser.open(path, { csr: false });
  }, 240_000);

  afterAll(async () => await stop(), 60_000);

  //? The region is in a closed shadow root, so its words are taken as they are put there.
  const open = async (path: string, csr: boolean) => {
    await browser.open(path, { csr });
    await browser.waitFor(() => document.querySelector("main h1") !== null);
    await browser.evaluate(() => {
      const heard = window as unknown as Heard;
      heard.__e2eSaid = [];
      const { attachShadow } = Element.prototype;
      Element.prototype.attachShadow = function (init) {
        const root = attachShadow.call(this, init);
        new MutationObserver(() => {
          const region = root.querySelector('[aria-live="polite"]');
          if (region?.textContent) heard.__e2eSaid?.push(region.textContent);
        }).observe(root, { childList: true, subtree: true, characterData: true });
        return root;
      };
    });
  };
  const said = async () => await browser.evaluate(() => (window as unknown as Heard).__e2eSaid);
  const focused = async () =>
    await browser.evaluate(() => {
      const at = document.activeElement;
      return at?.closest("[inert]") ? "inert" : `${at?.localName}:${at?.textContent}`;
    });
  const press = async (selector: string, { withFocus = true } = {}) => {
    await browser.evaluate(
      (target: string, isFocused: boolean) => {
        const element = [...document.querySelectorAll<HTMLElement>(target)].find(
          (found) => found.checkVisibility() && !found.closest("[inert]"),
        );
        if (isFocused) element?.focus();
        element?.click();
      },
      selector,
      withFocus,
    );
  };
  const headingAfterBlur = async () =>
    await browser.evaluate(() => {
      const heading = document.activeElement as HTMLElement;
      const look = () => `${heading.getAttribute("tabindex")} ${heading.style.outlineStyle}`;
      const looks = [look()];
      heading.blur();
      return [...looks, look()];
    });
  const arrived = async (path: string, title: string) => {
    await browser.waitFor(
      (pathname: string, name: string) => location.pathname.endsWith(pathname) && document.title === name,
      { args: [path, title], timeout: 15_000 },
    );
    await Bun.sleep(700);
  };
  const scrolled = async () =>
    await browser.evaluate(
      () =>
        [...document.querySelectorAll('[data-page-type="current"] #pageContent')].at(-1)?.scrollTop ?? window.scrollY,
    );

  for (const csr of [true, false]) {
    describe(csr ? "in a CSR app" : "of a server render", () => {
      test("is said by its title and takes the lost focus, and Back gives it to the link pressed there", async () => {
        await open(list, csr);
        await browser.evaluate(() => document.querySelector('[data-e2e="open-30"]')?.scrollIntoView());
        await Bun.sleep(300);
        const at = await scrolled();
        expect(at).toBeGreaterThan(200);
        await press('[data-e2e="open-30"]');
        await arrived(item(30), "Reader item 30");
        expect(await said()).toEqual(["Reader item 30"]);
        expect(await focused()).toBe("h1:Item 30");
        expect(await headingAfterBlur()).toEqual(["-1 none", "null "]);

        await browser.back();
        await arrived(list, "Reader list");
        expect(await said()).toEqual(["Reader item 30", "Reader list"]);
        expect(await focused()).toBe("a:Open 30");
        expect(Math.abs((await scrolled()) - at)).toBeLessThan(2);
        expect(await browser.reloaded()).toBe(false);
      }, 60_000);

      test("leaves the focus on the tab pressed, whose bar a CSR page draws anew", async () => {
        await open(list, csr);
        await press(tab("notes"));
        await arrived("/e2e/reader/notes", "Reader notes");
        expect(await focused()).toBe("a:Notes");
        await press(tab("list"));
        await arrived(list, "Reader list");
        expect(await focused()).toBe("a:List");
        expect(await said()).toEqual(["Reader notes", "Reader list"]);
      }, 60_000);

      test("moves no focus for a move nobody pressed", async () => {
        await open(list, csr);
        await browser.evaluate(() =>
          (globalThis as unknown as { __AKAN_ROUTER__: { push: (href: string) => void } }).__AKAN_ROUTER__.push(
            "/e2e/reader/notes",
          ),
        );
        await arrived("/e2e/reader/notes", "Reader notes");
        expect(await focused()).toStartWith("body:");
        expect(await said()).toEqual(["Reader notes"]);
      }, 60_000);
    });
  }
});
