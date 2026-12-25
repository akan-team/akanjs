import { realpathSync, statSync } from "node:fs";
import path from "node:path";
import type { App } from "@akanjs/devkit/command";
import type { AppRouteSource } from "@akanjs/devkit/executors";
import { type AkanLocalePrefix, matchRoutePattern, parseRouteModuleKey } from "akanjs/common";
import type { AppPreviewOptions } from "./appPreview";

interface I18nLike {
  defaultLocale: string;
  locales: readonly string[];
  localePrefix?: AkanLocalePrefix;
}

interface PathRuleOptions {
  csr: boolean;
  apiPrefix?: string;
  publicDir?: string | null;
  pages?: string[];
}

export class PreviewPlan {
  //? Not a configured target: `akanMobileTarget` only switches the page into its CSR boot, which is what is checked.
  static readonly csrTarget = "preview";
  static readonly #fullUrl = /^https?:\/\//i;

  static async planOf(
    app: Pick<App, "name" | "getConfig" | "cwdPath">,
    options: Pick<AppPreviewOptions, "paths" | "changed" | "csr">,
    changed: { paths: string[]; skipped: string[] },
    origin: string,
  ) {
    const typed = options.paths ?? [];
    if (options.changed && !changed.paths.length && !typed.length)
      throw new Error(
        `No page to open: ${changed.skipped.join("; ")}. Pass a concrete path, e.g. \`akan preview ${app.name} /memo/1\`.`,
      );
    const { i18n, api } = await app.getConfig();
    const { paths, asWritten, folded } = PreviewPlan.#plan(typed, i18n, {
      csr: !!options.csr,
      apiPrefix: api.prefix,
      publicDir: path.join(app.cwdPath, "public"),
      pages: changed.paths,
    });
    const dev = new URL(origin);
    const isDevServer = (url: URL) =>
      url.protocol === dev.protocol && url.port === dev.port && PreviewPlan.#isDevHost(url.hostname);
    const elsewhere = [...new Set(typed)].filter((raw) => PreviewPlan.#fullUrl.test(raw) && !isDevServer(new URL(raw)));
    const skipsBoot = asWritten;
    const notes = [
      ...(elsewhere.length
        ? [
            `${elsewhere.join(", ")} ${elsewhere.length === 1 ? "names another server: its path opens" : "name other servers: their paths open"} on ${origin}.`,
          ]
        : []),
      ...(options.csr && skipsBoot.length
        ? [
            `--csr does not apply to ${skipsBoot.join(", ")}: ${skipsBoot.length === 1 ? "it opens" : "they open"} without the CSR boot.`,
          ]
        : []),
      ...folded.map(({ raw, kept }) => `${raw} opens as ${kept}, which writes the same screenshot.`),
    ];
    return { paths, notes };
  }

  /** An unprefixed path answers with a redirect or a 503 where it does not name the default locale itself: under
   * `"always"`, and in a CSR boot, whose routes match on the locale segment. */
  static #plan(
    paths: string[],
    i18n: I18nLike,
    { csr, apiPrefix = "/api", publicDir = null, pages = [] }: PathRuleOptions,
  ) {
    const keepsUnprefixed = i18n.localePrefix === "as-needed" && !csr;
    const urlOf = (raw: string) => {
      const url = PreviewPlan.#fullUrl.test(raw) ? new URL(raw) : PreviewPlan.probeUrlOf("http://localhost", raw);
      url.pathname = url.pathname.replace(/^\/{2,}/, "/");
      return url;
    };
    const asPage = (url: URL) => {
      const [first] = url.pathname.split("/").filter(Boolean);
      if (!keepsUnprefixed && (!first || !i18n.locales.includes(first)))
        url.pathname = `/${i18n.defaultLocale}${url.pathname === "/" ? "/" : url.pathname}`;
      if (csr) {
        url.searchParams.set("csr", "true");
        url.searchParams.set("akanMobileTarget", PreviewPlan.csrTarget);
      }
      return `${url.pathname}${url.search}`;
    };
    const rows: { raw: string | null; path: string; asWritten: boolean }[] = (
      paths.length || pages.length ? paths : ["/"]
    ).map((raw) => {
      const url = urlOf(raw);
      const isPage =
        !PreviewPlan.#fullUrl.test(raw) && PreviewPlan.#isPagePath(url.pathname, i18n, { apiPrefix, publicDir });
      return { raw, path: isPage ? asPage(url) : `${url.pathname}${url.search}`, asWritten: !isPage };
    });
    for (const page of pages) rows.push({ raw: null, path: asPage(urlOf(page)), asWritten: false });
    const byScreenshot = new Map<string, (typeof rows)[number]>();
    const folded: { raw: string; kept: string }[] = [];
    for (const row of rows) {
      const name = PreviewPlan.screenshotName(row.path);
      const kept = byScreenshot.get(name);
      if (!kept) byScreenshot.set(name, row);
      else if (row.raw !== null && kept.path !== row.path) folded.push({ raw: row.raw, kept: kept.path });
    }
    const planned = [...byScreenshot.values()];
    return {
      paths: planned.map((row) => row.path),
      asWritten: planned.flatMap((row) => (row.asWritten && row.raw !== null ? [row.raw] : [])),
      folded,
    };
  }

  //? `akan start` binds ServerLimits.loopbackHost; a `*.localhost` name can be a sub-route host served at its basePath.
  static #isDevHost(hostname: string) {
    return ["localhost", "127.0.0.1", "0.0.0.0"].includes(hostname.replace(/\.$/, ""));
  }

  //? Joined as text, not resolved: `new URL("//host/x", origin)` is protocol-relative and leaves the dev server.
  static probeUrlOf(origin: string, pagePath: string) {
    return new URL(`${origin}${pagePath.startsWith("/") ? "" : "/"}${pagePath}`);
  }

  static readonly #serverFiles = new Set([
    "/favicon.ico",
    "/robots.txt",
    "/sitemap.xml",
    "/manifest.webmanifest",
    "/openapi.json",
    "/mcp",
  ]);

  //? The server routes these outside `/:lang` and the locale proxy skips them, so a locale prefix 404s them.
  static #isPagePath(
    pathname: string,
    i18n: I18nLike,
    { apiPrefix, publicDir }: { apiPrefix: string; publicDir: string | null },
  ) {
    const segments = pathname.split("/").filter(Boolean);
    const [first] = segments;
    if (first && i18n.locales.includes(first)) return true;
    const prefixes = ["/_akan", "/__csr", "/__rsc", "/.well-known", apiPrefix.replace(/\/+$/, "")].filter(Boolean);
    if (prefixes.some((prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`))) return false;
    //? Bun routes match exactly and the locale proxy skips only an extension, so it redirects `/openapi.json/`.
    if (pathname.endsWith("/")) return true;
    if (PreviewPlan.#serverFiles.has(pathname)) return false;
    if (segments.length === 2 && segments[1] === "manifest.webmanifest") return false;
    return !(publicDir && PreviewPlan.#isPublicFile(publicDir, pathname));
  }

  static #isPublicFile(publicDir: string, pathname: string) {
    try {
      const root = path.resolve(publicDir);
      const filePath = path.resolve(root, `.${decodeURIComponent(pathname)}`);
      return filePath.startsWith(`${root}${path.sep}`) && statSync(filePath).isFile();
    } catch {
      return false;
    }
  }

  static readonly changedPageLimit = 8;

  static changedPages(sources: AppRouteSource[], changedFiles: Iterable<string>, examples: string[] = []) {
    //? Real paths on both sides: a synced lib page is read through its symlink, and git names the lib's own file.
    const realOf = (file: string) => {
      try {
        return realpathSync(file);
      } catch {
        return file;
      }
    };
    const changed = new Set([...changedFiles].map(realOf));
    const routes = sources.map((source) => ({
      route: parseRouteModuleKey(source.key),
      touched: changed.has(realOf(source.absPath)),
    }));
    const layouts = routes
      .filter(({ route, touched }) => touched && route.kind === "layout")
      .map(({ route }) => route.routeSegments.join("/"));
    const reached: string[] = [];
    const skipped: string[] = [];
    let anyRoute = layouts.length > 0;
    for (const { route, touched } of routes) {
      if (route.kind !== "page") continue;
      anyRoute ||= touched;
      const segments = route.routeSegments;
      const reach = route.leaf === "_index" ? segments.length : segments.length - 1;
      const wrapped = layouts.some((layout) =>
        Array.from({ length: reach + 1 }, (_, idx) => segments.slice(0, idx).join("/")).includes(layout),
      );
      if (!touched && !wrapped) continue;
      const urlPath = route.pattern.replace(/^\/:lang/, "") || "/";
      const example = urlPath.includes("/:")
        ? examples.find((written) => matchRoutePattern(urlPath, written.split(/[?#]/, 1)[0] ?? ""))
        : urlPath;
      if (example) reached.push(example);
      else skipped.push(`${urlPath} needs a concrete path, typed or declared in preview.examples`);
    }
    if (!anyRoute) return { paths: ["/"], skipped };
    const paths = reached.sort((a, b) => a.localeCompare(b)).slice(0, PreviewPlan.changedPageLimit);
    if (reached.length > paths.length)
      skipped.push(`${reached.length - paths.length} more page(s) under a changed layout`);
    return { paths, skipped };
  }

  static screenshotName(pagePath: string) {
    const url = PreviewPlan.probeUrlOf("http://localhost", pagePath);
    const slugOf = (text: string) => text.replace(/[^\w-]/g, "_");
    const hashOf = (text: string) => Bun.hash(text).toString(36).slice(0, 6);
    const pathname = url.pathname.replace(/(.)\/+$/, "$1");
    const plain = pathname.split("/").filter(Boolean).join("-");
    //? Lower case only: on a case-insensitive disk, macOS's default, `/A` and `/a` would write one file.
    const isPlain = /^(\/[a-z0-9]+)*$/.test(pathname) && plain.length <= 80;
    const page = !plain ? "_index" : isPlain ? plain : `${slugOf(plain).slice(0, 80)}_${hashOf(pathname)}`;
    const boot = ["csr=true", `akanMobileTarget=${PreviewPlan.csrTarget}`];
    const pairs = url.search.slice(1).split("&").filter(Boolean);
    const isBoot = boot.every((pair) => pairs.includes(pair));
    const rest = isBoot ? pairs.filter((pair) => !boot.includes(pair)) : pairs;
    const params = [...new URLSearchParams(rest.join("&"))];
    const readable = slugOf(params.map(([key, value]) => `${key}-${value}`).join("-")).slice(0, 40);
    //? Hashed raw, not decoded: the probe sends the query as written, and `?a=b+c` and `?a=b%20c` decode alike.
    const query = rest.length ? `.${readable}-${hashOf(rest.join("&"))}` : "";
    return `${page}${query}${isBoot ? ".csr" : ""}.png`;
  }
}
