import { beforeAll, describe, expect, test } from "bun:test";
import { setTestEnv } from "../testHelpers.fixture";

let isActiveHref: typeof import("./activePath").isActiveHref;

beforeAll(async () => {
  setTestEnv("activepathtest");
  ({ isActiveHref } = await import("./activePath"));
});

describe("isActiveHref", () => {
  test("strips the locale and the basePath from both sides before comparing", () => {
    const at = (pathname: string, href: string, extra: { exact?: boolean; match?: string[] } = {}) =>
      isActiveHref({ pathname, href, lang: "en", prefix: "office", ...extra });

    expect(at("/en/office/org/1/project/9", "/org/1/project")).toBe(true);
    expect(at("/en/org/1/project", "/org/1/project")).toBe(true);
    expect(at("/en/office/org/1/project", "/en/office/org/1/project", { exact: true })).toBe(true);
    expect(at("/en/office/org/1/project/9", "/org/1/project", { exact: true })).toBe(false);
    expect(at("/en/office/officers", "/officers")).toBe(true);
    expect(at("/en/office/officers/7", "/officers")).toBe(true);
    expect(at("/en/office/org", "/officers")).toBe(false);
  });

  test("matches by segment, keeps the root exact, and lights up under an extra prefix", () => {
    const at = (pathname: string, href: string, match?: string[]) =>
      isActiveHref({ pathname, href, lang: "en", prefix: "", match });

    expect(at("/en/organization", "/org")).toBe(false);
    expect(at("/en/settings", "/")).toBe(false);
    expect(at("/en", "/")).toBe(true);
    expect(at("/en/org/1/ticket/3", "/org/1/project", ["/org/1/ticket"])).toBe(true);
  });

  test("lights a link written in Korean or with a space at the address the browser made of it", () => {
    const at = (pathname: string, href: string) => isActiveHref({ pathname, href, lang: "ko", prefix: "" });

    expect(at("/ko/%EC%86%8C%EA%B0%9C", "/소개")).toBe(true);
    expect(at("/ko/%ec%86%8c%ea%b0%9c/team", "/소개")).toBe(true);
    expect(at("/ko/about%20us", "/about us")).toBe(true);
    expect(at("/ko/50%25", "/50%")).toBe(true);
    expect(at("/ko/%EC%86%8C%EA%B0%9C", "/한글")).toBe(false);
  });

  test('matches an unprefixed default-locale pathname under "as-needed" as it does a prefixed one', () => {
    const at = (pathname: string, href: string, lang = "en", exact = false) =>
      isActiveHref({ pathname, href, lang, prefix: "", exact });
    process.env.AKAN_PUBLIC_LOCALE_PREFIX = "as-needed";
    try {
      expect(at("/pokemon/deoxys", "/pokemon")).toBe(true);
      expect(at("/pokemon/deoxys", "/pokemon/deoxys", "en", true)).toBe(true);
      expect(at("/pokemon", "/types")).toBe(false);
      expect(at("/", "/")).toBe(true);
      expect(at("/types", "/")).toBe(false);
      expect(at("/ko/pokemon/deoxys", "/pokemon", "ko")).toBe(true);
    } finally {
      delete process.env.AKAN_PUBLIC_LOCALE_PREFIX;
    }
  });
});
