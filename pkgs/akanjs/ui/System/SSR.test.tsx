import { beforeAll, describe, expect, test } from "bun:test";
import type { ReactFont } from "akanjs/client";
import type { ReactNode } from "react";
import { renderToReadableStream } from "react-dom/server.browser";
import { l, setTestEnv } from "../testHelpers.fixture";

let SSR: typeof import("./SSR").SSR;
let usePathCtx: typeof import("akanjs/client").usePathCtx;
let defaultPageState: typeof import("akanjs/client").defaultPageState;
let requestStorage: typeof import("akanjs/fetch").requestStorage;

beforeAll(async () => {
  setTestEnv("ssrtest");
  process.env.AKAN_PUBLIC_RENDER_ENV = "ssr";
  ({ SSR } = await import("./SSR"));
  ({ usePathCtx, defaultPageState } = await import("akanjs/client"));
  ({ requestStorage } = await import("akanjs/fetch"));
});

const Probe = () => {
  const { location, followsRouter } = usePathCtx();
  return (
    <p id="probe">{JSON.stringify({ href: location.href, searchParams: location.searchParams, followsRouter })}</p>
  );
};
const shownFor = async (url: string, node: ReactNode) => {
  if (!requestStorage) throw new Error("request storage is unavailable");
  const html = await requestStorage.run(new Request(url), async () =>
    new Response(await renderToReadableStream(node)).text(),
  );
  const text = html.match(/<p id="probe">(.*?)<\/p>/)?.[1] ?? "{}";
  return JSON.parse(text.replaceAll("&quot;", '"').replaceAll("&amp;", "&"));
};

describe("SSR.Wrapper", () => {
  test("gives the page the request's query, which the path the locale proxy hands it leaves out", async () => {
    const shown = await shownFor(
      "http://localhost/en/admin?topMenu=account&tag=a&tag=b",
      <SSR.Wrapper appName="ssrtest" lang="en" path="/admin">
        <Probe />
      </SSR.Wrapper>,
    );

    expect(shown).toEqual({
      href: "/en/admin?topMenu=account&tag=a&tag=b",
      searchParams: { topMenu: "account", tag: ["a", "b"] },
      followsRouter: true,
    });
  });

  test("an overlaid side's chrome lets the page show and be touched through it", async () => {
    const htmlFor = async (overlay?: { top: boolean; bottom: boolean }) => {
      if (!requestStorage) throw new Error("request storage is unavailable");
      const pageState = { ...defaultPageState, topInset: 48, bottomInset: 64, ...(overlay ? { overlay } : {}) };
      return await requestStorage.run(new Request("http://localhost/en/home"), async () =>
        new Response(
          await renderToReadableStream(
            <SSR.Wrapper appName="ssrtest" lang="en" path="/home" pageState={pageState}>
              <Probe />
            </SSR.Wrapper>,
          ),
        ).text(),
      );
    };
    const classOf = (html: string, id: string) => html.match(new RegExp(`id="${id}" class="([^"]*)"`))?.[1] ?? "";

    const overlaid = await htmlFor({ top: true, bottom: true });
    expect(classOf(overlaid, "topInsetContainer")).toContain("bg-transparent");
    expect(classOf(overlaid, "topSafeArea")).toContain("pointer-events-none");
    expect(classOf(overlaid, "bottomSafeArea")).toContain("pointer-events-none");
    expect(overlaid).toContain("--akan-page-padding-bottom:0px");

    const reserved = await htmlFor();
    expect(classOf(reserved, "topInsetContainer")).not.toContain("bg-transparent");
    expect(classOf(reserved, "bottomSafeArea")).not.toContain("pointer-events-none");
  });

  test("preloads the file the request names for a split font", async () => {
    if (!requestStorage) throw new Error("request storage is unavailable");
    const { getFontFaces } = await import("akanjs/client");
    const { setRequestSplitFontSrcs } = await import("akanjs/fetch");
    const font: ReactFont = { name: "brand", split: "auto", paths: [{ src: "/fonts/Brand.woff2", weight: "400 700" }] };
    const html = await requestStorage.run(new Request("http://localhost/en/home"), async () => {
      setRequestSplitFontSrcs({ [getFontFaces(font)[0].optimizedSrc]: "/_akan/fonts/brand-first.woff2" });
      const page = (
        <SSR.Wrapper appName="ssrtest" lang="en" path="/home" fonts={[font]}>
          {null}
        </SSR.Wrapper>
      );
      return new Response(await renderToReadableStream(page)).text();
    });
    expect([...html.matchAll(/rel="preload" href="([^"]+)"/g)].map((match) => match[1])).toEqual([
      "/_akan/fonts/brand-first.woff2",
    ]);
  });
});

describe("SSR.Provider", () => {
  test("takes the element a page puts its windows into over no later than the page", async () => {
    if (!requestStorage) throw new Error("request storage is unavailable");
    const { registerClientRuntime } = await import("akanjs/client");
    registerClientRuntime({ usePage: () => ({ path: "/home", lang: "en", l }), fetch: {}, msg: {} } as never);
    const html = await requestStorage.run(new Request("http://localhost/en/home"), async () =>
      new Response(
        await renderToReadableStream(
          <SSR.Provider appName="ssrtest" params={{ lang: "en" }} env={{}} of={() => null}>
            <p id="probe" />
          </SSR.Provider>,
        ),
      ).text(),
    );
    const boundariesAround = (id: string) => {
      const open: number[] = [];
      for (const { 1: mark, index } of html.slice(0, html.indexOf(`id="${id}"`)).matchAll(/<!--(\$|\/\$)-->/g))
        if (mark === "$") open.push(index);
        else open.pop();
      return open;
    };

    expect(html).toContain('id="modal-root"');
    expect(boundariesAround("probe")).toEqual(expect.arrayContaining(boundariesAround("modal-root")));
  });
});
