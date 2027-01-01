import fs from "node:fs";
import { AkanError } from "akanjs/base";
import { CookieJar, getBasePathFromPathname, Logger, parseAkanI18nEnv, RequestLocale } from "akanjs/common";
import { OutsideRefusal } from "../../common/outsideRefusal";
import { type MergedManifest, type RouteClientCache, type RouteSeedIndex, RouteSeedIndexStore } from "../artifact";
import {
  applySecurityHeaders,
  type AssetHeaderOptions,
  assetHeaders,
  builtFileCacheControl,
  missingAssetResponse,
  strictTransportSecurity,
} from "../assetHeaders";
import type { BaseBuildArtifact, DictAsset, RenderState } from "../buildArtifact";
import { ClientErrorReport } from "../clientErrorReport";
import {
  encodedFileResponse,
  heldBodyResponse,
  isCompressibleContentType,
  matchesIfNoneMatch,
  varyOnEncoding,
} from "../contentEncoding";
import type { HmrWsHub } from "../hmr/wsHub";
import type { PageCall } from "../metrics/requestMetrics";
import { normalizeHost } from "../proxy/hostBasePathWebProxy";
import type { ScriptPolicySources } from "../scriptPolicy";
import { getClientFacingOrigin, resolveHtmlCacheControl } from "../shared/cachePolicy";
import { getPathnameLocale } from "../shared/systemPageDocument";
import { type Unready, UnreadyAnswer } from "../shared/unready";
import type { ShelvedFile } from "./clientFileShelf";
import { PageFailure } from "./pageFailure";
import { createSystemPageResponse, getSystemPageHomeHref } from "./systemPages";

const CLIENT_CLOSED_REQUEST_STATUS = 499;

export interface WebRequestStats {
  fullSsr: number;
  rscNavigation: number;
  rscPrefetch: number;
  staticAsset: number;
  csr: number;
  image: number;
}

export interface DevPageScripts {
  hmrClientScript(): string;
  ssrDevShim(vendorIds: string[]): Promise<string>;
}

interface WebRouteContextOptions {
  artifact: BaseBuildArtifact;
  prodMode: boolean;
  renderState: RenderState;
  subRoutes: Record<string, string[]>;
  seedIndex: RouteSeedIndex;
  routeCache: RouteClientCache;
  hub: () => HmrWsHub | null;
  devScripts?: DevPageScripts | null;
}

export class WebRouteContext {
  readonly logger = new Logger("WebRouter");
  readonly stats: WebRequestStats = { fullSsr: 0, rscNavigation: 0, rscPrefetch: 0, staticAsset: 0, csr: 0, image: 0 };
  readonly artifact: BaseBuildArtifact;
  readonly prodMode: boolean;
  readonly renderState: RenderState;
  readonly subRoutes: Record<string, string[]>;
  readonly seedIndex: RouteSeedIndex;
  readonly routeCache: RouteClientCache;
  readonly #hub: () => HmrWsHub | null;
  readonly devScripts: DevPageScripts | null;
  #runtimeManifest: { revision: number; manifest: MergedManifest } | null = null;

  constructor({
    artifact,
    prodMode,
    renderState,
    subRoutes,
    seedIndex,
    routeCache,
    hub,
    devScripts = null,
  }: WebRouteContextOptions) {
    this.artifact = artifact;
    this.prodMode = prodMode;
    this.renderState = renderState;
    this.subRoutes = subRoutes;
    this.seedIndex = seedIndex;
    this.routeCache = routeCache;
    this.#hub = hub;
    this.devScripts = devScripts;
  }

  // `x-base-path` can arrive from the wire, not just HostBasePathWebProxy: trust only a basePath this build serves.
  requestBasePath(req: Request): string | null {
    const headerBasePath = req.headers.get("x-base-path");
    if (headerBasePath && this.artifact.basePaths.includes(headerBasePath)) return headerBasePath;
    return WebRouteContext.#basePathForRequestHost(req, this.subRoutes);
  }

  static #basePathForRequestHost(req: Request, subRoutes: Record<string, string[]>): string | null {
    const host = normalizeHost(req.headers.get("x-forwarded-host")?.split(",")[0]?.trim() ?? req.headers.get("host"));
    if (!host) return null;
    for (const [basePath, domains] of Object.entries(subRoutes)) {
      if (domains.some((domain) => normalizeHost(domain) === host)) return basePath;
    }
    return null;
  }

  exactRouteIdOf(pathname: string): string | undefined {
    return RouteSeedIndexStore.match(pathname, this.seedIndex.entries)?.entry.routeId;
  }

  async ensureRoute(url: URL, page?: PageCall) {
    const started = Date.now();
    const exact = RouteSeedIndexStore.match(url.pathname, this.seedIndex.entries);
    const matched = exact ?? RouteSeedIndexStore.matchPrefix(url.pathname, this.seedIndex.entries);
    if (page && exact) page.route = exact.entry.routeId;
    if (matched) await this.routeCache.ensure(matched.entry.routeId, matched.entry.seeds);
    this.logger.verbose(
      `[route-cache] ensure pathname=${url.pathname} routeId=${matched?.entry.routeId ?? "(none)"} in ${Date.now() - started}ms`,
    );
    return this.#mergeRuntimeManifest();
  }

  // Still a copy, so an in-flight request keeps a stable manifest across an invalidate.
  #mergeRuntimeManifest(): MergedManifest {
    const revision = this.routeCache.revision;
    if (this.#runtimeManifest?.revision === revision) return this.#runtimeManifest.manifest;
    const snapshot = this.routeCache.snapshot();
    const manifest: MergedManifest = {
      ...snapshot,
      clientManifest: Object.assign({}, this.artifact.rscRuntimeClientManifest, snapshot.clientManifest),
      ssrManifest: {
        moduleLoading: null,
        moduleMap: Object.assign({}, this.artifact.rscRuntimeSsrManifest?.moduleMap, snapshot.ssrManifest.moduleMap),
      },
    };
    this.#runtimeManifest = { revision, manifest };
    return manifest;
  }

  //? The locale the RSC worker's `usePage()` resolves from the same request, so the page and its dictionary agree.
  //? A route the build could not read, or none at all (a not-found page), gets the whole page file.
  dictionaryUrlsOf(headers: Headers, pathname: string, routeId?: string): string[] {
    const i18n = parseAkanI18nEnv();
    const { locale } = RequestLocale.resolve(
      { localeHeader: headers.get("x-locale"), pathHeader: headers.get("x-path"), pathname },
      i18n,
    );
    const assets = this.artifact.dictAssets ?? {};
    const asset = assets[locale] ?? assets[i18n.defaultLocale];
    if (!asset) return [];
    const files = routeId ? (this.artifact.dictRoutes?.[routeId] ?? this.#builtFilesOf(routeId)) : undefined;
    const picked = files?.flatMap((idx) => asset.routeParts?.files[idx] ?? []) ?? [];
    if (!picked.length || picked.length !== files?.length) return [asset.url];
    return WebRouteContext.#underWhole(asset, picked).map(({ url }) => url);
  }

  //? Each locale's own sizes: a route's files can cost less than the whole file in one language and more in another.
  static #underWhole(asset: DictAsset, picked: { url: string; bytes?: number }[]): { url: string }[] {
    const apiUrl = asset.parts?.api?.url;
    const page = picked.filter(({ url }) => url !== apiUrl);
    if (asset.bytes === undefined || page.some(({ bytes }) => bytes === undefined)) return picked;
    const pageBytes = page.reduce((sum, { bytes = 0 }) => sum + bytes, 0);
    return pageBytes < asset.bytes ? picked : [asset, ...picked.filter(({ url }) => url === apiUrl)];
  }

  //? Development names a route's groups as the route builds; a group no dictionary holds has no file.
  #builtFilesOf(routeId: string): number[] | undefined {
    const groups = this.routeCache.dictionaryGroupsOf(routeId);
    const fileOf = this.artifact.dictGroups;
    if (!groups || !fileOf) return undefined;
    return [...new Set(groups.flatMap((group) => fileOf[group] ?? []))].sort((a, b) => a - b);
  }

  //? Dev: a back/forward navigation replays a document from the HTTP cache without asking, which would boot a tab onto
  //? the RSC payload and registry config of a build the server no longer runs.
  htmlCacheControl(status: number, req: Request): string | null {
    return status >= 400 || !this.prodMode ? "no-store" : resolveHtmlCacheControl(req);
  }

  htmlResponseHeaders(status: number, req: Request, scripts?: ScriptPolicySources): Headers {
    const headers = new Headers({ "Content-Type": "text/html; charset=utf-8" });
    const cacheControl = this.htmlCacheControl(status, req);
    if (cacheControl) headers.set("Cache-Control", cacheControl);
    const reportTiming = ClientErrorReport.timingEntry(cacheControl);
    if (reportTiming) headers.append("Server-Timing", reportTiming);
    const hsts = this.prodMode ? strictTransportSecurity() : null;
    if (hsts && getClientFacingOrigin(req).startsWith("https:")) headers.set("Strict-Transport-Security", hsts);
    return applySecurityHeaders(headers, { html: true, scripts });
  }

  stylesheetHref(req: Request, pathname: string): string | null {
    const basePath = getBasePathFromPathname(pathname, {
      basePaths: Object.keys(this.renderState.cssAssets),
      i18n: this.artifact.i18n,
      headerBasePath: this.requestBasePath(req),
    });
    return this.renderState.cssAssets[basePath ?? ""]?.cssUrl ?? null;
  }

  #systemPageHomeHref(req: Request, pathname: string): string {
    return getSystemPageHomeHref({
      pathname,
      i18n: this.artifact.i18n,
      basePaths: this.artifact.basePaths,
      headerBasePath: this.requestBasePath(req),
    });
  }

  notFoundPageResponse(req: Request, url: URL): Promise<Response> {
    return createSystemPageResponse({
      kind: "not-found",
      method: req.method,
      pathname: url.pathname,
      lang: getPathnameLocale(url.pathname, this.artifact.i18n),
      theme: WebRouteContext.cookieValue(req, "theme"),
      homeHref: this.#systemPageHomeHref(req, url.pathname),
      stylesheetHref: this.stylesheetHref(req, url.pathname),
    });
  }

  errorPageResponse(req: Request, scope: string, err: unknown, route: string): Promise<Response> {
    if (WebRouteContext.#isExpectedRequestAbort(err)) return Promise.resolve(WebRouteContext.#clientClosedResponse());
    const message = OutsideRefusal.messageOf(err);
    this.logger.error(`[SSR] render failed scope=${scope}: ${message}`);
    PageFailure.answered(err, route);
    this.#hub()?.broadcast({ type: "error", message, path: new URL(req.url).pathname });
    const unready = UnreadyAnswer.of(err);
    return createSystemPageResponse({
      kind: unready ? "unready" : "error",
      unready,
      method: req.method,
      pathname: scope,
      lang: getPathnameLocale(new URL(req.url).pathname, this.artifact.i18n),
      theme: WebRouteContext.cookieValue(req, "theme"),
      homeHref: this.#systemPageHomeHref(req, new URL(req.url).pathname),
      stylesheetHref: this.stylesheetHref(req, new URL(req.url).pathname),
      showDetails: !this.prodMode,
      error: err,
      ...(this.devScripts ? { script: `self.__AKAN_HMR_SYSTEM_PAGE__=true;${this.devScripts.hmrClientScript()}` } : {}),
    });
  }

  //? Without a `route` nothing was thrown here: the worker's render answered 5xx and sent the reporter its error.
  rscErrorResponse(
    req: Request,
    scope: string,
    err: unknown,
    { route, unready = UnreadyAnswer.of(err) }: { route?: string; unready?: Unready | null } = {},
  ): Response {
    if (WebRouteContext.#isExpectedRequestAbort(err)) return WebRouteContext.#clientClosedResponse();
    const message = OutsideRefusal.messageOf(err);
    this.logger.error(`[SSR] render failed scope=${scope}: ${message}`);
    if (route !== undefined) PageFailure.answered(err, route);
    const asked = new URL(req.url).searchParams.get("url");
    this.#hub()?.broadcast({ type: "error", message, path: URL.parse(asked ?? "", "http://localhost")?.pathname });
    const status = unready ? UnreadyAnswer.status : 500;
    const headers = new Headers({ "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" });
    return new Response(AkanError.reasonOf(status), { status, headers: UnreadyAnswer.name(headers, unready) });
  }

  static cookieValue(req: Request, name: string): string | undefined {
    return CookieJar.parse(req.headers.get("cookie")).read(name).value;
  }

  static #clientClosedResponse(): Response {
    return new Response(null, {
      status: CLIENT_CLOSED_REQUEST_STATUS,
      headers: { "Cache-Control": "no-store" },
    });
  }

  static #isExpectedRequestAbort(error: unknown): boolean {
    if (!(error instanceof Error)) return false;
    return (
      error.name === "AbortError" ||
      error.message === "The connection was closed." ||
      error.message === "Connection closed." ||
      error.message.includes("The connection was closed")
    );
  }

  static async fileResponse(req: Request, filePath: string, options: AssetHeaderOptions): Promise<Response> {
    const file = Bun.file(filePath);
    if (!(await file.exists())) return missingAssetResponse();
    const { size, mtimeMs: modified } = fs.statSync(filePath);
    const headers = WebRouteContext.#validated(req, { size, modified }, options);
    if (headers instanceof Response) return headers;
    return await encodedFileResponse(req, filePath, options.contentType, headers);
  }

  /** What `fileResponse` answers on a server whose build has the file. */
  static async shelvedFileResponse(
    req: Request,
    file: ShelvedFile,
    options: Omit<AssetHeaderOptions, "cacheControl">,
  ): Promise<Response> {
    const cacheControl = builtFileCacheControl(`/_akan/${file.name}`);
    const headers = WebRouteContext.#validated(req, file, { ...options, cacheControl });
    if (headers instanceof Response) return headers;
    return await heldBodyResponse(req, file, headers);
  }

  static #validated(
    req: Request,
    { size, modified }: Pick<ShelvedFile, "size" | "modified">,
    options: AssetHeaderOptions,
  ): Headers | Response {
    const headers = assetHeaders(options);
    const lastModifiedMs = Math.floor(modified / 1000) * 1000;
    const etag = `W/"${size.toString(16)}-${lastModifiedMs.toString(16)}"`;
    headers.set("ETag", etag);
    headers.set("Last-Modified", new Date(lastModifiedMs).toUTCString());
    if (isCompressibleContentType(options.contentType)) varyOnEncoding(headers);
    return WebRouteContext.#isNotModified(req, etag, lastModifiedMs)
      ? new Response(null, { status: 304, headers })
      : headers;
  }

  static #isNotModified(req: Request, etag: string, lastModifiedMs: number): boolean {
    if (req.method !== "GET" && req.method !== "HEAD") return false;
    const ifNoneMatch = req.headers.get("if-none-match");
    if (ifNoneMatch) return matchesIfNoneMatch(ifNoneMatch, etag);

    const ifModifiedSince = req.headers.get("if-modified-since");
    if (!ifModifiedSince) return false;
    const sinceMs = Date.parse(ifModifiedSince);
    return Number.isFinite(sinceMs) && sinceMs >= lastModifiedMs;
  }
}
