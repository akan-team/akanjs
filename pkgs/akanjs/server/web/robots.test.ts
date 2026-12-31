import { afterEach, describe, expect, test } from "bun:test";
import type { AkanI18nConfig } from "akanjs/common";
import { createDefaultRobotsTxt, isClosedToCrawlers } from "./robots";

const i18n: AkanI18nConfig = { defaultLocale: "en", locales: ["en", "ko"], localePrefix: "always" };

//? RFC 9309: the longest rule that matches wins, `$` ends a path, and without one everything is allowed.
const isAllowed = (robots: string, path: string) => {
  const rules = [...robots.matchAll(/^(Allow|Disallow): (.+)$/gm)].map(([, verdict, rule = ""]) => ({
    allowed: verdict === "Allow",
    length: rule.length,
    matches: rule.endsWith("$") ? path === rule.slice(0, -1) : path.startsWith(rule),
  }));
  const longest = rules.filter((rule) => rule.matches).sort((a, b) => b.length - a.length)[0];
  return longest?.allowed ?? true;
};

afterEach(() => {
  delete process.env.AKAN_API_PREFIX;
});

describe("createDefaultRobotsTxt", () => {
  test("opens the site to every crawler, AI crawlers included, and closes the API and the admin pages", () => {
    const robots = createDefaultRobotsTxt({ i18n });

    expect(robots).toContain("User-agent: *\nAllow: /\n");
    expect(robots.match(/^User-agent: .*$/gm)).toEqual(["User-agent: *"]);
    for (const path of ["/api/user", "/_akan/app/info", "/admin", "/admin/users", "/manager", "/private/x"])
      expect(`${path} ${isAllowed(robots, path)}`).toBe(`${path} false`);
  });

  test("closes the admin pages where they are: under each locale, and by their own name alone", () => {
    const robots = createDefaultRobotsTxt({ i18n });
    for (const path of ["/en/admin", "/ko/admin/users", "/en/manager"])
      expect(`${path} ${isAllowed(robots, path)}`).toBe(`${path} false`);
    for (const path of ["/en", "/en/managers", "/en/private-lessons", "/administration", "/api-docs"])
      expect(`${path} ${isAllowed(robots, path)}`).toBe(`${path} true`);

    const asNeeded = createDefaultRobotsTxt({ i18n: { ...i18n, localePrefix: "as-needed" } });
    expect(asNeeded).not.toContain("/en/");
    expect(isAllowed(asNeeded, "/ko/admin")).toBe(false);
    expect(isAllowed(asNeeded, "/admin")).toBe(false);
  });

  test("lets a search engine read what a page is drawn with", () => {
    const robots = createDefaultRobotsTxt({ i18n });
    for (const path of ["/_akan/client/a.js", "/_akan/styles/a.css", "/_akan/fonts/a.woff2", "/_akan/image?url=x"])
      expect(`${path} ${isAllowed(robots, path)}`).toBe(`${path} true`);
  });

  test("lets a link preview read an uploaded picture, under the configured api prefix", () => {
    const picture = "/localFile/getBlob/article/cover/1.jpeg";
    expect(isAllowed(createDefaultRobotsTxt({ i18n }), `/api${picture}`)).toBe(true);
    expect(isAllowed(createDefaultRobotsTxt({ i18n }), "/api/localFile/other")).toBe(false);
    process.env.AKAN_API_PREFIX = "/backend";
    expect(isAllowed(createDefaultRobotsTxt({ i18n }), `/backend${picture}`)).toBe(true);
  });

  test("names the sitemap when there is one", () => {
    expect(createDefaultRobotsTxt({ i18n })).not.toContain("Sitemap:");
    expect(createDefaultRobotsTxt({ i18n, sitemapUrl: "https://example.com/sitemap.xml" })).toEndWith(
      "\n\nSitemap: https://example.com/sitemap.xml\n",
    );
  });

  test("blocks the configured api prefix rather than a literal /api", () => {
    process.env.AKAN_API_PREFIX = "/backend";
    const robots = createDefaultRobotsTxt({ i18n });
    expect(isAllowed(robots, "/backend/user")).toBe(false);
    expect(isAllowed(robots, "/api/user")).toBe(true);
  });

  test("says of a page what the file says of it", () => {
    for (const path of ["/admin", "/admin/users", "/private", "/", "/about", "/managers"])
      expect(isClosedToCrawlers(path)).toBe(!isAllowed(createDefaultRobotsTxt({ i18n }), path));
  });
});
