import { describe, expect, test } from "bun:test";
import { ScreenBreakpoint } from "../../client/screenBreakpoint";
import { RouteCacheVisitor } from "./routeCacheVisitor";

const asking = (headers: Record<string, string> = {}) => new Request("https://example.test/docs", { headers });
const isAnonymous = (cookie: string, setting?: string) => RouteCacheVisitor.isAnonymous(asking({ cookie }), setting);

describe("RouteCacheVisitor", () => {
  test("takes a visitor with no cookie, the framework's own ones or a known tracking id as anonymous", () => {
    expect(RouteCacheVisitor.isAnonymous(asking())).toBe(true);
    for (const cookie of [
      "theme=dark",
      "akan-lang=ko",
      `${ScreenBreakpoint.cookie}=xl`,
      "path=/article/one; siteurl=https://example.test",
      "_ga=GA1.1.1; _ga_ABC123=GS1.1; _gid=1",
      "_fbp=fb.1; theme=light",
    ])
      expect(isAnonymous(cookie)).toBe(true);
  });

  test("takes any other cookie, or an Authorization header, as someone the server may know", () => {
    for (const cookie of ["jwt=1", "__Host-app-jwt=1", "_ga=1; session=1", "_gamma=1", "akan-lang-2=ko", "Theme=dark"])
      expect(isAnonymous(cookie)).toBe(false);
    expect(RouteCacheVisitor.isAnonymous(asking({ authorization: "Bearer 1" }))).toBe(false);
  });

  test("AKAN_ROUTE_CACHE_TRACKING_COOKIES adds to the list, replaces it, or empties it", () => {
    expect(isAnonymous("consent=1")).toBe(false);
    expect(isAnonymous("consent=1; _ga=1", "default, consent")).toBe(true);
    expect(isAnonymous("_ga=1", "consent")).toBe(false);
    expect(isAnonymous("_ga=1", "off")).toBe(false);
    expect(isAnonymous("theme=dark", "off")).toBe(true);
    expect(isAnonymous("session=1", "*")).toBe(false);
  });

  test("answers a known visitor from the shared pages only when told to", () => {
    expect(RouteCacheVisitor.sharesWithKnown(undefined)).toBe(false);
    expect(RouteCacheVisitor.sharesWithKnown("0")).toBe(false);
    expect(RouteCacheVisitor.sharesWithKnown(" 1 ")).toBe(true);
  });
});
