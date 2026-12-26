import "../test/registerDom";
import { expect, spyOn, test } from "bun:test";
import { PageArrival } from "./pageArrival";

test("a second press before the guide has loaded has the last page said, and the focus on its heading", async () => {
  const regions: ShadowRoot[] = [];
  const attachShadow = Element.prototype.attachShadow;
  const shadows = spyOn(Element.prototype, "attachShadow").mockImplementation(function (this: Element, init) {
    regions.push(attachShadow.call(this, init));
    return regions.at(-1) as ShadowRoot;
  });
  const focused: string[] = [];
  document.addEventListener("focusin", ({ target }) => focused.push((target as Element).id));
  const moveTo = (path: string, title: string, html: string) => {
    document.querySelector<HTMLElement>("a")?.click();
    PageArrival.leave();
    document.body.innerHTML = html;
    document.title = title;
    PageArrival.arrive(path);
    PageArrival.say();
  };
  document.body.innerHTML = '<a href="/one">One</a>';
  PageArrival.watch("/list");
  moveTo("/one", "One", '<h1 id="one">The first</h1><a href="/two">Two</a>');
  moveTo("/two", "Two", '<h1 id="two">The second</h1>');
  expect(regions).toHaveLength(0);

  await import("./pageGuide");
  await Bun.sleep(300);
  expect(focused).toEqual(["two"]);
  expect(regions.map(({ textContent }) => textContent)).toEqual(["Two"]);
  shadows.mockRestore();
});

test("a page carries no more than what notes the press", async () => {
  const { outputs } = await Bun.build({
    entrypoints: [`${import.meta.dir}/pageArrival.ts`],
    target: "browser",
    splitting: true,
  });
  const [atOnce = "", ...later] = await Promise.all(outputs.map((output) => output.text()));
  expect(atOnce).toContain("PageArrival");
  expect(atOnce).not.toContain("class PageGuide");
  expect(later.filter((code) => code.includes("class PageGuide"))).toHaveLength(1);
});
