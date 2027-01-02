import { type AkanI18nConfig, LocaleTag, trimSlashes, trimTrailingSlashes } from "akanjs/common";
import { encodeRouteSegment } from "../../common/routeConvention";
import type { RouteSeedEntry } from "../artifact";
import { localeAlternatePaths } from "../shared/localeAlternates";
import { isClosedToCrawlers } from "./robots";

/** @internal */
export interface DefaultSitemapOptions {
  origin: string;
  basePath?: string | null;
  entries: RouteSeedEntry[];
  i18n: AkanI18nConfig;
}

export interface SitemapUrl {
  url: string;
  /** The page's address in each language, by `hreflang`. */
  alternates?: Record<string, string>;
}

/** @internal */
export function createSitemapXml(urls: (string | SitemapUrl)[]): string {
  const byUrl = new Map(urls.map((entry) => (typeof entry === "string" ? [entry, {}] : [entry.url, entry.alternates])));
  const lines = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:xhtml="http://www.w3.org/1999/xhtml">',
    ...[...byUrl]
      .sort(([a], [b]) => (a < b ? -1 : 1))
      .flatMap(([url, alternates = {}]) => [
        "  <url>",
        `    <loc>${escapeXml(url)}</loc>`,
        ...Object.entries(alternates).map(
          ([lang, href]) => `    <xhtml:link rel="alternate" hreflang="${escapeXml(lang)}" href="${escapeXml(href)}"/>`,
        ),
        "  </url>",
      ]),
    "</urlset>",
  ];
  return `${lines.join("\n")}\n`;
}

/** @internal */
export function createDefaultSitemapXml(options: DefaultSitemapOptions): string {
  return createSitemapXml(defaultSitemapOf(options));
}

/** @internal */
export function createDefaultSitemapUrls(options: DefaultSitemapOptions): string[] {
  return defaultSitemapOf(options).map(({ url }) => url);
}

function defaultSitemapOf({ origin, basePath, entries, i18n }: DefaultSitemapOptions): SitemapUrl[] {
  const normalizedOrigin = trimTrailingSlashes(origin);
  const normalizedBasePath = normalizeSegment(basePath ?? "");
  return entries.flatMap((entry) => {
    const path = staticPathOf(entry.pattern, normalizedBasePath);
    if (path === null || isClosedToCrawlers(path)) return [];
    const alternates = Object.fromEntries(
      Object.entries(localeAlternatePaths(path, i18n)).map(([lang, href]) => [lang, `${normalizedOrigin}${href}`]),
    );
    return i18n.locales.map((locale) => ({ url: alternates[LocaleTag.of(locale)] as string, alternates }));
  });
}

/** @internal */
export function getSitemapBasePath(
  pathname: string,
  basePaths: readonly string[],
  headerBasePath?: string | null,
): string | null | undefined {
  const normalized = normalizePathname(pathname);
  if (basePaths.length === 0) return normalized === "/sitemap.xml" ? null : undefined;
  if (normalized !== "/sitemap.xml") return undefined;
  const normalizedHeaderBasePath = normalizeSegment(headerBasePath ?? "");
  return basePaths.map(normalizeSegment).includes(normalizedHeaderBasePath) ? normalizedHeaderBasePath : undefined;
}

function staticPathOf(pattern: string, basePath: string): string | null {
  const [lang, ...segments] = pattern.split("/").filter(Boolean);
  if (lang !== ":lang" || segments.some((segment) => segment.startsWith(":"))) return null;
  if (basePath && segments[0] !== basePath) return null;
  return `/${(basePath ? segments.slice(1) : segments).map(encodeRouteSegment).join("/")}`;
}

function normalizePathname(pathname: string): string {
  const trimmed = trimTrailingSlashes(pathname.trim());
  return trimmed ? `/${trimmed.replace(/^\/+/, "")}` : "/";
}

function normalizeSegment(value: string): string {
  return trimSlashes(value.trim());
}

function escapeXml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}
