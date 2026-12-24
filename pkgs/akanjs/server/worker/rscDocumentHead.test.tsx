import { describe, expect, test } from "bun:test";
import { type AkanI18nConfig, LocalePath } from "akanjs/common";
import { requestStorage } from "akanjs/fetch";
import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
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
