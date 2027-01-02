import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { CsrOnlyPages } from "./csrOnlyPages";
import { LocaleWebProxy } from "./localeWebProxy";
import { WEB_PROXY_RESULT, type WebProxyResult } from "./types";

const envKeys = ["AKAN_PUBLIC_DEFAULT_LOCALE", "AKAN_PUBLIC_LOCALES", "AKAN_PUBLIC_LOCALE_PREFIX"] as const;
let savedEnv: Record<string, string | undefined> = {};

const setI18nEnv = (locales: string, localePrefix?: "always" | "as-needed") => {
  process.env.AKAN_PUBLIC_DEFAULT_LOCALE = "en";
  process.env.AKAN_PUBLIC_LOCALES = locales;
  if (localePrefix) process.env.AKAN_PUBLIC_LOCALE_PREFIX = localePrefix;
  else delete process.env.AKAN_PUBLIC_LOCALE_PREFIX;
};

beforeEach(() => {
  savedEnv = Object.fromEntries(envKeys.map((key) => [key, process.env[key]]));
});

afterEach(() => {
  for (const key of envKeys) {
    if (savedEnv[key] === undefined) delete process.env[key];
    else process.env[key] = savedEnv[key];
  }
});

const use = (url: string, headers: Record<string, string> = {}) =>
  new LocaleWebProxy().use(new Request(url, { headers }) as unknown as Bun.BunRequest);

const isProxyResult = (value: unknown): value is WebProxyResult =>
  Boolean(value && typeof value === "object" && WEB_PROXY_RESULT in value);

const forwarded = (value: unknown) => {
  if (!isProxyResult(value)) throw new Error(`expected a proxy result, got ${String(value)}`);
  const headers = new Headers(value.request?.headers);
  const url = value.type === "rewrite" ? new URL(value.url) : null;
  return {
    type: value.type,
    url: url ? `${url.pathname}${url.search}` : null,
    locale: headers.get("x-locale"),
    path: headers.get("x-path"),
  };
};

const redirectOf = (value: unknown) => {
  if (!(value instanceof Response)) throw new Error(`expected a redirect, got ${String(value)}`);
  return { status: value.status, location: value.headers.get("location") };
};

describe("LocaleWebProxy", () => {
  describe('localePrefix "always"', () => {
    beforeEach(() => setI18nEnv("en,ko"));

    test("redirects an unprefixed page by Accept-Language", () => {
      expect(redirectOf(use("http://site.test/pokemon/deoxys?x=1", { "accept-language": "ko-KR,ko;q=0.9" }))).toEqual({
        status: 307,
        location: "http://site.test/ko/pokemon/deoxys?x=1",
      });
      expect(redirectOf(use("http://site.test/"))).toEqual({ status: 307, location: "http://site.test/en/" });
    });

    test("redirects a reader of Chinese to the script they read, under the names an app gives the two", () => {
      setI18nEnv("en,zhChs,zhCht");
      const asked = (languages: string) =>
        redirectOf(use("http://site.test/", { "accept-language": languages })).location;
      expect(asked("zh-CN,zh;q=0.9,en;q=0.8")).toBe("http://site.test/zhChs/");
      expect(asked("zh-TW,zh;q=0.9,en-US;q=0.8,en;q=0.7")).toBe("http://site.test/zhCht/");
      expect(asked("fr-FR,fr;q=0.9,en;q=0.8,zh;q=0.1")).toBe("http://site.test/en/");
    });

    test("redirects an unprefixed page to the language setLang kept, over Accept-Language, unless the app dropped it", () => {
      const korean = { "accept-language": "ko-KR,ko;q=0.9" };
      expect(redirectOf(use("http://site.test/", { ...korean, cookie: "theme=dark; akan-lang=en" }))).toEqual({
        status: 307,
        location: "http://site.test/en/",
      });
      expect(redirectOf(use("http://site.test/", { ...korean, cookie: "akan-lang=ja" }))).toEqual({
        status: 307,
        location: "http://site.test/ko/",
      });
      expect(forwarded(use("http://site.test/ko/pokemon", { cookie: "akan-lang=en" }))).toMatchObject({ locale: "ko" });
    });

    test("sends the kept language back for another year, and keeps none a person has not chosen", () => {
      const sent = (cookie?: string) => {
        const answer = use("http://site.test/", { "accept-language": "ko", ...(cookie ? { cookie } : {}) });
        return (answer as unknown as Response).headers.getSetCookie();
      };
      expect(sent("akan-lang=en")).toEqual(["akan-lang=en; path=/; max-age=31536000; SameSite=Lax"]);
      expect([sent(), sent("akan-lang=ja")]).toEqual([[], []]);
    });

    test("hands a prefixed page on with its locale and the path after it, the default locale included", () => {
      expect(forwarded(use("http://site.test/ko/pokemon/deoxys"))).toEqual({
        type: "next",
        url: null,
        locale: "ko",
        path: "/pokemon/deoxys",
      });
      expect(forwarded(use("http://site.test/en"))).toEqual({ type: "next", url: null, locale: "en", path: "/" });
    });
  });

  describe('localePrefix "as-needed"', () => {
    beforeEach(() => setI18nEnv("en,ko", "as-needed"));

    test("serves an unprefixed page as the default locale whatever the Accept-Language, routed under its segment", () => {
      expect(forwarded(use("http://site.test/pokemon/deoxys?x=1", { "accept-language": "ko" }))).toEqual({
        type: "rewrite",
        url: "/en/pokemon/deoxys?x=1",
        locale: "en",
        path: "/pokemon/deoxys",
      });
      expect(forwarded(use("http://site.test/"))).toEqual({ type: "rewrite", url: "/en/", locale: "en", path: "/" });
    });

    test("keeps another locale's prefix", () => {
      expect(forwarded(use("http://site.test/ko/pokemon/deoxys"))).toEqual({
        type: "next",
        url: null,
        locale: "ko",
        path: "/pokemon/deoxys",
      });
    });

    test("sends the default locale's prefixed URL to its unprefixed one for good", () => {
      expect(redirectOf(use("http://site.test/en/pokemon/deoxys?x=1"))).toEqual({
        status: 308,
        location: "http://site.test/pokemon/deoxys?x=1",
      });
      expect(redirectOf(use("http://site.test/en"))).toEqual({ status: 308, location: "http://site.test/" });
      expect((use("http://site.test/en") as Response).headers.get("cache-control")).toBe("max-age=86400");
    });

    test("keeps the move on its own host when the rest of the path starts with another slash", () => {
      expect(redirectOf(use("http://site.test/en//evil.test/x?a=1"))).toEqual({
        status: 308,
        location: "http://site.test//evil.test/x?a=1",
      });
      expect(redirectOf(use("http://site.test//evil.test/x?csr=true"))).toEqual({
        status: 307,
        location: "http://site.test/en//evil.test/x?csr=true",
      });
    });

    test("on a server that answers every page with the CSR document, keeps each page on its prefixed URL", () => {
      CsrOnlyPages.on = true;
      try {
        expect(forwarded(use("http://site.test/en/pokemon"))).toEqual({
          type: "next",
          url: null,
          locale: "en",
          path: "/pokemon",
        });
        expect(redirectOf(use("http://site.test/pokemon?a=1"))).toEqual({
          status: 307,
          location: "http://site.test/en/pokemon?a=1",
        });
        expect(redirectOf(use("http://site.test/"))).toEqual({ status: 307, location: "http://site.test/en/" });
      } finally {
        CsrOnlyPages.on = false;
      }
    });

    test("keeps a CSR boot on the prefixed URL its route table matches", () => {
      expect(forwarded(use("http://site.test/en/pokemon?csr=true"))).toEqual({
        type: "next",
        url: null,
        locale: "en",
        path: "/pokemon",
      });
      expect(redirectOf(use("http://site.test/pokemon?csr=true&akanMobileTarget=preview"))).toEqual({
        status: 307,
        location: "http://site.test/en/pokemon?csr=true&akanMobileTarget=preview",
      });
    });

    test("routes no API request under a locale", () => {
      expect(forwarded(use("http://site.test/api/pokemon"))).toMatchObject({ type: "next", url: null, locale: "en" });
    });

    test("serves a single-locale app with no prefix at all", () => {
      setI18nEnv("en", "as-needed");
      expect(forwarded(use("http://site.test/types"))).toMatchObject({ type: "rewrite", url: "/en/types" });
      expect(redirectOf(use("http://site.test/en/types"))).toEqual({
        status: 308,
        location: "http://site.test/types",
      });
    });
  });
});
