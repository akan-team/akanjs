import { afterAll, afterEach, beforeEach, describe, expect, spyOn, test } from "bun:test";
import { RouteClientCache } from "../artifact";
import type { BaseBuildArtifact } from "../buildArtifact";
import { defaultAkanImageConfig } from "../imageConfig";
import { ArtifactRouting } from "./artifactRouting";
import { FileNamePath } from "./fileNamePath";
import { WebRouteContext } from "./webRouteContext";

const envKeys = ["AKAN_PUBLIC_DEFAULT_LOCALE", "AKAN_PUBLIC_LOCALES", "AKAN_PUBLIC_LOCALE_PREFIX"] as const;
const saved = new Map<string, string | undefined>();
const readRouting = spyOn(ArtifactRouting, "read");
const hostsOf = (subRoutes: Record<string, string[]>) =>
  readRouting.mockReturnValue({ subRoutes, ignoredBasePaths: [], hosts: Object.values(subRoutes).flat() });

beforeEach(() => {
  for (const key of envKeys) saved.set(key, process.env[key]);
  process.env.AKAN_PUBLIC_DEFAULT_LOCALE = "en";
  process.env.AKAN_PUBLIC_LOCALES = "en,ko";
  delete process.env.AKAN_PUBLIC_LOCALE_PREFIX;
  hostsOf({});
});

afterEach(() => {
  for (const [key, value] of saved) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
});

afterAll(() => readRouting.mockRestore());

const entriesOf = (...patterns: string[]) => patterns.map((pattern) => ({ routeId: pattern, pattern, seeds: [] }));

const contextOf = (patterns: string[], subRoutes: Record<string, string[]> = {}) => {
  const artifact: BaseBuildArtifact = {
    rscClientUrl: "/_akan/rsc-client.js",
    vendorMap: {},
    pagesBundlePath: "/tmp/akan-test-pages.js",
    pagesBundleBuildId: 1,
    cssAssets: {},
    domains: [],
    subRoutes,
    basePaths: Object.keys(subRoutes),
    branches: [],
    i18n: { defaultLocale: "en", locales: ["en", "ko"] },
    imageConfig: defaultAkanImageConfig,
  };
  return new WebRouteContext({
    artifact,
    prodMode: true,
    renderState: { buildId: 0, cssAssets: {}, cssBytesByUrl: {}, dictionaryStamp: "" },
    subRoutes,
    seedIndex: { entries: entriesOf(...patterns), globalLayoutFiles: [] },
    routeCache: new RouteClientCache({ buildRoute: async () => Promise.reject(new Error("not built")) }),
    hub: () => null,
  });
};

const answersOf =
  (context: WebRouteContext) =>
  async (pathname: string, headers: Record<string, string> = {}): Promise<string> => {
    const url = new URL(pathname, "http://example.com");
    const req = new Request(url, { headers: { host: "example.com", ...headers } });
    const page = await new FileNamePath(context).pageOf(req, url);
    if (page instanceof Response) return `${page.status} ${page.headers.get("location") ?? ""}`.trim();
    return `${new URL(page.url).pathname} [${page.headers.get("x-locale") ?? "-"} ${page.headers.get("x-path") ?? "-"}]`;
  };

const navigation = { "sec-fetch-dest": "document", "accept-language": "ko" };
const patterns = ["/:lang", "/:lang/about", "/:lang/user/:name"];

describe("FileNamePath", () => {
  test("answers a name no file and no route has with a small 404, never the page its first segment would match", async () => {
    const answer = answersOf(contextOf(patterns));
    for (const pathname of [
      "/llms.txt",
      "/manifest.json",
      "/wp-login.php",
      "/apple-touch-icon.png",
      "/index.html",
      "/.env",
      "/en/.git/config",
      "/en/about.html",
      "/ko/missing.js",
      "/wp-content/user/x.php",
    ])
      expect(`${pathname} ${await answer(pathname)}`).toBe(`${pathname} 404`);
  });

  test("leaves every other path as it came", async () => {
    const answer = answersOf(contextOf(patterns));
    expect(await answer("/en/about")).toBe("/en/about [- -]");
    expect(await answer("/en/nope")).toBe("/en/nope [- -]");
  });

  test("gives a page whose address holds a dot the locale any other page gets", async () => {
    const answer = answersOf(contextOf(patterns));
    expect(await answer("/ko/user/jane.doe")).toBe("/ko/user/jane.doe [ko /user/jane.doe]");
    expect(await answer("/user/jane.doe", { "accept-language": "ko" })).toBe("307 http://example.com/ko/user/jane.doe");

    process.env.AKAN_PUBLIC_LOCALE_PREFIX = "as-needed";
    expect(await answer("/user/jane.doe")).toBe("/en/user/jane.doe [en /user/jane.doe]");
    expect(await answer("/en/user/jane.doe")).toBe("308 http://example.com/user/jane.doe");
    expect(await answer("/llms.txt")).toBe("404");
  });

  test("gives a page on a sub-route's host its base path", async () => {
    const subRoutes = { shop: ["shop.example.com"] };
    hostsOf(subRoutes);
    const answer = answersOf(contextOf(["/:lang/shop", "/:lang/shop/user/:name"], subRoutes));
    const host = { host: "shop.example.com" };
    expect(await answer("/en/user/jane.doe", host)).toBe("/en/shop/user/jane.doe [en /user/jane.doe]");
    expect(await answer("/en/shop/user/jane.doe", host)).toBe("308 http://shop.example.com/en/user/jane.doe");
    expect(await answer("/en/shop/user/jane.doe")).toBe("/en/shop/user/jane.doe [en /shop/user/jane.doe]");
    expect(await answer("/en/llms.txt", host)).toBe("404");
  });

  test("sends a person who opens such a name to the app's own not-found page, in their language", async () => {
    const answer = answersOf(contextOf(patterns));
    expect(await answer("/about.html", navigation)).toBe("307 http://example.com/ko/about.html");
    expect(await answer("/ko/about.html", navigation)).toBe("/ko/about.html [ko /about.html]");
    expect(await answer("/missing.png", { "sec-fetch-dest": "image" })).toBe("404");
  });
});
