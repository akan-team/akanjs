import { describe, expect, test } from "bun:test";
import { matchRoutePattern } from "../../common/routeConvention";
import { createDefaultSitemapUrls, createDefaultSitemapXml, createSitemapXml, getSitemapBasePath } from "./sitemap";

const seedEntries = (...patterns: string[]) => patterns.map((pattern) => ({ routeId: pattern, pattern, seeds: [] }));

describe("sitemap fallback helpers", () => {
  const i18n = { defaultLocale: "en", locales: ["en", "ko"] };

  test("creates escaped XML with unique sorted URLs", () => {
    const xml = createSitemapXml(["https://example.com/b?x=1&y=2", "https://example.com/a", "https://example.com/a"]);

    expect(xml).toContain("<loc>https://example.com/a</loc>");
    expect(xml).toContain("<loc>https://example.com/b?x=1&amp;y=2</loc>");
    expect(xml.match(/<url>/g)).toHaveLength(2);
  });

  test("expands only static locale routes", () => {
    const urls = createDefaultSitemapUrls({
      origin: "https://example.com",
      entries: seedEntries("/:lang", "/:lang/about", "/:lang/post/:postId", "/robots.txt"),
      i18n,
    });

    expect(urls).toEqual([
      "https://example.com/en",
      "https://example.com/ko",
      "https://example.com/en/about",
      "https://example.com/ko/about",
    ]);
  });

  test("writes a page's own name as the address that opens it", () => {
    const urls = createDefaultSitemapUrls({
      origin: "https://example.com",
      entries: seedEntries("/:lang/소개", "/:lang/about us", "/:lang/c++"),
      i18n: { defaultLocale: "en", locales: ["en"] },
    });

    expect(urls).toEqual([
      "https://example.com/en/%EC%86%8C%EA%B0%9C",
      "https://example.com/en/about%20us",
      "https://example.com/en/c++",
    ]);
    for (const [idx, pattern] of ["/:lang/소개", "/:lang/about us", "/:lang/c++"].entries())
      expect(matchRoutePattern(pattern, new URL(urls[idx] ?? "").pathname)).toEqual({ lang: "en" });
  });

  test("uses base path only for filtering subroute sitemap entries", () => {
    const urls = createDefaultSitemapUrls({
      origin: "https://example.com/",
      basePath: "akanjs",
      entries: seedEntries("/:lang/akanjs", "/:lang/akanjs/about", "/:lang/thin/about", "/:lang/akanjs/post/:postId"),
      i18n,
    });

    expect(urls).toEqual([
      "https://example.com/en",
      "https://example.com/ko",
      "https://example.com/en/about",
      "https://example.com/ko/about",
    ]);
  });

  test('lists the default locale\'s URLs unprefixed under localePrefix "as-needed"', () => {
    const urls = createDefaultSitemapUrls({
      origin: "https://example.com",
      entries: seedEntries("/:lang", "/:lang/about"),
      i18n: { ...i18n, localePrefix: "as-needed" },
    });

    expect(urls).toEqual([
      "https://example.com/",
      "https://example.com/ko",
      "https://example.com/about",
      "https://example.com/ko/about",
    ]);
  });

  test("gives each page its address in every language, and leaves out what robots.txt closes", () => {
    const xml = createDefaultSitemapXml({
      origin: "https://example.com",
      entries: seedEntries("/:lang/about", "/:lang/admin", "/:lang/admin/users", "/:lang/managers"),
      i18n,
    });

    const alternates = [
      '    <xhtml:link rel="alternate" hreflang="en" href="https://example.com/en/about"/>',
      '    <xhtml:link rel="alternate" hreflang="ko" href="https://example.com/ko/about"/>',
      '    <xhtml:link rel="alternate" hreflang="x-default" href="https://example.com/about"/>',
    ];
    for (const lang of ["en", "ko"])
      expect(xml).toContain(
        ["  <url>", `    <loc>https://example.com/${lang}/about</loc>`, ...alternates, "  </url>"].join("\n"),
      );
    expect(xml).toContain('xmlns:xhtml="http://www.w3.org/1999/xhtml"');
    expect(xml).not.toContain("/admin");
    expect(xml).toContain("<loc>https://example.com/en/managers</loc>");
  });

  test("tells search engines the language of a Chinese page by the name they know", () => {
    const xml = createDefaultSitemapXml({
      origin: "https://example.com",
      entries: seedEntries("/:lang/about"),
      i18n: { defaultLocale: "en", locales: ["en", "zhChs", "zhCht"] },
    });
    expect(xml).toContain('hreflang="zh-Hans" href="https://example.com/zhChs/about"');
    expect(xml).toContain('hreflang="zh-Hant" href="https://example.com/zhCht/about"');
  });

  test("recognizes root and subroute sitemap paths", () => {
    expect(getSitemapBasePath("/sitemap.xml", [])).toBeNull();
    expect(getSitemapBasePath("/sitemap.xml", ["akanjs"])).toBeUndefined();
    expect(getSitemapBasePath("/sitemap.xml", ["akanjs"], "akanjs")).toBe("akanjs");
    expect(getSitemapBasePath("/akanjs/sitemap.xml", ["akanjs"], "akanjs")).toBeUndefined();
  });
});
