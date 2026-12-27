import type { AkanWebConfig } from "akanjs";
import type { AkanRscWorkerStatus, CacheAdaptor } from "akanjs/service";
import type { AkanServer } from "../akanServer";
import type { DiLifecycle } from "../di/diLifecycle";
import type { StartGuard } from "../lifecycle/startGuard";
import type { ServerLogging } from "../logging/serverLogging";
import { WebProxyRunner } from "../proxy";
import { CsrOnlyPages } from "../proxy/csrOnlyPages";
import { ApiRouter } from "../routing/apiRouter";
import type { BuiltinRoutes } from "../routing/builtinRoutes";
import { RouteHosts } from "../routing/routeHosts";
import type { AkanAppPrepared, ServerListener } from "../routing/serverListener";
import type { WebSurfaceHold } from "../routing/webSurfaceHold";
import { awaitsDevArtifact } from "../serverEnv";
import type { SharedClientFiles } from "./sharedClientFiles";
import { StoredFiles } from "./storedFiles";
import type { WebRouter } from "./webRouter";

type WebMountOwner = Pick<AkanServer, "logger" | "prefix" | "web">;
type ApiSurface = Pick<AkanAppPrepared, "routes" | "routeOptions" | "wsRoutes">;

interface WebMountProps {
  owner: WebMountOwner;
  di: DiLifecycle;
  start: StartGuard;
  listener: ServerListener;
  logging: ServerLogging;
  builtinRoutes: BuiltinRoutes;
}

interface HeldSurface {
  hold: WebSurfaceHold;
  web: AkanWebConfig;
  prepared: AkanAppPrepared;
}

export class WebMount {
  readonly #owner: WebMountOwner;
  readonly #di: DiLifecycle;
  readonly #start: StartGuard;
  readonly #listener: ServerListener;
  readonly #logging: ServerLogging;
  readonly #builtinRoutes: BuiltinRoutes;
  #router: WebRouter | null = null;
  #held: HeldSurface | null = null;
  #sharedFiles: SharedClientFiles | null = null;

  constructor({ owner, di, start, listener, logging, builtinRoutes }: WebMountProps) {
    this.#owner = owner;
    this.#di = di;
    this.#start = start;
    this.#listener = listener;
    this.#logging = logging;
    this.#builtinRoutes = builtinRoutes;
  }

  get router(): WebRouter | null {
    return this.#router;
  }

  get hold(): WebSurfaceHold | null {
    return this.#held?.hold ?? null;
  }

  get rscWorkerStatus(): AkanRscWorkerStatus {
    return this.hold?.pending ? "starting" : (this.#router?.rscWorkerStatus ?? null);
  }

  /** `null` once a stop came in between. */
  async mount(api: ApiSurface, web: AkanWebConfig, timings: Map<string, number>): Promise<AkanAppPrepared | null> {
    const artifactWaitMs = awaitsDevArtifact()
      ? await (await import("../hmr/devBaseArtifact")).DevBaseArtifact.arrived({ stopped: () => this.#start.stopHeld })
      : 0;
    if (this.#start.stopHeld) return null;
    if (artifactWaitMs > 0) timings.set("artifact", artifactWaitMs);
    RouteHosts.declare();
    CsrOnlyPages.on = false;
    const storedFiles = StoredFiles.of(api.routes, (route) =>
      ApiRouter.applyGlobalPrefix(this.#owner.prefix, route, api.routeOptions?.[route]),
    );
    if (web.ssr || web.csr) await this.#openSharedFiles();
    const shared = this.#sharedFiles?.start();
    const prepared = web.ssr
      ? await this.#mountPages(api, web, storedFiles, timings)
      : await this.#mountCsrDocument(api, web, storedFiles, timings);
    if (prepared) await shared;
    return prepared;
  }

  async holdBack(api: ApiSurface, web: AkanWebConfig): Promise<AkanAppPrepared> {
    const { WebSurfaceHold } = await import("../routing/webSurfaceHold");
    const prepared = WebMount.#apiOnly(api, {});
    this.#held = { hold: new WebSurfaceHold(), web, prepared };
    return prepared;
  }

  async attach() {
    const held = this.#held;
    if (!held) return;
    const start = performance.now();
    const timings = new Map<string, number>();
    try {
      const prepared = await this.mount(held.prepared, held.web, timings);
      if (!prepared || this.#start.stopHeld) return;
      this.#listener.attachWeb(prepared, this.#router);
      this.#logging.attachWeb(this.#router);
      held.hold.open();
    } catch (error) {
      held.hold.fail(error instanceof Error ? error.message : String(error));
      throw error;
    }
    const stages = [...timings].map(([stage, ms]) => `${stage} ${ms.toFixed(1)}`);
    this.#owner.logger.debug(
      `Web surface attached in ${(performance.now() - start).toFixed(1)}ms (${stages.join(" · ")})`,
    );
  }

  async release(reason: string) {
    await this.#held?.hold.settle(reason);
    this.#held = null;
  }

  dispose() {
    this.#sharedFiles?.stop();
    this.#sharedFiles = null;
    this.#router?.dispose();
    this.#router = null;
  }

  async #openSharedFiles() {
    const { SharedClientFiles } = await import("./sharedClientFiles");
    if (this.#start.stopHeld) return;
    this.#sharedFiles = SharedClientFiles.of(this.#di.ofRole<CacheAdaptor>("cache"), this.#owner.logger);
  }

  async #mountPages(
    api: ApiSurface,
    web: AkanWebConfig,
    storedFiles: StoredFiles | null,
    timings: Map<string, number>,
  ): Promise<AkanAppPrepared | null> {
    const { logger } = this.#owner;
    const start = performance.now();
    const { WebRouter } = await import("./webRouter");
    if (this.#start.stopHeld) return null;
    const router = await WebRouter.create({
      web,
      upgradeHmrWs: (req, data) => this.#listener.upgradeHmrWs(req, data),
    });
    // A build without web artifacts boots the api and warns once rather than restart-looping on the missing file.
    if (!router) {
      this.#owner.web = { ssr: false, csr: false };
      logger.warn("web off: no build artifact under .akan/artifact; serving api only");
      return WebMount.#apiOnly(api, await this.#builtinRoutes.timed(null, timings));
    }
    this.#router = router;
    this.#owner.web = router.web;
    this.#di.getWebsocketAdaptor()?.onPageDrop?.((drop) => router.invalidateRouteCaches(drop));
    logger.verbose(`web on: ssr=${router.web.ssr} csr=${router.web.csr}`);
    const { renderEnvRoutes, hmrHub } = await router.initializeRoute({ storedFiles, sharedFiles: this.#sharedFiles });
    timings.set("web", performance.now() - start);
    return {
      ...api,
      builtinRoutes: await this.#builtinRoutes.timed(router, timings),
      renderEnvRoutes,
      hmrHub,
      webProxyRunner: WebProxyRunner.create(this.#di.webProxies),
    };
  }

  async #mountCsrDocument(
    api: ApiSurface,
    web: AkanWebConfig,
    storedFiles: StoredFiles | null,
    timings: Map<string, number>,
  ): Promise<AkanAppPrepared> {
    const { logger } = this.#owner;
    const csrRouter = web.csr ? await (await import("./webCsrRouter")).WebCsrRouter.create() : null;
    this.#owner.web = { ssr: false, csr: !!csrRouter };
    const apiOnly = WebMount.#apiOnly(api, await this.#builtinRoutes.timed(null, timings));
    if (!csrRouter) {
      if (web.csr) logger.warn("AKAN_CSR is on, but this build has no CSR document to serve: serving the api only");
      else logger.debug("web off: serving api only (AKAN_SSR=false, or a build with `web: false`)");
      return apiOnly;
    }
    logger.verbose("web on: ssr=false csr=true");
    return {
      ...apiOnly,
      renderEnvRoutes: csrRouter.routes({ storedFiles, sharedFiles: this.#sharedFiles }),
      webProxyRunner: WebProxyRunner.create(this.#di.webProxies),
    };
  }

  static #apiOnly(api: ApiSurface, builtinRoutes: AkanAppPrepared["builtinRoutes"]): AkanAppPrepared {
    return { ...api, builtinRoutes, renderEnvRoutes: {}, hmrHub: null, webProxyRunner: null };
  }
}
