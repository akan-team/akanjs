import { describe, expect, test } from "bun:test";
import { DEFAULT_AKAN_I18N } from "akanjs/common";
import { DictionaryRegistry } from "akanjs/dictionary";
import { frameworkLanguages } from "../../common/frameworkText";
import { systemPageTexts } from "../shared/systemPage.dictionary";
import {
  createSubRouteIndexResponse,
  createSystemPageFallbackText,
  createSystemPageHeaders,
  createSystemPageResponse,
  getSystemPageHomeHref,
} from "./systemPages";

describe("system pages", () => {
  test("renders a pretty not-found page with no-store headers", async () => {
    const response = await createSystemPageResponse({
      kind: "not-found",
      pathname: "/ko/akanjs/missing",
      homeHref: "/ko/akanjs",
      lang: "ko",
      stylesheetHref: "/_akan/styles/akanjs.css",
    });
    const html = await response.text();

    expect(response.status).toBe(404);
    expect(response.headers.get("Content-Type")).toBe("text/html; charset=utf-8");
    expect(response.headers.get("Cache-Control")).toBe("no-store");
    expect(html).toContain('<html lang="ko">');
    expect(html).toContain("<title>404 - 페이지를 찾을 수 없습니다</title>");
    expect(html).toContain("이 주소에는 페이지가 없습니다.");
    expect(html).not.toMatch(/Page not found|flight path|Go home|Try again|Requested path/);
    expect(html).toContain("/ko/akanjs/missing");
    expect(html).toContain('href="/ko/akanjs"');
    expect(html).toContain('href="/_akan/styles/akanjs.css"');
    expect(html).toContain('name="robots"');
    expect(html).toContain("noindex");
  });

  test("has its texts in every language the framework's own dictionary has, and English for any other", async () => {
    const languages = DictionaryRegistry.getModules().base?.languages;
    expect([...frameworkLanguages] as string[]).toEqual(languages ?? []);
    for (const texts of Object.values(systemPageTexts)) {
      expect(texts).toHaveLength(languages?.length ?? 0);
      expect(texts.every(Boolean)).toBe(true);
    }
    for (const [lang, title] of [
      ["en", "404 - Page not found"],
      ["ko", "404 - 페이지를 찾을 수 없습니다"],
      ["ja", "404 - Page not found"],
    ])
      for (const kind of ["not-found", "error"] as const) {
        const html = await (
          await createSystemPageResponse({ kind, pathname: `/${lang}/x`, homeHref: `/${lang}`, lang })
        ).text();
        if (kind === "not-found") expect(html).toContain(`<title>${title}</title>`);
        expect(/[가-힣]/.test(html)).toBe(lang === "ko");
      }
  });

  test("takes every color from the app's tokens", async () => {
    const html = await (await createSystemPageResponse({ kind: "not-found", pathname: "/x", homeHref: "/en" })).text();
    const [root = "", ...rules] = (/<style data-akan-system-page="true">([\s\S]*?)<\/style>/.exec(html)?.[1] ?? "")
      .trim()
      .split("\n");
    const colors = root.match(/--akan-[\w-]+: [^;]+/g) ?? [];
    expect(colors.length).toBeGreaterThan(5);
    for (const color of colors) expect(color).toMatch(/^--akan-([\w-]+): var\(--\1, #[0-9a-f]{6}\)$/);
    expect(rules.join("\n")).not.toMatch(/#[0-9a-f]{3,8}\b|rgba\(255|color-scheme/i);
  });

  test("keeps server error details dev-only", async () => {
    const error = new Error("database password leaked in stack");
    const productionResponse = await createSystemPageResponse({
      kind: "error",
      pathname: "/en/broken",
      homeHref: "/en",
      showDetails: false,
      error,
    });
    const devResponse = await createSystemPageResponse({
      kind: "error",
      pathname: "/en/broken",
      homeHref: "/en",
      showDetails: true,
      error,
    });

    expect(productionResponse.status).toBe(500);
    expect(await productionResponse.text()).not.toContain("database password leaked in stack");
    expect(await devResponse.text()).toContain("database password leaked in stack");
  });

  test("returns HEAD metadata without a body", async () => {
    const response = await createSystemPageResponse({
      kind: "not-found",
      method: "HEAD",
      pathname: "/en/missing",
      homeHref: "/en",
    });

    expect(response.status).toBe(404);
    expect(response.headers.get("Cache-Control")).toBe("no-store");
    expect(await response.text()).toBe("");
  });

  test("builds locale and base-path aware home links", () => {
    expect(
      getSystemPageHomeHref({
        pathname: "/ko/akanjs/docs/missing",
        i18n: DEFAULT_AKAN_I18N,
        basePaths: ["akanjs", "soft"],
      }),
    ).toBe("/ko/akanjs");
    expect(
      getSystemPageHomeHref({
        pathname: "/unknown/missing",
        i18n: DEFAULT_AKAN_I18N,
        basePaths: ["akanjs", "soft"],
        headerBasePath: "soft",
      }),
    ).toBe("/en/soft");
  });

  test('points the default locale\'s home link at its unprefixed URL under localePrefix "as-needed"', () => {
    const i18n = { ...DEFAULT_AKAN_I18N, localePrefix: "as-needed" as const };
    expect(getSystemPageHomeHref({ pathname: "/en/missing", i18n })).toBe("/");
    expect(getSystemPageHomeHref({ pathname: "/en/akanjs/missing", i18n, basePaths: ["akanjs"] })).toBe("/akanjs");
    expect(getSystemPageHomeHref({ pathname: "/ko/missing", i18n })).toBe("/ko");
  });

  test("lists every basePath as a locale-aware link on the sub route index", async () => {
    const response = await createSubRouteIndexResponse({
      locale: "ko",
      basePaths: ["akanjs", "soft"],
      subRoutes: { soft: ["soft.example.test"] },
    });
    const html = await response.text();

    expect(response.status).toBe(200);
    expect(response.headers.get("Content-Type")).toBe("text/html; charset=utf-8");
    expect(html).toContain('href="/ko/akanjs"');
    expect(html).toContain('href="/ko/soft"');
    expect(html).toContain("soft.example.test");
    expect(html).toContain("noindex");
  });

  test("provides final fallback text and no-store headers", () => {
    const headers = createSystemPageHeaders();

    expect(createSystemPageFallbackText("error")).toBe("500 Server error");
    expect(createSystemPageFallbackText("error", "ko")).toBe("500 서버 오류");
    expect(headers.get("Content-Type")).toBe("text/html; charset=utf-8");
    expect(headers.get("Cache-Control")).toBe("no-store");
  });

  test("refuses framing by another origin and type sniffing", async () => {
    const response = await createSystemPageResponse({ kind: "not-found", pathname: "/en/missing", homeHref: "/en" });

    expect(response.headers.get("X-Content-Type-Options")).toBe("nosniff");
    expect(response.headers.get("X-Frame-Options")).toBe("SAMEORIGIN");
    expect(response.headers.get("Content-Security-Policy")).toContain("frame-ancestors 'self'");
  });

  test("keeps the retry link on the same origin whatever the requested path starts with", async () => {
    for (const pathname of ["//example.com/x", "/\\example.com/x", "\\\\example.com/x", "/\t/example.com/x"]) {
      const html = await (await createSystemPageResponse({ kind: "not-found", pathname, homeHref: "/en" })).text();
      expect(html).toContain('href="/example.com/x"');
      expect(html).not.toMatch(/href="[\\/]{2}/);
    }
  });

  test("keeps RSC worker system-page helpers free of react-dom/server", async () => {
    const result = await Bun.build({
      entrypoints: [`${import.meta.dir}/../worker/rscWorker.tsx`],
      target: "bun",
      conditions: ["react-server"],
    });

    expect(result.success).toBe(true);
    const output = (await Promise.all(result.outputs.map((artifact) => artifact.text()))).join("\n");
    expect(output).not.toContain("react-dom/server");
  });
});
