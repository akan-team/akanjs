import fs from "node:fs";
import path from "node:path";
import { AppHosts } from "akanjs/common";
import { RouteSeedIndexStore } from "../artifact";
import { resolveWebConfig } from "../buildArtifact";
import { CsrOnlyPages } from "../proxy/csrOnlyPages";
import type { HttpRoutes } from "../routeTypes";
import { DevSurfacePolicy } from "../routing/devSurfacePolicy";
import { SessionRefresh } from "../sessionRefresh";
import { ArtifactRouting } from "./artifactRouting";
import { CsrHeadWriter } from "./csrHead";
import { FileNamePath } from "./fileNamePath";
import type { SharedClientFiles } from "./sharedClientFiles";
import type { StoredFiles } from "./storedFiles";
import { WebArtifact } from "./webArtifact";
import { WebCsrSurface } from "./webCsrSurface";
import { WebRouteContext } from "./webRouteContext";
import { WebSurfaceParts } from "./webSurfaceParts";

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
    artifactDir = ArtifactRouting.dir(),
    appDir,
    devBuild = DevSurfacePolicy.isDevBuild(),
  }: WebCsrSite = {}): Promise<WebCsrRouter | null> {
    if (devBuild) return null;
    const site = await WebArtifact.load(artifactDir);
    if (!site || !resolveWebConfig(site.artifact.web).csr) return null;
    const csrDir = WebArtifact.csrDir(artifactDir);
    if (!fs.existsSync(csrDir)) return null;
    const { artifact, subRoutes } = site;
    AppHosts.declare(site.hosts);
    const context = new WebRouteContext({
      artifact,
      prodMode: true,
      renderState: { buildId: 0, cssAssets: artifact.cssAssets ?? {}, cssBytesByUrl: {}, dictionaryStamp: "" },
      subRoutes,
      seedIndex: await RouteSeedIndexStore.load(artifactDir),
      routeCache: WebSurfaceParts.prebuiltRoutes(
        (routeId) => `[CSR] route ${routeId} is not built: this server renders no page`,
      ),
      hub: () => null,
    });
    CsrOnlyPages.on = true;
    return new WebCsrRouter(context, artifactDir, csrDir, WebArtifact.publicDir(appDir));
  }

  routes({
    storedFiles = null,
    sharedFiles = null,
  }: { storedFiles?: StoredFiles | null; sharedFiles?: SharedClientFiles | null } = {}): HttpRoutes {
    const context = this.#context;
    const csr = new WebCsrSurface(context, { devShell: null, builderRpc: () => null });
    const parts = new WebSurfaceParts(context, {
      artifactDir: this.#artifactDir,
      rsc: null,
      csrDir: this.#csrDir,
      publicDir: this.#publicDir,
      storedFiles,
      sharedFiles,
    });
    const { siteFiles } = parts;
    return {
      ...csr.routes(this.#csrDir),
      ...parts.assetRoutes(),
      ...parts.wellKnownRoutes(),
      "/*": SessionRefresh.answering(async (req: Request) => {
        const url = new URL(req.url);
        const own = parts.answer(req, url);
        if (own) return own;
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
    if (req.headers.get("sec-fetch-dest")) return FileNamePath.isNavigation(req);
    //? `extname` reads no extension in a dot file (`/.env`), which is a file all the same.
    if (!path.basename(url.pathname).includes(".")) return true;
    const [, first = ""] = url.pathname.split("/");
    const { locales } = this.#context.artifact.i18n;
    return locales.includes(first) && this.#context.exactRouteIdOf(url.pathname) !== undefined;
  }
}
