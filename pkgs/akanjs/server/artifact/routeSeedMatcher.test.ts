import { describe, expect, test } from "bun:test";
import { compareRouteSpecificity, matchRoutePattern, matchRoutePrefix } from "../../common/routeConvention";
import type { MatchedRoute, RouteSeedEntry } from "./routeSeedIndexStore";
import { RouteSeedMatcher } from "./routeSeedMatcher";

const referenceOf =
  (matchOne: (pattern: string, pathname: string) => Record<string, string> | null) =>
  (pathname: string, entries: RouteSeedEntry[]): MatchedRoute | null =>
    entries
      .map((entry) => ({ entry, params: matchOne(entry.pattern, pathname) }))
      .filter((entry): entry is MatchedRoute => Boolean(entry.params))
      .sort((a, b) => compareRouteSpecificity(a.entry.pattern, b.entry.pattern))[0] ?? null;
const referenceMatch = referenceOf(matchRoutePattern);
const referencePrefix = referenceOf(matchRoutePrefix);

const entryOf = (pattern: string): RouteSeedEntry => ({ routeId: pattern, pattern, seeds: [] });
const entries = [
  "/:lang",
  "/:lang/explore",
  "/:lang/explore/:id",
  "/:lang/explore/book",
  "/:lang/profile/payments/methods",
  "/:lang/profile/:section",
  "/:lang/inbox/chat",
  "/:lang/:basePath/admin",
  "/:lang/orders/:orderId/items/:itemId",
].map(entryOf);
const pathnames = [
  "/en",
  "/en/",
  "/en/explore",
  "/en/explore/book",
  "/en/explore/42",
  "/en/explore/a%20b",
  "/ko/profile/payments/methods",
  "/ko/profile/self",
  "/ko/profile/self/edit",
  "/en/inbox/chat/extra/deep",
  "/en/shop/admin",
  "/en/orders/7/items/9",
  "/en/orders/7/items",
  "/",
  "/en/nothing/here",
];

describe("RouteSeedMatcher", () => {
  test("answers every pathname as the uncompiled match and prefix match did", () => {
    const matcher = RouteSeedMatcher.of(entries);
    for (const pathname of pathnames) {
      expect(matcher.match(pathname)).toEqual(referenceMatch(pathname, entries));
      expect(matcher.matchPrefix(pathname)).toEqual(referencePrefix(pathname, entries));
    }
  });

  test("a static segment outranks a param in whatever order the index lists them", () => {
    const matcher = RouteSeedMatcher.of(
      ["/:lang/explore/:id", "/:lang/explore/book", "/:lang/:basePath/admin", "/:lang/admin"].map(entryOf),
    );
    expect(matcher.match("/en/explore/book")?.entry.pattern).toBe("/:lang/explore/book");
    expect(matcher.match("/en/explore/42")).toEqual({
      entry: entryOf("/:lang/explore/:id"),
      params: { lang: "en", id: "42" },
    });
    expect(matcher.matchPrefix("/en/explore/book/extra")?.entry.pattern).toBe("/:lang/explore/book");
    expect(matcher.matchPrefix("/en/admin/admin/extra")?.entry.pattern).toBe("/:lang/admin");
    expect(matcher.matchPrefix("/en/shop/admin/extra")?.entry.pattern).toBe("/:lang/:basePath/admin");
    expect(matcher.match("/en/explore/a%20b")?.params).toEqual({ lang: "en", id: "a b" });
  });

  test("a segment whose escapes are no text names no page, and the layouts above it are still found", () => {
    const matcher = RouteSeedMatcher.of(["/:lang", "/:lang/explore", "/:lang/explore/:id"].map(entryOf));
    expect(matcher.match("/en/explore/%E0%A4%A")).toBeNull();
    expect(matcher.matchPrefix("/en/explore/%E0%A4%A")).toEqual({
      entry: entryOf("/:lang/explore"),
      params: { lang: "en" },
    });
    expect(matcher.matchPrefix("/%E0%A4%A")).toBeNull();
  });

  test("compiles once per entries array, and again for a new array or one that grew", () => {
    const own = entries.slice(0, 3);
    const first = RouteSeedMatcher.of(own);
    expect(RouteSeedMatcher.of(own)).toBe(first);
    own.push(entryOf("/:lang/late"));
    expect(RouteSeedMatcher.of(own)).not.toBe(first);
    expect(RouteSeedMatcher.of(own).match("/en/late")?.entry.pattern).toBe("/:lang/late");
  });

  test("a page named in Korean outranks a param beside it at the address a browser sends", () => {
    const matcher = RouteSeedMatcher.of(["/:lang/:slug", "/:lang/소개", "/:lang/admin"].map(entryOf));
    expect(matcher.match("/ko/%EC%86%8C%EA%B0%9C")?.entry.pattern).toBe("/:lang/소개");
    expect(matcher.match("/ko/%61dmin")).toEqual({
      entry: entryOf("/:lang/:slug"),
      params: { lang: "ko", slug: "admin" },
    });
  });
});
