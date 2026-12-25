import { parseAkanI18nEnv } from "akanjs/common";
import { getClientFacingOrigin } from "../shared/cachePolicy";
import { resolveStaticPath } from "../staticPath";
import { createDefaultRobotsTxt } from "./robots";
import type { RscWorker } from "./rscWorkerHost";
import { createDefaultSitemapXml, getSitemapBasePath } from "./sitemap";
import type { WebRouteContext } from "./webRouteContext";

const MAX_AGE_SECONDS = 3600;

interface CrawlerFilesOptions {
  rsc: RscWorker | null;
  publicDir: string;
}

/** The `robots.txt` and `sitemap.xml` of an app that ships none of its own. */
export class CrawlerFiles {
  readonly #context: WebRouteContext;
  readonly #rsc: RscWorker | null;
  readonly #publicDir: string;
  #listed: { at: number; routes: Promise<string[]> } | null = null;

  constructor(context: WebRouteContext, { rsc, publicDir }: CrawlerFilesOptions) {
    this.#context = context;
    this.#rsc = rsc;
    this.#publicDir = publicDir;
  }

  async answer(req: Request, { pathname }: URL): Promise<Response | null> {
    if (pathname !== "/robots.txt" && pathname !== "/sitemap.xml") return null;
    const { artifact } = this.#context;
    const basePath = getSitemapBasePath("/sitemap.xml", artifact.basePaths, this.#context.requestBasePath(req));
    if (pathname === "/robots.txt") return await this.#robots(req, basePath !== undefined);
    return basePath === undefined ? null : await this.#sitemap(req, basePath);
  }

  async #robots(req: Request, hasDefaultSitemap: boolean): Promise<Response> {
    const own = resolveStaticPath(this.#publicDir, "/sitemap.xml");
    const hasSitemap = hasDefaultSitemap || (own !== null && (await Bun.file(own).exists()));
    const sitemapUrl = hasSitemap ? `${getClientFacingOrigin(req)}/sitemap.xml` : null;
    return this.#file(createDefaultRobotsTxt({ i18n: parseAkanI18nEnv(), sitemapUrl }), "text/plain");
  }

  async #sitemap(req: Request, basePath: string | null): Promise<Response> {
    const { entries } = this.#context.seedIndex;
    let listed: Set<string> | null;
    try {
      listed = this.#rsc && new Set(await this.#publicRoutes(this.#rsc));
    } catch (err) {
      this.#context.logger.warn(`sitemap unavailable: ${err instanceof Error ? err.message : String(err)}`);
      return new Response("Service Unavailable", {
        status: 503,
        headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" },
      });
    }
    const xml = createDefaultSitemapXml({
      origin: getClientFacingOrigin(req),
      basePath,
      entries: listed ? entries.filter(({ pattern }) => listed.has(pattern)) : entries,
      i18n: parseAkanI18nEnv(),
    });
    return this.#file(xml, "application/xml");
  }

  //? The worker runs every page's guards and head for this, so a crawler that asks again gets what was found.
  #publicRoutes(rsc: RscWorker): Promise<string[]> {
    if (this.#listed && Date.now() - this.#listed.at < MAX_AGE_SECONDS * 1000) return this.#listed.routes;
    const routes = rsc.publicRoutes();
    if (!this.#context.prodMode) return routes;
    const listed = { at: Date.now(), routes };
    this.#listed = listed;
    routes.catch(() => {
      if (this.#listed === listed) this.#listed = null;
    });
    return routes;
  }

  #file(body: string, contentType: string): Response {
    return new Response(body, {
      headers: {
        "Content-Type": `${contentType}; charset=utf-8`,
        "Cache-Control": this.#context.prodMode ? `public, max-age=${MAX_AGE_SECONDS}` : "no-store",
      },
    });
  }
}
