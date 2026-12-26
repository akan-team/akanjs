import "../../test/registerDom";
import { beforeAll, describe, expect, test } from "bun:test";
import { mcpAppViewRuntime } from "./mcpAppViewRuntime";

const origin = "https://shop.example.com";
//? The HTML parser writes attributes without `setAttribute`, which happy-dom's own calls.
const writeAsParser = Element.prototype.setAttribute;

/** What a view stands in: a document whose storage and cookies throw, as those of a `srcdoc` frame do. */
beforeAll(() => {
  const refuse = () => {
    throw new DOMException("The document is sandboxed.", "SecurityError");
  };
  for (const name of ["localStorage", "sessionStorage"])
    Object.defineProperty(window, name, { get: refuse, configurable: true });
  Object.defineProperty(document, "cookie", { get: refuse, set: refuse, configurable: true });
  expect(() => window.localStorage).toThrow("sandboxed");
  (window as unknown as { __AKAN_EMBED__: { origin: string } }).__AKAN_EMBED__ = { origin };
  //? As in the page: the function's text alone, with nothing of its module in reach.
  new Function(`(${mcpAppViewRuntime.toString()})();`)();
});

/** Makes `change` to the page and waits until the runtime has seen it: an observer made later is told later. */
const observed = async (change: () => void) => {
  const told = new Promise((resolve) =>
    new MutationObserver(resolve).observe(document.body, { subtree: true, childList: true, attributes: true }),
  );
  change();
  await told;
};
const parsed = (tag: string, attributes: Record<string, string>) => {
  const el = document.createElement(tag);
  for (const [name, value] of Object.entries(attributes)) writeAsParser.call(el, name, value);
  return el;
};

describe("the runtime of an MCP App view", () => {
  test("gives the view a storage of its own", () => {
    window.localStorage.setItem("count", 3 as unknown as string);
    expect(window.localStorage.getItem("count")).toBe("3");
    expect([window.localStorage.length, window.localStorage.key(0), window.localStorage.key(1)]).toEqual([
      1,
      "count",
      null,
    ]);
    expect(window.sessionStorage.getItem("count")).toBeNull();
    window.localStorage.removeItem("count");
    expect(window.localStorage.getItem("count")).toBeNull();
  });

  test("keeps cookies as a browser does: by name, until one expires", () => {
    document.cookie = "lang=en; Path=/; Max-Age=60";
    document.cookie = "theme = dark=ish ; SameSite=Lax";
    document.cookie = "no pair";
    expect(document.cookie).toBe("lang=en; theme=dark=ish");
    document.cookie = "lang=ko";
    expect(document.cookie).toBe("lang=ko; theme=dark=ish");
    document.cookie = "lang=; Max-Age=0; Expires=Fri, 31 Dec 9999 23:59:59 GMT";
    document.cookie = "theme=; Expires=Thu, 01 Jan 1970 00:00:00 GMT";
    expect(document.cookie).toBe("");
  });

  test("points every asset of the app at the app, however it is written, and leaves the rest alone", async () => {
    const image = document.createElement("img");
    image.setAttribute("src", "/api/file/1.png");
    expect(image.getAttribute("src")).toBe(`${origin}/api/file/1.png`);
    image.setAttribute("srcset", "/a.png 1x, data:image/png;base64,AA,BB 2x, /b,c.png 3x");
    expect(image.getAttribute("srcset")).toBe(
      `${origin}/a.png 1x, data:image/png;base64,AA,BB 2x, ${origin}/b,c.png 3x`,
    );
    for (const url of ["//cdn.example.com/a.png", "https://cdn.example.com/a.png", "data:image/png;base64,AA"]) {
      image.setAttribute("src", url);
      expect(image.getAttribute("src")).toBe(url);
    }
  });

  test("points an asset the page's own HTML names at the app too, and one that is changed later", async () => {
    const video = parsed("video", { poster: "/poster.jpg" });
    const section = document.createElement("section");
    section.append(video);
    await observed(() => document.body.append(section));
    expect(video.getAttribute("poster")).toBe(`${origin}/poster.jpg`);

    const font = parsed("link", { rel: "preload", href: "/font.woff2" });
    await observed(() => document.body.append(font));
    expect(font.getAttribute("href")).toBe(`${origin}/font.woff2`);
    await observed(() => writeAsParser.call(video, "poster", "/next.jpg"));
    expect(video.getAttribute("poster")).toBe(`${origin}/next.jpg`);

    const link = parsed("a", { href: "/cart" });
    await observed(() => document.body.append(link));
    expect(link.getAttribute("href")).toBe("/cart");
  });
});
