import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { CsrE2eHarness } from "./csrE2eHarness.fixture";

const list = "/e2e/reader/list";
const item = "/e2e/reader/item/3";
const row = '[data-e2e="open-3"]';
const card = "/e2e/reader/card";

describe.skipIf(!CsrE2eHarness.enabled)("A link without a mouse (minimal, /e2e/reader)", () => {
  let browser: CsrE2eHarness;
  let stop = async () => {};

  beforeAll(async () => {
    browser = await CsrE2eHarness.start({ app: "minimal", port: Number(process.env.AKAN_CSR_E2E_LINK_PORT ?? 8499) });
    stop = async () => await browser.close();
    //? The dev server builds a route at its first visit, and may lose a move made meanwhile.
    for (const path of [list, item, card, "/e2e/reader/notes"]) await browser.open(path, { csr: false });
  }, 240_000);

  afterAll(async () => await stop(), 60_000);

  const open = async (path: string, csr: boolean) => {
    await browser.open(path, { csr });
    await browser.waitFor(() => document.querySelector("main h1") !== null);
  };
  const focused = async () => await browser.evaluate(() => document.activeElement?.textContent);
  const arrived = async (title: string) =>
    await browser.waitFor((name: string) => document.title === name, { args: [title], timeout: 15_000 });
  const tabTo = async (text: string, options?: Parameters<typeof browser.press>[1]) => {
    const stops: (string | null | undefined)[] = [];
    for (let step = 0; step < 6 && stops.at(-1) !== text; step += 1) {
      await browser.press("Tab", options);
      await Bun.sleep(100);
      stops.push(await focused());
    }
    return stops.at(-1);
  };

  for (const csr of [true, false]) {
    describe(csr ? "in a CSR app" : "of a server render", () => {
      test("is reached by Tab and followed by Enter", async () => {
        await open(list, csr);
        //? Safari passes over a link on Tab alone, unless it is told not to, and stops at it on Option+Tab.
        const isSafari = await browser.evaluate(() => navigator.vendor.startsWith("Apple"));
        expect(await tabTo("Open 1", isSafari ? { modifiers: ["Alt"] } : {})).toBe("Open 1");
        await browser.press("Enter");
        await arrived("Reader item 1");
        expect(await browser.reloaded()).toBe(false);
      }, 60_000);

      test("leaves a click for another tab to the browser, and takes a plain one", async () => {
        await open(list, csr);
        const taken = await browser.evaluate((selector: string) => {
          const link = document.querySelector(selector);
          const heard: boolean[] = [];
          const hear = (event: Event) => {
            heard.push(event.defaultPrevented);
            event.preventDefault();
          };
          for (const type of ["click", "auxclick"]) window.addEventListener(type, hear);
          const press = (type: string, init: MouseEventInit) =>
            link?.dispatchEvent(new MouseEvent(type, { bubbles: true, cancelable: true, ...init }));
          for (const key of ["metaKey", "ctrlKey", "shiftKey"]) press("click", { [key]: true });
          press("auxclick", { button: 1 });
          press("click", {});
          return heard;
        }, row);
        expect(taken).toEqual([false, false, false, false, true]);
        await arrived("Reader item 3");
      }, 60_000);

      test("names the address its press shows, which opens the same page in another tab", async () => {
        const addressOf = async (selector: string) =>
          await browser.evaluate((target: string) => {
            const link = document.querySelector<HTMLAnchorElement>(target);
            link?.click();
            return link?.href;
          }, selector);
        await open("/e2e/reader/notes", csr);
        const fragment = await addressOf('[data-e2e="fragment"]');
        await Bun.sleep(700);
        expect(fragment).toBe(await browser.evaluate(() => location.href));
        expect(fragment).toEndWith("#note");

        await open(list, csr);
        const href = await addressOf(row);
        await arrived("Reader item 3");
        const shown = await browser.evaluate(() => location.href);
        expect(href).toBe(shown);
        await browser.evaluate((address: string) => location.assign(address), shown);
        await Bun.sleep(1_000);
        await arrived("Reader item 3");
        expect(await browser.reloaded()).toBe(true);
      }, 60_000);
    });
  }

  for (const csr of [true, false])
    describe(`around a control ${csr ? "in a CSR app" : "of a server render"}`, () => {
      const own = '[data-e2e="own"]';
      const isAsked = () => document.querySelector('[role="dialog"]') !== null;
      const stays = async () => {
        await Bun.sleep(700);
        expect(await browser.currentPath()).toContain(card);
        expect(await browser.reloaded()).toBe(false);
      };

      for (const [name, isTaken] of [
        ["remove", isAsked],
        [
          "edit",
          () => (window as unknown as { asked?: string[] }).asked?.some((url) => url.includes("000000")) === true,
        ],
        ["ask", isAsked],
        ["own", () => document.querySelector('[data-e2e="own"]')?.textContent === "Pinned 1"],
      ] as const)
        test(`leaves a press to it: ${name}`, async () => {
          await open(card, csr);
          await browser.evaluate(() => {
            const [asked, plain] = [[] as string[], window.fetch];
            const watched = (...args: Parameters<typeof fetch>) => {
              asked.push(String(args[0]));
              return plain(...args);
            };
            Object.assign(window, { asked, fetch: watched });
          });
          expect(await browser.evaluate(isTaken)).toBe(false);
          await browser.click(`[data-e2e="${name}"]`);
          await browser.waitFor(isTaken);
          await stays();
        }, 60_000);

      test("leaves a press to the dialog it opens", async () => {
        await open(card, csr);
        await browser.click('[data-e2e="ask"]');
        await browser.waitFor(isAsked);
        await browser.evaluate(() => document.querySelector<HTMLElement>('[role="dialog"] button')?.click());
        await browser.waitFor(() => document.querySelector('[role="dialog"]') === null);
        await stays();
      }, 60_000);

      test("leaves Enter to it, and takes its own", async () => {
        await open(card, csr);
        const focus = async (selector: string) =>
          await browser.evaluate((target: string) => document.querySelector<HTMLElement>(target)?.focus(), selector);
        await focus(own);
        await browser.press("Enter");
        await browser.waitForText(own, ["Pinned 1"]);
        await stays();
        await focus('[data-e2e="card"]');
        await browser.press("Enter");
        await arrived("Reader notes");
        expect(await browser.reloaded()).toBe(false);
      }, 60_000);

      test("takes a press on what leaves the page while it is heard", async () => {
        await open(card, csr);
        await browser.evaluate(() => {
          const title = document.querySelector('[data-e2e="title"]');
          const link = title?.parentElement;
          title?.addEventListener("click", () => {
            title.remove();
            setTimeout(() => link?.prepend(title));
          });
        });
        await browser.click('[data-e2e="title"]');
        await arrived("Reader notes");
        expect(await browser.reloaded()).toBe(false);
      }, 60_000);

      test("leaves a checkbox its tick, and only a click on the link itself to another tab", async () => {
        await open(card, csr);
        await browser.click('[data-e2e="tick"]');
        await stays();
        const isTicked = () => document.querySelector<HTMLInputElement>('[data-e2e="tick"]')?.checked;
        expect(await browser.evaluate(isTicked)).toBe(true);
        const kept = await browser.evaluate(
          (selectors: string[]) => {
            const heard: boolean[] = [];
            window.addEventListener("click", (event) => {
              heard.push(event.defaultPrevented);
              event.preventDefault();
            });
            return selectors.map((selector) => {
              const click = new MouseEvent("click", { bubbles: true, cancelable: true, metaKey: true });
              document.querySelector(selector)?.dispatchEvent(click);
              return heard.pop() ?? click.defaultPrevented;
            });
          },
          ['[data-e2e="title"]', own],
        );
        expect(kept).toEqual([false, true]);
      }, 60_000);
    });

  test("looks in a CSR app as it does without an address, and is dragged as little", async () => {
    await open(list, true);
    const changed = await browser.evaluate(() => {
      const links = [...document.querySelectorAll<HTMLAnchorElement>("a[href]")];
      const looksOf = (link: Element) => {
        const style = getComputedStyle(link);
        return Object.fromEntries([...style].map((name) => [name, style.getPropertyValue(name)]));
      };
      const before = links.map(looksOf);
      const isDragged = links.some((link) => link.draggable);
      for (const link of links) link.removeAttribute("href");
      const names = links.flatMap((link, idx) =>
        Object.entries(looksOf(link)).flatMap(([name, value]) => (before[idx]?.[name] === value ? [] : [name])),
      );
      return { count: links.length, names: [...new Set(names)], isDragged };
    });
    expect(changed.count).toBeGreaterThan(40);
    expect(changed).toMatchObject({ names: [], isDragged: false });
  }, 60_000);

  test("draws no address in a shell, and takes Tab and Enter all the same", async () => {
    await open(list, true);
    await browser.evaluate(() => {
      Object.assign(globalThis, { __AKAN_NATIVE__: { platform: "macos" } });
      const { __AKAN_ROUTER__: router } = globalThis as unknown as { __AKAN_ROUTER__: { push(href: string): void } };
      router.push("/e2e/reader/notes");
    });
    await arrived("Reader notes");
    await Bun.sleep(700);
    const drawn = await browser.evaluate(() => {
      const link = [...document.querySelectorAll("nav a")].find((found) => !found.closest("[inert]"));
      return [link?.getAttribute("role"), link?.getAttribute("href"), link?.textContent];
    });
    expect(drawn).toEqual(["link", null, "List"]);
    expect(await tabTo("List")).toBe("List");
    await browser.press("Enter");
    await arrived("Reader list");
    expect(await browser.reloaded()).toBe(false);
  }, 60_000);
});
