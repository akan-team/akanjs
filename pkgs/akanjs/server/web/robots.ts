import { getApiPrefix } from "akanjs/base";
import { type AkanI18nConfig, LocalePath, StoredFileUrl } from "akanjs/common";

const CLOSED_PAGES = ["/admin", "/manager", "/private"] as const;
//? What a page is drawn with: closed, a search engine sees it without style and its images are in no image search.
const PAGE_FILES = ["/_akan/client/", "/_akan/styles/", "/_akan/fonts/", "/_akan/dict/", "/_akan/image"] as const;

export interface DefaultRobotsOptions {
  i18n: AkanI18nConfig;
  sitemapUrl?: string | null;
}

/** Whether the default `robots.txt` closes the page at `path`, which names no locale. */
export const isClosedToCrawlers = (path: string): boolean =>
  CLOSED_PAGES.some((closed) => path === closed || path.startsWith(`${closed}/`));

export function createDefaultRobotsTxt({ i18n, sitemapUrl }: DefaultRobotsOptions): string {
  const mounts = [...new Set(["", ...i18n.locales.map((locale) => LocalePath.segmentOf(locale, i18n))])];
  const pages = mounts.flatMap((mount) => CLOSED_PAGES.map((closed) => `${mount}${closed}`));
  const lines = [
    "User-agent: *",
    "Allow: /",
    //? An `og:image` that is an uploaded picture names this address, and a link preview obeys the file.
    ...[...PAGE_FILES, `${StoredFileUrl.prefix}/`].map((path) => `Allow: ${path}`),
    ...[getApiPrefix(), "/_akan"].map((path) => `Disallow: ${path}/`),
    ...pages.flatMap((path) => [`Disallow: ${path}$`, `Disallow: ${path}/`]),
    ...(sitemapUrl ? ["", `Sitemap: ${sitemapUrl}`] : []),
  ];
  return `${lines.join("\n")}\n`;
}
