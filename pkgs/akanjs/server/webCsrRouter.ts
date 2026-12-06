import fs from "node:fs";
import path from "node:path";
import { AkanError } from "akanjs/base";
import { AppHosts, resolveSubRouteHosts } from "akanjs/common";
import { RouteClientCache, RouteSeedIndexStore } from "./artifact";
import { CsrHeadWriter } from "./csrHead";
import { ImageOptimizer } from "./imageOptimizer";
import { resolveArtifactDir } from "./proxy/hostBasePathWebProxy";
import { LocaleWebProxy } from "./proxy/localeWebProxy";
import { DevSurfacePolicy } from "./routing/devSurfacePolicy";
import { SessionRefresh } from "./sessionRefresh";
import { type BaseBuildArtifact, type HttpRoutes, resolveWebConfig } from "./types";
import { WebArtifact } from "./webArtifact";
import { WebAssetRoutes } from "./webAssetRoutes";
import { WebCsrSurface } from "./webCsrSurface";
import { WebRouteContext } from "./webRouteContext";
import { WebSiteFiles } from "./webSiteFiles";
import { WellKnownRoutes } from "./wellKnownRoutes";

interface WebCsrSite {
  artifactDir?: string;
  appDir?: string;
  devBuild?: boolean;
}

/** The web surface of a server with SSR off and CSR on: the built CSR document for every page path, and its files. */
export class WebCsrRouter {
  readonly #context: WebRouteContext;
  readonly #artifactDir: string;
  readonly #csrDir: string;
  readonly #publicDir: string;

  private constructor(context: WebRouteContext, artifactDir: string, csrDir: string, publicDir: string) {
    this.#context = context;
    this.#artifactDir = artifactDir;
    this.#csrDir = csrDir;
    this.#publicDir = publicDir;
  }

  /** `null` for a dev build, whose CSR the dev builder serves through the full router, and for a build without CSR. */
  static async create({
    artifactDir = resolveArtifactDir(),
    appDir = process.env.AKAN_APP_DIR ?? path.dirname(Bun.main),
    devBuild = DevSurfacePolicy.isDevBuild(),
  }: WebCsrSite = {}): Promise<WebCsrRouter | null> {
    if (devBuild) return null;
    const artifactFile = Bun.file(path.join(artifactDir, "base-artifact.json"));
    if (!(await artifactFile.exists())) return null;
    const artifact = WebArtifact.normalize((await artifactFile.json()) as BaseBuildArtifact, artifactDir);
    if (!resolveWebConfig(artifact.web).csr) return null;
    const localCsrDir = path.join(process.cwd(), "csr");
    const csrDir = fs.existsSync(localCsrDir) ? localCsrDir : path.join(artifactDir, "csr");
    if (!fs.existsSync(csrDir)) return null;
    const { subRoutes } = resolveSubRouteHosts({
      subRoutes: artifact.subRoutes,
      basePaths: artifact.basePaths,
      env: process.env.AKAN_SUB_ROUTE_HOSTS,
    });
    AppHosts.declare([...artifact.domains, ...Object.values(subRoutes).flat()]);
    const context = new WebRouteContext({
      artifact,
      prodMode: true,
      renderState: { buildId: 0, cssAssets: artifact.cssAssets ?? {}, cssBytesByUrl: {}, dictionaryStamp: "" },
      subRoutes,
      seedIndex: await RouteSeedIndexStore.load(artifactDir),
      routeCache: new RouteClientCache({
        buildRoute: async (routeId) => {
          throw new AkanError("artifactMissing", `[CSR] route ${routeId} is not built: this server renders no page`);
        },
      }),
      hub: () => null,
    });
    LocaleWebProxy.csrOnly = true;
    return new WebCsrRouter(context, artifactDir, csrDir, path.join(appDir, "public"));
  }

  routes(): HttpRoutes {
    const context = this.#context;
    const csr = new WebCsrSurface(context, { devShell: null, builderRpc: () => null });
    const publicDir = this.#publicDir;
    const siteFiles = new WebSiteFiles(context, { rsc: null, publicDir });
    const imageOptimizer = new ImageOptimizer({
      publicDir,
      cacheDir: path.join(this.#artifactDir, "image-cache"),
      prodMode: true,
      config: context.artifact.imageConfig,
    });
    return {
      ...csr.routes(this.#csrDir),
      ...WebAssetRoutes.build(context, { artifactDir: this.#artifactDir, imageOptimizer }),
      ...WellKnownRoutes.build(context.artifact, true),
      "/*": SessionRefresh.answering(async (req: Request) => {
        const url = new URL(req.url);
        if (url.pathname.endsWith("/_akan/image")) {
          context.stats.image += 1;
          return imageOptimizer.handle(req);
        }
        //? `?csr=true` is a page here as any other: the surface would answer it ahead of the head an app names.
        const asked = WebCsrRouter.#reads(req) && url.searchParams.get("csr") === "true";
        const file = asked ? null : ((await csr.answer(req, url, this.#csrDir)) ?? (await siteFiles.answer(req, url)));
        if (file) return file;
        if (!asked && !this.#asksForPage(req, url)) return new Response("Not Found", { status: 404 });
        const head = await CsrHeadWriter.resolve(req);
        if (head instanceof Response) return head;
        return await csr.document(req, url, this.#csrDir, head);
      }),
    };
  }

  static #reads(req: Request): boolean {
    return req.method === "GET" || req.method === "HEAD";
  }

  //? A missing script or image must not get the document. A navigation says what it is; a crawler, an older browser
  //? and a page on plain HTTP say nothing, and there a path with a dot (`/en/user/jane.doe`) is a page when it sits
  //? under a locale and a route matches it. Without the locale `/:lang` alone would match `/missing.js`.
  #asksForPage(req: Request, url: URL): boolean {
    if (!WebCsrRouter.#reads(req)) return false;
    const dest = req.headers.get("sec-fetch-dest");
    if (dest) return dest === "document" || dest === "iframe" || dest === "frame";
    //? `extname` reads no extension in a dot file (`/.env`), which is a file all the same.
    if (!path.basename(url.pathname).includes(".")) return true;
    const [, first = ""] = url.pathname.split("/");
    const { locales } = this.#context.artifact.i18n;
    return locales.includes(first) && this.#context.exactRouteIdOf(url.pathname) !== undefined;
  }
}
