import { LocalePath, parseAkanI18nEnv } from "akanjs/common";
import { missingAssetResponse } from "../assetHeaders";
import { HostBasePathWebProxy } from "../proxy/hostBasePathWebProxy";
import { LocaleWebProxy } from "../proxy/localeWebProxy";
import { WebProxyRunner } from "../proxy/webProxyRunner";
import { hasFileExtension } from "../shared/fileExtension";
import type { WebRouteContext } from "./webRouteContext";

/** A path that reads as a file (`/llms.txt`, `/.git/config`) and that no file answered: a page only if a route says so. */
export class FileNamePath {
  readonly #addressing = new WebProxyRunner(
    [LocaleWebProxy, HostBasePathWebProxy].map((proxy) => ({ proxy, matcher: () => true })),
  );
  readonly #context: WebRouteContext;

  constructor(context: WebRouteContext) {
    this.#context = context;
  }

  //? A browser says what it navigates to; a scanner, a crawler and a page's own missing script or image do not.
  static isNavigation(req: Request): boolean {
    return ["document", "iframe", "frame"].includes(req.headers.get("sec-fetch-dest") ?? "");
  }

  /** The request to draw a page for, under its locale and base path, or the answer that takes its place. */
  async pageOf(req: Request, url: URL): Promise<Request | Response> {
    const isUnproxied = hasFileExtension(url.pathname);
    if (!isUnproxied && !url.pathname.includes("/.")) return req;
    if (!this.#isPage(req, url) && !FileNamePath.isNavigation(req)) return missingAssetResponse();
    if (!isUnproxied) return req;
    const { request, response } = await this.#addressing.run(req);
    return response ?? request;
  }

  #isPage(req: Request, { pathname }: URL): boolean {
    const i18n = parseAkanI18nEnv();
    const { locale, path } = LocalePath.split(pathname, i18n);
    const basePath = this.#context.requestBasePath(req);
    const isMounted = !basePath || `${path}/`.startsWith(`/${basePath}/`);
    const page = `/${locale ?? i18n.defaultLocale}${isMounted ? "" : `/${basePath}`}${path}`;
    return this.#context.exactRouteIdOf(page) !== undefined;
  }
}
