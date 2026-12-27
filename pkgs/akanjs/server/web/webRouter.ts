import fs from "node:fs";
import path from "node:path";
import type { AkanWebConfig } from "akanjs";
import { AkanError } from "akanjs/base";
import { AppHosts, Logger, type LogRecord } from "akanjs/common";
import type { AkanMetricFamily, AkanMetricsReport } from "akanjs/service";
import { PageDefinition } from "../../client/route/PageDefinition";
import type { PagePromptSource } from "../../signal/mcp/pagePrompt";
import {
  ModulePreloadPlan,
  type RouteClientCache,
  type RouteSeedIndex,
  RouteSeedIndexStore,
  type RoutesManifest,
  RoutesManifestStore,
} from "../artifact";
import { type BaseBuildArtifact, type RenderState, resolveWebConfig } from "../buildArtifact";
import type { BuilderRpc } from "../hmr/builderRpc";
import type { DevWebSurface } from "../hmr/devWebSurface";
import type { HmrWsData, HmrWsHub } from "../hmr/wsHub";
import { HMR_WS_PATH } from "../hmrProtocol";
import type { McpAppShellSource } from "../mcp/McpApps";
import type { HttpRoutes } from "../routeTypes";
import { isNodeEnvOverruled } from "../routing/devBuild";
import { DevRoutes } from "../routing/devRoutes";
import { DevSurfacePolicy } from "../routing/devSurfacePolicy";
import { SessionRefresh } from "../sessionRefresh";
import type { RouteCacheInvalidation } from "../shared/cachePolicy";
import { RouteCacheTally } from "../shared/routeCacheTally";
import { ArtifactRouting } from "./artifactRouting";
import { FileNamePath } from "./fileNamePath";
import { HtmlResultCache } from "./htmlResultCache";
import { RscWorker, type RscWorkerStatus } from "./rscWorkerHost";
import type { SharedClientFiles } from "./sharedClientFiles";
import { SsrFromRscRenderer } from "./ssrFromRscRenderer";
import type { StoredFiles } from "./storedFiles";
import { WebArtifact } from "./webArtifact";
import { WebCsrSurface } from "./webCsrSurface";
import { WebDocumentRoute } from "./webDocumentRoute";
import { WebRouteContext } from "./webRouteContext";
import { WebRscRoute } from "./webRscRoute";
import { WebStaticApp } from "./webStaticApp";
import { WebSurfaceParts } from "./webSurfaceParts";

export interface SsrRoutesInputs {
  web: AkanWebConfig;
  upgradeHmrWs: (req: Request, data: HmrWsData) => boolean;
}

interface WebRouterOptions {
  artifact: BaseBuildArtifact;
  web: AkanWebConfig;
  cssBytesByUrl: Record<string, Uint8Array>;
  rsc: RscWorker;
  seedIndex: RouteSeedIndex;
  upgradeHmrWs: (req: Request, data: HmrWsData) => boolean;
  /** The production build's route manifest, which the worker was already handed at boot. */
  prebuilt?: RoutesManifest | null;
  devSurface?: typeof DevWebSurface | null;
}

export class WebRouter {
  /** Where the build writes each `.app()`'s view, beside `csr/`: a native app packs `csr/`, which needs none of them. */
  static readonly mcpAppViewDir = "mcp-apps";
  #logger = new Logger("WebRouter");
  #artifactDir = ArtifactRouting.dir();
  #rsc: RscWorker;
  #hub: HmrWsHub | null = null;
  readonly #prodMode = !DevSurfacePolicy.isDevBuild();
  #builderRpc: BuilderRpc | null;
  #dev: DevWebSurface | null = null;
  readonly #context: WebRouteContext;
  readonly #csr: WebCsrSurface;
  readonly #htmlCache: HtmlResultCache;
  readonly #rscRoute: WebRscRoute;
  readonly #document: WebDocumentRoute;
  readonly renderState: RenderState;
  /** What this router actually mounts, already intersected with what the artifact carries. */
  readonly web: AkanWebConfig;
  readonly #prebuilt: RoutesManifest | null;
  constructor({
    artifact,
    web,
    cssBytesByUrl,
    rsc,
    seedIndex,
    upgradeHmrWs,
    prebuilt = null,
    devSurface = null,
  }: WebRouterOptions) {
    this.#logger.verbose(`[SSR] loaded ${Object.keys(cssBytesByUrl).length} CSS assets`);
    this.web = web;
    if (isNodeEnvOverruled())
      this.#logger.warn("[SSR] NODE_ENV=production ignored under `akan start`; serving in dev mode");
    const importMapKey = Bun.hash(JSON.stringify(artifact.vendorMap)).toString(36);
    const { subRoutes, ignoredBasePaths, hosts } = ArtifactRouting.of(artifact);
    AppHosts.declare(hosts);
    ArtifactRouting.warnIgnoredBasePaths(this.#logger, ignoredBasePaths);
    this.#rsc = rsc;
    this.renderState = {
      buildId: 0,
      cssAssets: artifact.cssAssets ?? {},
      cssBytesByUrl,
      dictionaryStamp: Object.values(artifact.dictAssets ?? {})
        .map(({ url }) => url)
        .sort()
        .join(","),
    };
    this.#prebuilt = prebuilt;
    let htmlCache: HtmlResultCache | null = null;
    try {
      let routeCache: RouteClientCache;
      if (this.#prodMode) {
        this.#builderRpc = null;
        routeCache = WebSurfaceParts.prebuiltRoutes(
          (routeId) =>
            `[SSR] route ${routeId} missing from production artifact — rebuild with \`akan build\` to include it`,
        );
      } else {
        if (!devSurface) throw new AkanError("invalidConfig", "A dev build's WebRouter needs the dev web surface");
        this.#dev = new devSurface({
          artifactDir: this.#artifactDir,
          renderState: this.renderState,
          rsc: this.#rsc,
          seedIndex,
          upgradeHmrWs,
          pagesBundlePath: artifact.pagesBundlePath,
        });
        this.#builderRpc = this.#dev.hmr.builderRpc;
        routeCache = this.#dev.hmr.routeCache;
        this.#hub = this.#dev.hmr.hub;
      }
      this.#context = new WebRouteContext({
        artifact,
        prodMode: this.#prodMode,
        renderState: this.renderState,
        subRoutes,
        seedIndex,
        routeCache,
        hub: () => this.#hub,
        devScripts: this.#dev?.scripts ?? null,
      });
      this.#csr = new WebCsrSurface(this.#context, {
        devShell: this.#dev?.csrShell ?? null,
        builderRpc: () => this.#builderRpc,
      });
      htmlCache = new HtmlResultCache({
        prodMode: this.#prodMode,
        devRegistry: this.#dev !== null,
        site: () => ({ locales: artifact.i18n.locales, basePaths: artifact.basePaths }),
      });
      this.#htmlCache = htmlCache;
      this.#rscRoute = new WebRscRoute(this.#context, { rsc, importMapKey });
      this.#document = new WebDocumentRoute(this.#context, {
        rsc,
        importMapKey,
        htmlCache: this.#htmlCache,
        //? Only a production build lists chunks: a dev page loads its client code from the SSR dev registry.
        modulePreloadPlan: prebuilt?.modulePreloads
          ? new ModulePreloadPlan(prebuilt.modulePreloads, prebuilt.clientManifest)
          : undefined,
      });
    } catch (error) {
      //? The worker stays the caller's: create() kills it when construction throws.
      this.#dev?.hmr.dispose();
      htmlCache?.dispose();
      throw error;
    }
  }

  async initializeRoute({
    storedFiles = null,
    sharedFiles = null,
  }: { storedFiles?: StoredFiles | null; sharedFiles?: SharedClientFiles | null } = {}) {
    const context = this.#context;
    if (this.#prebuilt) context.routeCache.seed(this.#prebuilt);

    const site = { artifactDir: this.#artifactDir, rsc: this.#rsc, storedFiles, sharedFiles };
    const parts = new WebSurfaceParts(context, site);
    const { csrDir: csrOutputDir, siteFiles } = parts;
    const fileNames = new FileNamePath(context);
    const drawPage = SessionRefresh.answering((req: Request) => this.#document.render(req, new URL(req.url)));

    const renderEnvRoutes: HttpRoutes = {
      ...(this.web.csr ? this.#csr.routes(csrOutputDir) : {}),
      ...(this.#dev
        ? DevRoutes.mount({
            [`${this.#dev.ssrShell.routePrefix}*`]: async (req: Request) => {
              context.stats.staticAsset += 1;
              return (await this.#dev?.ssrShell.serve(req)) ?? new Response("Not Found", { status: 404 });
            },
          })
        : {}),
      ...parts.assetRoutes(),
      ...DevRoutes.mount({
        [HMR_WS_PATH]: (req: Request) =>
          this.#dev?.hmr.handleWs(req) ?? new Response("HMR unavailable", { status: 404 }),
      }),
      ...this.#rscRoute.routes(),
      ...parts.wellKnownRoutes(),
      "/*": async (req) => {
        const url = new URL(req.url);
        const own = parts.answer(req, url);
        if (own) return own;
        if (this.web.csr) {
          const csrResponse = await this.#csr.answer(req, url, csrOutputDir);
          if (csrResponse) return csrResponse;
        }
        const siteFile = await siteFiles.answer(req, url);
        if (siteFile) return siteFile;
        const page = await fileNames.pageOf(req, url);
        return page instanceof Response ? page : await drawPage(page);
      },
    };
    return { renderEnvRoutes, hmrHub: this.#hub, builderRpc: this.#builderRpc };
  }
  get builderRpc(): BuilderRpc | null {
    return this.#builderRpc;
  }
  refreshHmrState(): void {
    this.#dev?.hmr.refreshRegistryState();
  }
  get hmrReplay(): Promise<void> | null {
    return this.#dev?.hmr.builderRpc.replay.taken ?? null;
  }
  get hmrRuntime(): string | undefined {
    return this.#dev?.scripts.runtime;
  }
  hmrBuildErrors(): { phase: string }[] {
    return this.#dev?.hmr.buildErrorMessages() ?? [];
  }
  dispose() {
    this.#dev?.hmr.dispose();
    this.#dev = null;
    this.#builderRpc = null;
    this.#htmlCache.dispose();
    this.#rsc.kill();
    this.#hub = null;
  }
  setLogLevel(minSev: number | null) {
    this.#rsc.setLogLevel(minSev);
  }

  pagePrompts(): PagePromptSource {
    const staticApps = new WebStaticApp(this.#context, () => this.#rsc);
    return {
      list: () => this.#rsc.listPagePrompts(),
      visible: (input) => this.#rsc.visiblePagePrompts(input),
      run: (input) => this.#rsc.runPagePrompt(input),
      render: (input) => staticApps.render(input),
    };
  }

  routeIdOf(pathname: string): string | undefined {
    return this.#context.exactRouteIdOf(pathname);
  }

  /** Each `.app()`'s single-file view, which `akan build` writes beside the CSR shell. */
  mcpAppShell(): McpAppShellSource | undefined {
    if (!this.web.csr) return undefined;
    const localDir = path.join(process.cwd(), WebRouter.mcpAppViewDir);
    const viewDir = fs.existsSync(localDir) ? localDir : path.join(this.#artifactDir, WebRouter.mcpAppViewDir);
    //? Keyed on mtime: a view is a single-file build of a megabyte, a dev rebuild replaces it, and a stat costs nothing.
    const views = new Map<string, { stamp: number; html: string }>();
    return {
      read: async (app) => {
        if (!PageDefinition.promptName.test(app)) return null;
        const viewPath = path.join(viewDir, `${app}.html`);
        if (this.#csr.devShell) await this.#csr.buildMcpAppViews();
        else if (!fs.existsSync(viewPath)) await this.#csr.armArtifact("mcp app view");
        const file = Bun.file(viewPath);
        if (!(await file.exists())) return null;
        const cached = views.get(app);
        if (cached?.stamp === file.lastModified) return cached.html;
        const html = await file.text();
        views.set(app, { stamp: file.lastModified, html });
        return html;
      },
    };
  }

  onLogRecords(listener: (records: LogRecord[], dropped: number) => void) {
    this.#rsc.onLogRecords = listener;
  }

  get rscWorkerStatus(): RscWorkerStatus {
    return this.#rsc.status;
  }

  metricFamilies(): AkanMetricFamily[] {
    return [RouteCacheTally.family("html"), ...this.#rsc.metricFamilies()];
  }

  getMetrics(): AkanMetricsReport {
    const ssrStats = SsrFromRscRenderer.getChunkRegistryStats();
    const stats = this.#context.stats;
    return {
      ...this.#rsc.getMetrics(),
      ssrChunkRegistrySize: ssrStats.ssrChunkRegistrySize,
      ssrChunkLoadCount: ssrStats.ssrChunkLoadCount,
      ssrChunkCacheHitCount: ssrStats.ssrChunkCacheHitCount,
      ssrChunkEvictionCount: ssrStats.ssrChunkEvictionCount,
      httpFullSsrCount: stats.fullSsr,
      httpRscNavigationCount: stats.rscNavigation,
      httpRscPrefetchCount: stats.rscPrefetch,
      httpStaticAssetCount: stats.staticAsset,
      httpCsrCount: stats.csr,
      httpImageCount: stats.image,
      ...this.#htmlCache.metrics(),
    };
  }

  invalidateRouteCaches(invalidation?: string | RouteCacheInvalidation): void {
    this.#htmlCache.invalidate(invalidation);
    this.#rsc.invalidateRouteResultCache(invalidation);
  }

  /** `null` when the build has no web artifact (an api-only build, or no `page/`): boot without a web surface. */
  static async create({ web, upgradeHmrWs }: SsrRoutesInputs): Promise<WebRouter | null> {
    const site = await WebArtifact.load();
    if (!site) return null;
    const { artifact, artifactDir } = site;
    const builtWeb = resolveWebConfig(artifact.web);
    if (!builtWeb.ssr) return null;
    const cssBytesByUrl = await WebArtifact.loadCssBytesByUrl(artifact, artifactDir);
    await WebArtifact.seedDictionaries(artifact, artifactDir);
    const prodMode = !DevSurfacePolicy.isDevBuild();
    //* Production listens before the bundle loads (renders queue until `ready`) and exits if it cannot load rather
    //* than restart-loop behind a healthy API; dev awaits, as the next rebuild hands the worker a fixed bundle.
    //? The prebuilt route manifest rides the worker's first init: a reload onto it would wait for `ready`, and so would
    //? `listen`.
    const prebuilt = prodMode ? await RoutesManifestStore.read(artifactDir) : null;
    const rsc = new RscWorker(
      prebuilt
        ? {
            ...artifact,
            rscRuntimeClientManifest: { ...artifact.rscRuntimeClientManifest, ...prebuilt.clientManifest },
          }
        : artifact,
      { failBeforeReady: prodMode },
    );
    if (prodMode)
      void rsc.ready.catch((error: unknown) => {
        new Logger("WebRouter").error(`RSC worker failed to load the pages bundle: ${String(error)}`);
        process.exit(1);
      });
    try {
      if (!prodMode) await rsc.ready;
      const seedIndex = await RouteSeedIndexStore.load(artifactDir);
      return new WebRouter({
        artifact,
        web: { ssr: true, csr: web.csr && builtWeb.csr },
        cssBytesByUrl,
        rsc,
        seedIndex,
        upgradeHmrWs,
        prebuilt,
        devSurface: prodMode ? null : (await import("../hmr/devWebSurface")).DevWebSurface,
      });
    } catch (error) {
      rsc.kill();
      throw error;
    }
  }
}
