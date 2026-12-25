import type { AkanWebConfig, AkanWebOption } from "akanjs";
import {
  AkanError,
  type BackendEnv,
  type BaseEnv,
  DatabaseModes,
  getApiPrefix,
  getEnv,
  getWsPrefix,
} from "akanjs/base";
import { Logger } from "akanjs/common";
import {
  type Adaptor,
  type AdaptorCls,
  type DatabaseConfig,
  ServerHold,
  type Service,
  type ServiceCls,
  type SolidConfig,
} from "akanjs/service";
import type { ServerSignal, ServerSignalCls } from "akanjs/signal";
import { replicaIdxOf } from "../common/replicaIdx";
import { timerMs } from "../common/timerMs";
import { CrossSiteGuard } from "../signal/CrossSiteGuard";
import type { AkanLib, AkanLibProps } from "./akanLib";
import { getWebConfigFromEnv } from "./buildArtifact";
import { ConfiguredSingletons } from "./configuredSingletons";
import { DiLifecycle } from "./di/diLifecycle";
import type { StartProblem } from "./di/startCheck";
import { HostedApps } from "./hosted/hostedApps";
import { ListenerDrain } from "./lifecycle/listenerDrain";
import { ParentChannel } from "./lifecycle/parentChannel";
import { ShutdownManager } from "./lifecycle/shutdownManager";
import { StartGuard } from "./lifecycle/startGuard";
import { type StopMessage, StopTime } from "./lifecycle/stopTime";
import { ServerLogging } from "./logging/serverLogging";
import { AgentTools, type McpAuthOption, type McpRouter } from "./mcp";
import { type McpEnvOption, McpServerEnv, type McpServerOption } from "./mcp/mcpServerOption";
import type { JobQueue } from "./metrics/queueGauges";
import { statementMetrics } from "./metrics/statementMetrics";
import { OtlpExporter } from "./otlp/otlpExporter";
import { WebProxyRunner } from "./proxy";
import { CsrOnlyPages } from "./proxy/csrOnlyPages";
import { SignalResolver } from "./resolver";
import { ApiRouter } from "./routing/apiRouter";
import { BuiltinRoutes } from "./routing/builtinRoutes";
import { RouteHosts } from "./routing/routeHosts";
import { type AkanAppPrepared, ServerListener } from "./routing/serverListener";
import type { WebSurfaceHold } from "./routing/webSurfaceHold";
import { WsCredentialRevocation } from "./routing/wsCredentialRevocation";
import { ServerConfig } from "./serverConfig";
import { awaitsDevArtifact } from "./serverEnv";
import { ServerMetrics } from "./serverMetrics";
import { StoredFiles } from "./web/storedFiles";
import type { WebRouter } from "./web/webRouter";

export interface AkanServerProps extends AkanLibProps {
  env?: BackendEnv;
  prefix?: string;
  websocketPrefix?: string;
  openapi?: boolean;
}

export interface AkanServerOptions {
  openapi?: boolean;
  /**
   * `/mcp` is mounted by default, on an edge server only when asked for here or by `AKAN_MCP=true`; `false` takes it
   * off, and the object form carries the rest of its settings.
   */
  mcp?: boolean | McpServerOption;
  /** Boot only these modules and what they reach; omitted or empty mounts every enabled module. */
  modules?: string[];
  /** Mount these whatever their `enabled` or `operationMode` says: how a test server reaches a gated module. */
  enableModules?: string[];
  /** Mount all but these and whatever reaches them; applied after `modules`, so one named by both stays out. */
  disableModules?: string[];
  /** Like `disableModules`, by owning lib, so it does not drift as the lib gains modules. */
  disableLibs?: string[];
}

export interface AkanServerConsoleInfo {
  name: string;
  status: AkanServer["status"];
  serverMode: AkanServer["serverMode"];
  env: Pick<BaseEnv, "appName" | "environment" | "operationMode" | "repoName" | "serveDomain" | "databaseMode">;
  services: string[];
  signals: string[];
  adaptors: string[];
  uses: string[];
  serviceStages: string[][];
  adaptorStages: string[][];
}

const apiOnlyOf = (base: ApiSurface, builtinRoutes: AkanAppPrepared["builtinRoutes"]): AkanAppPrepared => ({
  ...base,
  builtinRoutes,
  renderEnvRoutes: {},
  hmrHub: null,
  webProxyRunner: null,
});

export class AkanServer {
  status: "stopped" | "initializing" | "initialized" | "starting" | "running" | "stopping" = "stopped";
  #prepared: AkanAppPrepared | null = null;
  #webRouter: WebRouter | null = null;
  #webHold: { hold: WebSurfaceHold; web: AkanWebConfig } | null = null;
  readonly logger: Logger;
  readonly name: string;
  readonly libs: AkanLib[];
  readonly env: BackendEnv;
  prefix = getApiPrefix();
  websocketPrefix = getWsPrefix();
  openapi = ServerConfig.isEnvEnabled("AKAN_OPENAPI", "AKAN_PUBLIC_OPENAPI");
  // Default-on: MCP exposure follows guards, and an opt-in switch is one most deployments would never find.
  mcp = McpServerEnv.enabled();
  mcpReadOnly = McpServerEnv.readOnly();
  mcpAuth: McpAuthOption = McpServerEnv.auth();
  mcpOption: McpEnvOption = McpServerEnv.option();
  serverMode: "federation" | "batch" | "all";
  /** Resolved at `init`: what this process actually serves, after env and artifact availability. */
  web: AkanWebConfig = getWebConfigFromEnv();
  modules: string[];
  disableModules: string[];
  disableLibs: string[];
  shutdownTimeoutMs = ServerConfig.defaultShutdownTimeoutMs();

  #di: DiLifecycle;
  readonly #initTimings = new Map<string, number>();
  readonly #logging: ServerLogging;
  readonly #hosted: HostedApps | null;
  readonly #listener: ServerListener;
  readonly #metrics: ServerMetrics;
  readonly #parent: ParentChannel;
  readonly #builtinRoutes: BuiltinRoutes;
  readonly #start: StartGuard;
  readonly #time = new StopTime(() => this.shutdownTimeoutMs);
  #schedules = true;
  constructor(
    name = "AkanServer",
    env: BackendEnv = {},
    serverMode: "federation" | "batch" | "all" = (process.env.SERVER_MODE as
      | "federation"
      | "batch"
      | "all"
      | undefined) ?? "all",
    ...libsOrOptions: (AkanLib | AkanServerOptions)[]
  ) {
    const { libs, options } = ServerConfig.splitLibsAndOptions(libsOrOptions);
    // No gateway socket: this process owns `/_akan/app/*` and the rotating log the gateway would have handled.
    const solo = !process.env.AKAN_CHILD_SOCKET;
    this.name = name;
    this.logger = new Logger(name);
    this.#logging = new ServerLogging(solo, this.logger);
    this.#start = new StartGuard(this.logger, () => this.#teardown());
    this.libs = libs;
    this.env = libs.reduce((current, lib) => lib.option.resolveEnv(current), { ...env });
    //? An edge server runs on premises for its own screens and machines: no agent there is one to serve unasked.
    if (ServerConfig.isEdge(this.env) && !McpServerEnv.forced()) this.mcp = false;
    this.openapi = options?.openapi ?? this.openapi;
    // Each lib's `option.ts` in mount order, the app's last, and an option passed here over all of them.
    ConfiguredSingletons.apply(
      libs.map((lib) => lib.option),
      this.env,
    );
    libs.forEach((lib) => {
      const mcp = lib.option.getMcp(this.env);
      if (mcp !== undefined) this.setMcp(mcp);
    });
    this.setMcp(options?.mcp ?? this.mcp);
    this.serverMode = serverMode;
    // `AKAN_MODULES` is how a gateway hands its own `modules` option to the child that mounts the container.
    this.modules = options?.modules ?? ServerConfig.envList("AKAN_MODULES") ?? [];
    this.disableModules = options?.disableModules ?? ServerConfig.envList("AKAN_DISABLE_MODULES") ?? [];
    this.disableLibs = options?.disableLibs ?? ServerConfig.envList("AKAN_DISABLE_LIBS") ?? [];
    this.#di = new DiLifecycle(
      {
        env: this.env,
        modules: this.modules,
        enableModules: options?.enableModules,
        disableModules: this.disableModules,
        disableLibs: this.disableLibs,
      },
      ...libs,
    );
    const webRouter = () => this.#webRouter;
    this.#hosted = HostedApps.from(
      libs.flatMap((lib) => lib.option.getHostedApps()),
      this.logger,
    );
    this.#listener = new ServerListener(this, this.#di, solo, this.#hosted);
    this.#metrics = new ServerMetrics(this, this.#listener, webRouter);
    this.#parent = new ParentChannel(this, this.#logging, webRouter, () =>
      this.#webHold?.hold.pending ? "starting" : (this.#webRouter?.rscWorkerStatus ?? null),
    );
    this.#builtinRoutes = new BuiltinRoutes({
      owner: this,
      di: this.#di,
      solo,
      listener: this.#listener,
      metrics: this.#metrics,
      logging: this.#logging,
    });
  }
  setPrefix(prefix: string) {
    assertStopped(this.status, "Route prefix");
    this.prefix = ServerConfig.requireRoutePrefix(prefix, "prefix");
    return this;
  }
  setWebsocketPrefix(websocketPrefix: string) {
    assertStopped(this.status, "Websocket prefix");
    this.websocketPrefix = ServerConfig.requireRoutePrefix(websocketPrefix, "websocketPrefix");
    return this;
  }
  setOpenApi(openapi = true) {
    assertStopped(this.status, "OpenAPI config");
    this.openapi = openapi;
    return this;
  }
  /** Narrows the web surface; never widens it past what the build produced. */
  setWeb(web: AkanWebOption = true) {
    assertStopped(this.status, "Web config");
    this.web = ServerConfig.narrowWeb(this.web, web);
    return this;
  }
  setMcp(mcp: boolean | McpServerOption = true) {
    assertStopped(this.status, "MCP config");
    // An object without `enabled` only configures the surface, and the env switch can only narrow.
    const requested = typeof mcp === "boolean" ? mcp : (mcp.enabled ?? this.mcp);
    this.mcp = requested && McpServerEnv.enabled();
    if (typeof mcp === "boolean") return this;
    const { enabled: _enabled, readOnly, auth, excludeSignals, excludeEndpoints, shelves, ...rest } = mcp;
    if (readOnly !== undefined) this.mcpReadOnly = readOnly;
    if (auth) this.mcpAuth = { ...this.mcpAuth, ...ServerConfig.defined(auth) };
    const added = (current: string[] | undefined, names: string[] | undefined) =>
      names ? [...new Set([...(current ?? []), ...names])] : current;
    this.mcpOption = ServerConfig.defined({
      ...this.mcpOption,
      ...ServerConfig.defined(rest),
      excludeSignals: added(this.mcpOption.excludeSignals, excludeSignals),
      excludeEndpoints: added(this.mcpOption.excludeEndpoints, excludeEndpoints),
      shelves: shelves ? { ...this.mcpOption.shelves, ...shelves } : this.mcpOption.shelves,
    });
    return this;
  }
  /** The router `/mcp` is served by once routes are built; `null` before, or when MCP is off. */
  get mcpRouter(): McpRouter | null {
    return this.#builtinRoutes.mcpRouter;
  }
  setDatabaseConfig(database: DatabaseConfig) {
    assertStopped(this.status, "Database config");
    this.env.database = database;
    return this;
  }
  setSolidConfig(solid: SolidConfig) {
    assertStopped(this.status, "Solid config");
    this.env.solid = solid;
    return this;
  }
  setShutdownTimeout(timeoutMs: number) {
    this.shutdownTimeoutMs = timerMs(timeoutMs);
    return this;
  }

  get<Srv extends ServiceCls>(cls: Srv): InstanceType<Srv>;
  get<Sig extends ServerSignalCls>(cls: Sig): InstanceType<Sig>;
  get<Adp extends AdaptorCls>(cls: Adp): InstanceType<Adp>;
  get(cls: ServiceCls | ServerSignalCls | AdaptorCls): Service | ServerSignal | Adaptor {
    assertCanGet(this.status);
    return this.#di.getByClass(cls);
  }

  getService<T = Service>(refName: string): T {
    assertCanGet(this.status, "Service", refName);
    return this.#di.getService<T>(refName);
  }

  getSignal<T = ServerSignal>(refName: string): T {
    assertCanGet(this.status, "Server signal", refName);
    return this.#di.getSignal<T>(refName);
  }

  getAdaptor<T = Adaptor>(refName: string): T {
    assertCanGet(this.status, "Adaptor", refName);
    return this.#di.getAdaptor<T>(refName);
  }

  /** The queue its jobs go to, with the name of each, whatever this process runs of them. */
  jobQueue(): JobQueue {
    assertCanGet(this.status);
    return this.#di.jobQueue();
  }

  inspectConsole(): AkanServerConsoleInfo {
    assertCanGet(this.status);
    const env = getEnv();
    return {
      name: this.name,
      status: this.status,
      serverMode: this.serverMode,
      env: {
        appName: env.appName,
        environment: env.environment,
        operationMode: env.operationMode,
        repoName: env.repoName,
        serveDomain: env.serveDomain,
        databaseMode: env.databaseMode,
      },
      services: [...this.#di.registry.serviceCls.keys()].sort((a, b) => a.localeCompare(b)),
      signals: [...this.#di.registry.serverSignalCls.keys()].sort((a, b) => a.localeCompare(b)),
      adaptors: [...this.#di.registry.adaptorCls.keys()].sort((a, b) => a.localeCompare(b)),
      uses: [...this.#di.registry.uses.keys()].sort((a, b) => a.localeCompare(b)),
      serviceStages: this.#di.hierarchy.serviceStages.map((stage) => [...stage]),
      adaptorStages: this.#di.hierarchy.adaptorStages.map((stage) => [...stage]),
    };
  }

  /** What `start` would refuse, found without starting: it opens no database, port or outside service. */
  async startProblems(): Promise<StartProblem[]> {
    const declared = process.env.AKAN_DATABASE_MODES?.trim();
    const modes = declared ? DatabaseModes.parseList(declared, "AKAN_DATABASE_MODES") : DatabaseModes.all;
    return await this.#di.startProblems([...modes]);
  }

  async init(option: { routes?: boolean; web?: AkanWebOption } = {}) {
    return await this.#initialize(option, false);
  }

  /**
   * Opens the database alone, for a command that only reads it beside the server that serves the app: no service and
   * no adaptor of the app starts, so `get` answers for the database. `models` opens each model's store as well.
   */
  async openDatabase(option: { models?: boolean } = {}) {
    return await this.#openOnly(async () => await this.#di.initializeDatabase(option));
  }

  /** Opens the queue alone, as `openDatabase` does the database: its jobs can be read and put back, and none runs here. */
  async openQueue() {
    return await this.#openOnly(async () => await this.#di.initializeQueue());
  }

  async #openOnly(initialize: () => Promise<void>) {
    assertStopped(this.status);
    this.status = "initializing";
    const open = async () => {
      await initialize().catch((error: unknown) => {
        this.status = "stopped";
        throw error;
      });
      this.status = "initialized";
    };
    await this.#start.unwound(() => this.#start.stoppedDuring(open));
    return this;
  }

  async #initialize(option: { routes?: boolean; web?: AkanWebOption }, listensBeforeWeb: boolean) {
    assertStopped(this.status);
    ServerConfig.assertPrefixClearsBasePaths(this.prefix);
    const start = performance.now();
    this.#initTimings.clear();
    const init = () => this.#init(option, listensBeforeWeb);
    if (await this.#start.unwound(() => this.#start.stoppedDuring(init))) return this;
    const stages = [...this.#di.initTimings, ...this.#initTimings].map(([stage, ms]) => `${stage} ${ms.toFixed(1)}`);
    this.logger.debug(`Initialized in ${(performance.now() - start).toFixed(1)}ms (${stages.join(" · ")})`);
    return this;
  }

  async #init(
    { routes: initRoutes = true, web }: { routes?: boolean; web?: AkanWebOption },
    listensBeforeWeb: boolean,
  ) {
    this.status = "initializing";
    AgentTools.provide(this.#di, this);
    const { routes, wsRoutes, routeOptions } = await this.#di.initializeAll().catch((error: unknown) => {
      //? The container unwinds a failed init itself, so no teardown after it may destroy it a second time.
      this.status = "stopped";
      throw error;
    });
    if (this.#start.stopHeld) return this;
    if (!initRoutes) {
      this.#prepared = null;
      this.status = "initialized";
      return this;
    }
    const requestedWeb = ServerConfig.narrowWeb(this.web, web);
    //? Beside the first base build the api listens now, and a request it does not route waits for the artifact.
    if (listensBeforeWeb && awaitsDevArtifact()) {
      const { WebSurfaceHold } = await import("./routing/webSurfaceHold");
      this.#webHold = { hold: new WebSurfaceHold(), web: requestedWeb };
      this.#prepared = apiOnlyOf({ routes, wsRoutes, routeOptions }, {});
      this.status = "initialized";
      return this;
    }
    const prepared = await this.#mountWeb({ routes, wsRoutes, routeOptions }, requestedWeb);
    if (!prepared) return this;
    this.#prepared = prepared;
    this.status = "initialized";
    return this;
  }

  async #mountWeb(base: ApiSurface, requestedWeb: AkanWebConfig): Promise<AkanAppPrepared | null> {
    const artifactWaitMs = awaitsDevArtifact()
      ? await (await import("./hmr/devBaseArtifact")).DevBaseArtifact.arrived({ stopped: () => this.#start.stopHeld })
      : 0;
    if (this.#start.stopHeld) return null;
    if (artifactWaitMs > 0) this.#initTimings.set("artifact", artifactWaitMs);
    RouteHosts.declare();
    CsrOnlyPages.on = false;
    const storedFiles = StoredFiles.of(base.routes, (route) =>
      ApiRouter.applyGlobalPrefix(this.prefix, route, base.routeOptions?.[route]),
    );
    if (!requestedWeb.ssr) {
      const csrOnly = requestedWeb.csr ? await (await import("./web/webCsrRouter")).WebCsrRouter.create() : null;
      this.web = { ssr: false, csr: !!csrOnly };
      const apiOnly = apiOnlyOf(base, this.#builtinRoutes.timed(null, this.#initTimings));
      if (!csrOnly) {
        if (requestedWeb.csr)
          this.logger.warn("AKAN_CSR is on, but this build has no CSR document to serve: serving the api only");
        else this.logger.debug("web off: serving api only (AKAN_SSR=false, or a build with `web: false`)");
        return apiOnly;
      }
      this.logger.verbose("web on: ssr=false csr=true");
      return {
        ...apiOnly,
        renderEnvRoutes: csrOnly.routes({ storedFiles }),
        webProxyRunner: WebProxyRunner.create(this.#di.webProxies),
      };
    }
    const webStart = performance.now();
    const { WebRouter } = await import("./web/webRouter");
    if (this.#start.stopHeld) return null;
    const webRouter = await WebRouter.create({
      web: requestedWeb,
      upgradeHmrWs: (req, data) => this.#listener.upgradeHmrWs(req, data),
    });
    // A build without web artifacts boots the api and warns once rather than restart-looping on the missing file.
    if (!webRouter) {
      this.web = { ssr: false, csr: false };
      this.logger.warn("web off: no build artifact under .akan/artifact; serving api only");
      return apiOnlyOf(base, this.#builtinRoutes.timed(null, this.#initTimings));
    }
    this.#webRouter = webRouter;
    this.web = webRouter.web;
    this.logger.verbose(`web on: ssr=${this.web.ssr} csr=${this.web.csr}`);
    const { renderEnvRoutes, hmrHub } = await webRouter.initializeRoute({ storedFiles });
    this.#initTimings.set("web", performance.now() - webStart);
    return {
      ...base,
      builtinRoutes: this.#builtinRoutes.timed(webRouter, this.#initTimings),
      renderEnvRoutes,
      hmrHub,
      webProxyRunner: WebProxyRunner.create(this.#di.webProxies),
    };
  }

  async listen() {
    const prepared = this.#prepared;
    if (this.status !== "initialized" || !prepared)
      throw new AkanError("notInitialized", "AkanServer is not able to listen. Call `init` first.");
    return await this.#start.unwound(() => this.#becomeRunning({ listen: prepared }));
  }

  async #becomeRunning({ listen }: { listen: AkanAppPrepared | null }) {
    this.status = "starting";
    Logger.role = this.serverMode;
    OtlpExporter.install();
    if (await this.#start.stoppedDuring(() => this.#logging.startTransport(listen ? this.#webRouter : null)))
      return this;
    if ((listen || this.#schedules) && (await this.#start.stoppedDuring(() => this.#di.serveAll()))) return this;
    if (listen) this.#logging.startFileLogging(this.serverMode);
    const bound = listen ? this.#listener.listen(listen, this.#webRouter, this.#webHold?.hold ?? null) : null;
    this.status = "running";
    this.#metrics.start(this.#di.jobQueue());
    if (this.#schedules) this.#di.registerSchedule(this.serverMode);
    if (bound)
      this.logger.verbose(
        `🚀 ${this.name} is running on ${bound.unix ? `unix://${bound.unix}` : `port ${bound.port}`}`,
      );
    this.#sendReady(bound);
    if (bound) void this.#hosted?.restore();
    if (bound && this.#webHold) {
      if (await this.#start.stoppedDuring(() => this.#attachWeb())) return this;
      this.#sendReady(bound);
    }
    if (this.#schedules && this.status === "running") await this.#di.runSchedulerInit();
    ShutdownManager.register(this.logger, async (signal) => {
      if (signal && (await this.#parent.leadsStop())) return await Promise.withResolvers<void>().promise;
      //? A replica's callers are the gateway's, which has told them before it asks the replica to stop.
      if (signal === "SIGTERM" && !process.env.AKAN_CHILD_SOCKET) this.#listener.announceLeaving();
      await this.stop();
    });
    return this;
  }

  async #attachWeb() {
    const held = this.#webHold;
    const base = this.#prepared;
    if (!held || !base) return;
    const start = performance.now();
    this.#initTimings.clear();
    try {
      const prepared = await this.#mountWeb(base, held.web);
      if (!prepared || this.#start.stopHeld) return;
      this.#prepared = prepared;
      this.#listener.attachWeb(prepared, this.#webRouter);
      this.#logging.attachWeb(this.#webRouter);
      held.hold.open();
    } catch (error) {
      held.hold.fail(error instanceof Error ? error.message : String(error));
      throw error;
    }
    const stages = [...this.#initTimings].map(([stage, ms]) => `${stage} ${ms.toFixed(1)}`);
    this.logger.debug(`Web surface attached in ${(performance.now() - start).toFixed(1)}ms (${stages.join(" · ")})`);
  }

  #sendReady(bound: { unix?: string; port?: number } | null) {
    const self = {
      pid: process.pid,
      replicaIdx: replicaIdxOf(process.env.AKAN_REPLICA_IDX) ?? 0,
      role: this.serverMode,
    };
    if (!bound) return this.#parent.sendReady({ type: "ready", ...self });
    const { unix, port } = bound;
    const wsPort = this.#listener.wsPort;
    this.#parent.sendReady({
      type: "ready",
      ...self,
      upstream: unix ? { type: "unix", socketPath: unix } : { type: "tcp", host: "127.0.0.1", port: Number(port) },
      wsUpstream: typeof wsPort === "number" ? { type: "tcp", host: "127.0.0.1", port: wsPort } : undefined,
      crossSite: CrossSiteGuard.option(),
      rscWorker: this.#parent.rscWorker(),
      ...(this.#webHold?.hold.pending ? { webPending: true } : {}),
      ...(this.#hosted ? { hostedPaths: this.#hosted.paths } : {}),
    });
  }

  /**
   * `listen: false` serves no HTTP and still runs the internals, as a batch replica does; `schedules: false` runs
   * none of them (init, interval, cron, queue workers), as a test or a script wants.
   */
  async start({ listen, web, schedules }: { listen?: boolean; web?: AkanWebOption; schedules?: boolean } = {}) {
    this.#schedules = schedules ?? true;
    const isNoListenCommand = process.env.AKAN_COMMAND_TYPE === "script" || process.env.AKAN_COMMAND_TYPE === "console";
    const shouldListen = (listen ?? !isNoListenCommand) && this.serverMode !== "batch";
    //? Before init: once an adaptor listens for `message`, Bun emits `disconnect` at the close only to listeners there.
    if (shouldListen || !isNoListenCommand) this.#parent.register((message) => this.#stopTold(message));
    await this.#initialize({ routes: shouldListen, web }, shouldListen);
    if (this.#parent.gone || this.status !== "initialized") return this;
    if (shouldListen) return this.listen();
    return await this.#start.unwound(async () => {
      const websocket = this.#di.getWebsocketAdaptor();
      if (websocket) {
        SignalResolver.setLocalPublish(
          (roomId, data) => this.#listener.publishLocal(roomId, data),
          websocket,
          this.#di.live,
        );
        WsCredentialRevocation.use(websocket);
      }
      if (!isNoListenCommand) return await this.#becomeRunning({ listen: null });
      this.status = "running";
      return this;
    });
  }
  stop(): Promise<void> {
    return this.#start.stop(() => this.status === "running" || this.status === "initialized");
  }

  //? Ahead of the stop: until the parent asks for it, what it still answers may use up all the time a job could have.
  #stopTold(message: StopMessage) {
    if (!this.#time.told(message)) return;
    if (this.status === "running") this.#time.begin();
    if (this.status === "running" || this.status === "stopping") void this.#leave();
  }

  //? Not left to `destroyAll`, which closes the database before the queue: neither depends on the other.
  #leave(): Promise<void> {
    this.#hosted?.leaving(this.#time.hostedMs);
    return this.#di.settleJobs(this.#time.workMs);
  }

  async #settleHeldWork() {
    const jobsSettled = this.#leave();
    await this.#listener.drain(
      Math.min(ListenerDrain.budgetOf(this.shutdownTimeoutMs), this.#time.workMs),
      () => this.#logging.stream?.following ?? 0,
    );
    this.#listener.close();
    await this.#hosted?.stop(this.#time.hostedMs);
    if (!(await ServerHold.settled(this.#time.workMs)))
      this.logger.warn(`Stopping with work still held: ${ServerHold.reasons.join(", ")}`);
    await jobsSettled;
  }

  async #teardown() {
    if (this.status === "stopped") return;
    const now = performance.now();
    this.#time.begin();
    try {
      this.logger.info("Shutting down gracefully...");
      this.status = "stopping";
      this.#metrics.stop();
      this.#di.getWebsocketAdaptor()?.clearEventHandler();
      await this.#webHold?.hold.settle("the server stopped before the first base build finished");
      this.#webHold = null;
      await this.#settleHeldWork();

      this.#webRouter?.dispose();
      this.#webRouter = null;
      await statementMetrics.planCheck?.flush();
      await withShutdownTimeout(this.#di.destroyAll(), this.#time);
      this.#prepared = null;
      this.status = "stopped";
      this.logger.info(`Shutdown completed successfully in ${Math.round(performance.now() - now)}ms`);
    } catch (error) {
      //? The failure line that reaches the gateway: logging closes below, before a caller could log its own.
      this.logger.error(`Error during shutdown: ${error instanceof Error ? error.message : String(error)}`);
      this.status = "stopped";
      throw error;
    } finally {
      const flushMs = Math.min(OtlpExporter.shutdownBudgetMs, this.#time.flushMs);
      await OtlpExporter.shutdown(ServerConfig.exportFlushBudgetMs(now, flushMs));
      // Last, so the lines above still have a hub — and in ndjson mode a stdout — to reach.
      await this.#logging.stop();
    }
  }
}

type ApiSurface = Pick<AkanAppPrepared, "routes" | "routeOptions" | "wsRoutes">;

const assertStopped = (status: AkanServer["status"], what?: string) => {
  if (status === "stopped") return;
  throw new AkanError(
    "alreadyInitialized",
    what ? `${what} must be set before app initialization.` : "AkanServer is not able to init. It is already running.",
  );
};

const assertCanGet = (status: AkanServer["status"], type = "Dependency", refName?: string) => {
  if (status === "initialized" || status === "running") return;
  const target = refName ? `${type} "${refName}"` : type;
  throw new AkanError(
    "notInitialized",
    `${target} is not initialized while AkanServer status is "${status}". ` +
      "Call server.start() or server.init() first.",
  );
};

const withShutdownTimeout = async <T>(promise: Promise<T>, { wholeMs, cleanupMs }: StopTime) => {
  let timeout: Timer | null = null;
  try {
    return await Promise.race([
      promise,
      new Promise<T>((_, reject) => {
        timeout = setTimeout(
          () => reject(new AkanError("shutdownTimeout", `Shutdown timed out after ${wholeMs}ms`)),
          cleanupMs,
        );
      }),
    ]);
  } finally {
    if (timeout) clearTimeout(timeout);
  }
};
