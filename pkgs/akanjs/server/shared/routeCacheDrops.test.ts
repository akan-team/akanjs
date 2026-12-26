import { describe, expect, test } from "bun:test";
import { LruTtlCache, type RouteCacheInvalidation, type RouteCacheMetadata } from "./cachePolicy";
import { RouteCacheDrops } from "./routeCacheDrops";

const drops = () => new RouteCacheDrops(() => ({ locales: ["en", "ko"], basePaths: ["shop"] }));
const takes = (page: RouteCacheMetadata, invalidation: RouteCacheInvalidation) => {
  const cache = new LruTtlCache<RouteCacheMetadata>();
  cache.set("page", page, 30);
  drops().drop(invalidation, cache);
  return cache.size === 0;
};

describe("RouteCacheDrops", () => {
  test("a drop takes a page by a tag, by its path or by its route, and by nothing else it names", () => {
    const page = { pathname: "/en/docs/intro", routeId: "/:lang/docs/:slug", tags: ["docs", "intro"] };
    expect(takes(page, { tags: ["docs"] })).toBe(true);
    expect(takes(page, { tags: ["blog"] })).toBe(false);
    expect(takes(page, { tags: ["blog"], paths: ["/docs/intro"] })).toBe(true);
    expect(takes(page, { paths: ["/:lang/docs"] })).toBe(true);
    expect(takes({ pathname: "/en/docs" }, { tags: ["docs"] })).toBe(false);
    expect(takes(page, { reason: "manual" })).toBe(true);
  });

  test.each([
    ["/en/blog/a", "/blog", true],
    ["/ko/blog", "/blog", true],
    ["/en/blogger", "/blog", false],
    ["/en/my/blog", "/blog", false],
    ["/blog/a", "/blog/a", true],
    ["/en/blog", "/blog/a", false],
    ["/en/blog/a", "blog/a/", true],
    ["/en/blog/a", "/blog/a?page=2#top", true],
    ["/en/shop/blog/a", "/blog/a", true],
    ["/en/shop/blog/a", "/shop/blog", true],
    ["/en/shop", "/blog", false],
    ["/ko/blog/%ED%95%9C%EA%B8%80", "/blog/한글", true],
    ["/ko/blog/%ED%95%9C%EA%B8%80", "/blog/%ED%95%9C%EA%B8%80", true],
    ["/en/sale/100%", "/sale/100%", true],
    ["/en/a%2Fb", "/a", false],
    ["/ko", "/", true],
  ])("the page %s goes with the path %s: %p", (pathname, path, taken) => {
    expect(takes({ pathname }, { paths: [path] })).toBe(taken);
  });

  test("a page is dropped by what was dropped since its render began, and by no drop before that", () => {
    const kept = drops();
    const [post, about] = [{ pathname: "/en/blog/a" }, { pathname: "/en/about" }];
    kept.drop({ paths: ["/blog"] });
    const since = kept.count;
    expect(kept.dropped(post, since)).toBe(false);
    kept.drop({ paths: ["/about"] });
    expect([kept.dropped(post, since), kept.dropped(about, since)]).toEqual([false, true]);
    kept.drop({ paths: ["/blog/a"] });
    kept.drop({ paths: ["/none"] });
    expect([kept.dropped(post, since), kept.dropped(about, kept.count)]).toEqual([true, false]);
  });

  test("a render that outlasts what is remembered counts as dropped", () => {
    const kept = drops();
    const page = { pathname: "/en/about" };
    for (let index = 0; index < 256; index += 1) kept.drop({ paths: [`/blog/${index}`] });
    expect(kept.dropped(page, 0)).toBe(false);
    kept.drop({ paths: ["/blog/last"] });
    expect([kept.dropped(page, 0), kept.dropped(page, 1)]).toEqual([true, false]);
  });
});
