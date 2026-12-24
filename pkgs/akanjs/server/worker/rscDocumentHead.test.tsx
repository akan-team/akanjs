import { describe, expect, test } from "bun:test";
import { type AkanI18nConfig, LocalePath } from "akanjs/common";
import { requestStorage } from "akanjs/fetch";
import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { PreviewUrls } from "./previewUrls";
import { RscDocumentHead } from "./rscDocumentHead";

const always: AkanI18nConfig = { defaultLocale: "en", locales: ["en", "ko"], localePrefix: "always" };
const asNeeded: AkanI18nConfig = { ...always, localePrefix: "as-needed" };

const headOf = (i18n: AkanI18nConfig) =>
  new RscDocumentHead({ i18n: () => i18n, basePaths: () => ["shop"], cssAssets: () => ({}) });

const alternatesOf = (i18n: AkanI18nConfig, internal: string, headers: Record<string, string> = {}) => {
  const request = new Request(`http://10.0.0.7:8282${internal}`, { headers: { host: "example.com", ...headers } });
  const read = () => headOf(i18n).getLocaleAlternateLanguages(new URL(request.url));
  return requestStorage ? requestStorage.run(request, read) : read();
};

const markupOf = (node: ReactNode, option: { noindex?: boolean } = {}) =>
  renderToStaticMarkup(
    <>
      {headOf(always).renderHeadTags(new URL("http://example.com/en/about"), {
        manifestLink: null,
        routeHead: { node },
        ...option,
      })}
    </>,
  );

describe("RscDocumentHead's locale alternates", () => {
  test('name the page itself for every locale and for "x-default", whatever the prefix mode', () => {
    expect(alternatesOf(always, "/ko/about?page=2")).toEqual({
      en: "http://example.com/en/about?page=2",
      ko: "http://example.com/ko/about?page=2",
      "x-default": "http://example.com/about?page=2",
    });
    expect(alternatesOf(asNeeded, "/ko/about?page=2")).toEqual({
      en: "http://example.com/about?page=2",
      ko: "http://example.com/ko/about?page=2",
      "x-default": "http://example.com/about?page=2",
    });
    for (const i18n of [always, asNeeded]) {
      const front = alternatesOf(i18n, "/ko");
      expect(front["x-default"]).toBe("http://example.com/");
      expect(front.en).toBe(`http://example.com${LocalePath.join("en", "/", i18n)}`);
    }
  });

  test("name a base path a visitor sees, and leave out one the host stands for", () => {
    expect(alternatesOf(always, "/en/shop/cart")["x-default"]).toBe("http://example.com/shop/cart");
    expect(
      alternatesOf(always, "/en/shop/cart", {
        host: "shop.example.com",
        "x-base-path": "shop",
        "x-forwarded-proto": "https",
      }),
    ).toEqual({
      en: "https://shop.example.com/en/cart",
      ko: "https://shop.example.com/ko/cart",
      "x-default": "https://shop.example.com/cart",
    });
  });

  test("give way to the ones a page names itself, and stay off a page that is not found", () => {
    const own = <link rel="alternate" hrefLang="ko" href="https://example.com/ko/about" />;
    expect(markupOf(<title>About</title>).match(/hrefLang/g)).toHaveLength(3);
    expect(markupOf(own).match(/hrefLang="[^"]*"/g)).toEqual(['hrefLang="ko"']);
    expect(markupOf(<title>About</title>, { noindex: true })).not.toContain("hrefLang");
  });
});

describe("RscDocumentHead's link preview addresses", () => {
  const from = (headers: Record<string, string>, read: () => string) => {
    const request = new Request("http://10.0.0.7:8282/en/about", { headers });
    return requestStorage ? requestStorage.run(request, read) : read();
  };
  const contentsOf = (markup: string) => [...markup.matchAll(/content="([^"]*)"/g)].map(([, content]) => content);
  const shared = { host: "shop.example.com", "x-forwarded-proto": "https" };

  test("written as a path go out whole, on the host the visitor asked", () => {
    const head = (
      <>
        <meta property="og:image" content="/og/about.png" />
        <meta property="og:image:width" content="1200" />
        {[<meta key="two" property="og:image" content="/og/second.png?v=2" />]}
        <meta name="twitter:image" content="/og/about.png" />
        <meta property="og:url" content="/en/about" />
      </>
    );
    expect(contentsOf(from(shared, () => markupOf(head)))).toEqual([
      "https://shop.example.com/og/about.png",
      "1200",
      "https://shop.example.com/og/second.png?v=2",
      "https://shop.example.com/og/about.png",
      "https://shop.example.com/en/about",
    ]);
  });

  test("are whole in the plain tags a navigation swaps, too", () => {
    const image = { tag: "meta" as const, attrs: { property: "og:image", content: "/og/about.png" } };
    const title = { tag: "title" as const, text: "/about" };
    expect(new PreviewUrls("https://example.com").inSnapshot([title, image])).toEqual([
      title,
      { tag: "meta", attrs: { property: "og:image", content: "https://example.com/og/about.png" } },
    ]);
  });

  test("are left as written when they are whole already, and so is any other text", () => {
    const head = (
      <>
        <meta property="og:image" content="https://cdn.example.com/a.png" />
        <meta property="og:video" content="//cdn.example.com/a.mp4" />
        <meta property="og:title" content="/slash" />
        <meta name="description" content="/en/about is a page" />
      </>
    );
    expect(contentsOf(from(shared, () => markupOf(head)))).toEqual([
      "https://cdn.example.com/a.png",
      "//cdn.example.com/a.mp4",
      "/slash",
      "/en/about is a page",
    ]);
  });
});
