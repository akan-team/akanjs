import { describe, expect, test } from "bun:test";

import {
  assertUniqueRoutePatterns,
  compareRouteSpecificity,
  encodeRoutePath,
  encodeRouteSegment,
  getRouteExports,
  isRouteSourceFile,
  isSameRouteSegment,
  matchParts,
  matchRoutePattern,
  matchRoutePrefix,
  parseRouteModuleKey,
  RESERVED_ROUTE_CONFIG_EXPORTS,
  routeParts,
  validatePageSourceFile,
  validateSubRoutePageKey,
} from "./routeConvention";

describe("route convention", () => {
  test("parses leaf, index, layout, route groups, and dynamic segments", () => {
    expect(parseRouteModuleKey("./akanjs.tsx")).toMatchObject({
      kind: "page",
      routeSegments: ["[lang]", "akanjs"],
      sourceRouteSegments: ["akanjs"],
      pattern: "/:lang/akanjs",
    });
    expect(parseRouteModuleKey("./(user)/cluster/[clusterId]/_index.tsx")).toMatchObject({
      kind: "page",
      routeSegments: ["[lang]", "(user)", "cluster", "[clusterId]"],
      sourceRouteSegments: ["(user)", "cluster", "[clusterId]"],
      pattern: "/:lang/cluster/:clusterId",
    });
    expect(parseRouteModuleKey("./akanjs/_layout.tsx")).toMatchObject({
      kind: "layout",
      routeSegments: ["[lang]", "akanjs"],
      sourceRouteSegments: ["akanjs"],
      pattern: "/:lang/akanjs",
    });
    expect(parseRouteModuleKey("./_layout.tsx")).toMatchObject({
      kind: "layout",
      routeSegments: ["[lang]"],
      sourceRouteSegments: [],
      pattern: "/:lang",
    });
    expect(parseRouteModuleKey("./akan/__root_layout.tsx")).toMatchObject({
      kind: "layout",
      routeSegments: ["[lang]", "akan"],
      sourceRouteSegments: ["akan"],
      pattern: "/:lang/akan",
      isInternalRootLayout: true,
    });
  });

  test("parses _overrides.tsx as an override module attached to its directory node", () => {
    expect(parseRouteModuleKey("./_overrides.tsx")).toMatchObject({
      kind: "overrides",
      routeSegments: ["[lang]"],
      sourceRouteSegments: [],
      pattern: "/:lang",
    });
    expect(parseRouteModuleKey("./(admin)/dashboard/_overrides.tsx")).toMatchObject({
      kind: "overrides",
      routeSegments: ["[lang]", "(admin)", "dashboard"],
      sourceRouteSegments: ["(admin)", "dashboard"],
      pattern: "/:lang/dashboard",
    });
    expect(isRouteSourceFile("(admin)/dashboard/_overrides.tsx")).toBe(true);
    expect(validatePageSourceFile("(admin)/dashboard/_overrides.tsx")).toBe(true);
  });

  test("rejects unsupported reserved and catch-all route files", () => {
    expect(() => parseRouteModuleKey("./_helper.ts")).toThrow("unsupported reserved route file");
    expect(() => parseRouteModuleKey("./[lang]/foo.tsx")).toThrow("Akan.js injects `[lang]` automatically");
    expect(() => parseRouteModuleKey("./[...slug].tsx")).toThrow("catch-all routes are not supported");
    expect(() => parseRouteModuleKey("./[[...slug]].tsx")).toThrow("catch-all routes are not supported");
  });

  test("detects leaf pages as route source files", () => {
    expect(isRouteSourceFile("docs/intro/quickstart.tsx")).toBe(true);
    expect(isRouteSourceFile("(docs)/docs/intro/[slug].tsx")).toBe(true);
    expect(isRouteSourceFile("docs/intro/_index.tsx")).toBe(true);
    expect(isRouteSourceFile("docs/intro/_layout.tsx")).toBe(true);
    expect(isRouteSourceFile("docs/intro/_helper.tsx")).toBe(false);
    expect(isRouteSourceFile("docs/[...slug].tsx")).toBe(false);
  });

  test("validates page source file conventions", () => {
    for (const file of [
      "docs/intro/_index.tsx",
      "docs/intro/_layout.tsx",
      "docs/intro/foo.tsx",
      "docs/intro/[id].tsx",
      "robots.txt.tsx",
    ]) {
      expect(validatePageSourceFile(file)).toBe(true);
    }
    expect(validatePageSourceFile("docs/intro/style.css")).toBe(false);
    expect(() => validatePageSourceFile("docs/intro/logic.ts")).toThrow("must use .tsx");
    expect(() => validatePageSourceFile("docs/intro/Component.tsx")).toThrow("uppercase letter");
    expect(() => validatePageSourceFile("docs/intro/_Component.tsx")).toThrow("reserved route files");
    expect(() => validatePageSourceFile("docs/intro/_helper.tsx")).toThrow("reserved route files");
  });

  test("removed special route leaves use implicit locale", () => {
    for (const leaf of ["robots.txt", "opengraph-image", "manifest.json"]) {
      expect(parseRouteModuleKey(`./${leaf}.tsx`)).toMatchObject({
        kind: "page",
        routeSegments: ["[lang]", leaf],
        pattern: `/:lang/${leaf}`,
      });
    }
  });

  test("detects route conflicts", () => {
    expect(() =>
      assertUniqueRoutePatterns([
        { key: "./foo.tsx", pattern: "/foo" },
        { key: "./foo/_index.tsx", pattern: "/foo" },
      ]),
    ).toThrow("route conflict");
  });

  test("validates subRoute page keys when basePaths are configured", () => {
    expect(() => validateSubRoutePageKey("./_layout.tsx", [])).not.toThrow();
    expect(() => validateSubRoutePageKey("./foo.tsx", [])).not.toThrow();
    expect(() => validateSubRoutePageKey("./akanjs/_index.tsx", ["akanjs", "soft"])).not.toThrow();
    expect(() => validateSubRoutePageKey("./soft/(tab)/_layout.tsx", ["akanjs", "soft"])).not.toThrow();

    for (const key of ["./_layout.tsx", "./_index.tsx", "./foo.tsx", "./robots.txt.tsx", "./admin/_index.tsx"]) {
      expect(() => validateSubRoutePageKey(key, ["akanjs", "soft"], { appName: "akan" })).toThrow(
        'app "akan" uses subRoutes (akanjs, soft)',
      );
    }
  });

  test("allows every root-layout config export the framework honors", () => {
    const rootLayout = getRouteExports("layout", { rootLayout: true });
    for (const name of ["wsConnect", "reconnect", "theme", "fonts", "manifest", "layoutStyle"]) {
      expect(rootLayout.has(name)).toBe(true);
      expect(RESERVED_ROUTE_CONFIG_EXPORTS.has(name)).toBe(true);
    }
    expect(getRouteExports("layout").has("wsConnect")).toBe(false);
    expect(getRouteExports("page").has("wsConnect")).toBe(false);
  });

  test("keeps page exports a subset of layout exports, and layout of root layout", () => {
    const page = getRouteExports("page");
    const layout = getRouteExports("layout");
    const rootLayout = getRouteExports("layout", { rootLayout: true });
    for (const name of page) expect(layout.has(name)).toBe(true);
    for (const name of layout) expect(rootLayout.has(name)).toBe(true);
    expect([...RESERVED_ROUTE_CONFIG_EXPORTS].every((name) => !/^[A-Z]/.test(name))).toBe(true);
    expect(RESERVED_ROUTE_CONFIG_EXPORTS.has("default")).toBe(false);
  });

  test("matches and sorts route patterns by specificity", () => {
    expect(matchRoutePattern("/:lang/cluster/:clusterId", "/ko/cluster/abc")).toEqual({
      lang: "ko",
      clusterId: "abc",
    });
    expect(["/:lang/:id", "/:lang/new"].sort(compareRouteSpecificity)).toEqual(["/:lang/new", "/:lang/:id"]);
  });

  test("matchParts matches the pattern's parts against the path's leading parts, decoding each param", () => {
    expect(routeParts("/ko//cluster/")).toEqual(["ko", "cluster"]);
    expect(matchParts([":lang", "cluster"], ["ko", "cluster"])).toEqual({ lang: "ko" });
    expect(matchParts([":lang", "cluster"], ["ko", "cluster", "extra"])).toEqual({ lang: "ko" });
    expect(matchParts([":lang", "cluster"], ["ko"])).toBeNull();
    expect(matchParts([":lang", "cluster"], ["ko", "other"])).toBeNull();
    expect(matchParts([":name"], ["a%20b"])).toEqual({ name: "a b" });
    expect(matchParts([":name"], ["a%20b"], (value) => value)).toEqual({ name: "a%20b" });
    expect(matchParts([], [])).toEqual({});
  });

  test("a segment whose escapes are no text matches no param, and a pattern that stops short of it still matches", () => {
    for (const broken of ["%E0%A4%A", "%ED%99", "%C3%28", "%FF"]) {
      expect(matchParts([":name"], [broken])).toBeNull();
      expect(matchRoutePattern("/:lang/user/:id", `/ko/user/${broken}`)).toBeNull();
      expect(matchRoutePrefix("/:lang/user/:id", `/ko/user/${broken}/posts`)).toBeNull();
      expect(matchRoutePrefix("/:lang/user", `/ko/user/${broken}`)).toEqual({ lang: "ko" });
    }
  });

  test("a percent sign that starts no escape is itself, as a query reads it", () => {
    for (const [written, name] of Object.entries({ "%": "%", "50%": "50%", "50%%20off": "50% off", "%zz": "%zz" })) {
      expect(matchRoutePattern("/:lang/tag/:name", `/ko/tag/${written}`)).toEqual({ lang: "ko", name });
      expect(new URLSearchParams(`name=${written}`).get("name")).toBe(name);
    }
  });

  test("an exact match needs as many parts as the pattern, a prefix match at least as many", () => {
    expect(matchRoutePattern("/:lang/blog", "/ko/blog/post")).toBeNull();
    expect(matchRoutePrefix("/:lang/blog", "/ko/blog/post")).toEqual({ lang: "ko" });
    expect(matchRoutePrefix("/:lang/blog", "/ko")).toBeNull();
  });

  test("a page named in any script, or with a space, matches the address a browser sends for it", () => {
    for (const name of ["소개", "about us", "日本", "crème brûlée", "🙂", "100%", "a|b", "what?", "tag#1", "c++"]) {
      const sent = new URL(`/ko/${name.replace(/[?#]/g, encodeURIComponent)}`, "http://localhost").pathname;
      expect(matchRoutePattern(`/:lang/${name}`, sent)).toEqual({ lang: "ko" });
      expect(matchRoutePattern(`/:lang/${name}`, `/ko/${encodeRouteSegment(name)}`)).toEqual({ lang: "ko" });
      expect(matchRoutePrefix(`/:lang/${name}`, `${sent}/more`)).toEqual({ lang: "ko" });
    }
    expect(matchRoutePattern("/:lang/소개", "/ko/%ec%86%8c%ea%b0%9c")).toEqual({ lang: "ko" });
    expect(matchRoutePattern("/:lang/한글/:id", "/ko/%ED%95%9C%EA%B8%80/a%20b")).toEqual({ lang: "ko", id: "a b" });
    expect(matchRoutePattern("/:lang/소개", "/ko/%ED%95%9C%EA%B8%80")).toBeNull();
  });

  test("a file name macOS took apart into letters matches the address that holds it whole", () => {
    expect(matchRoutePattern(`/:lang/${"소개".normalize("NFD")}`, "/ko/%EC%86%8C%EA%B0%9C")).toEqual({ lang: "ko" });
  });

  test("a plain page name is compared undecoded, so an escaped address passes no proxy rule into it", () => {
    for (const requested of ["%61dmin", "%61%64%6d%69%6e", "admin%2F", "Admin"]) {
      expect(matchRoutePattern("/:lang/admin", `/ko/${requested}`)).toBeNull();
      expect(isSameRouteSegment("admin", requested)).toBe(false);
    }
    expect(matchRoutePattern("/:lang/about us", "/ko/%61bout%20us")).toBeNull();
  });

  test("a path's text and escapes come out in one spelling, and nothing in it throws", () => {
    expect(encodeRoutePath("/ko/소개/%ec%86%8c")).toBe("/ko/%EC%86%8C%EA%B0%9C/%EC%86%8C");
    expect(encodeRoutePath("/ko/50%/a b?c")).toBe("/ko/50%25/a%20b?c");
    expect(encodeRoutePath("/ko/🙂\ud83d")).toBe("/ko/%F0%9F%99%82\ud83d");
    expect(encodeRoutePath("/en/plain-page")).toBe("/en/plain-page");
  });

  test("a file whose name is already percent-encoded keeps its address", () => {
    expect(matchRoutePattern("/:lang/about%20us", "/ko/about%20us")).toEqual({ lang: "ko" });
  });
});
