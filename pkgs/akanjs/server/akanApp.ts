//? First: the modules below may read the env as they load, so the build's defaults must be in it by then.
import "./lifecycle/loadBuildEnv";
import { AkanError } from "akanjs/base";
import { Logger, TrustedProxy } from "akanjs/common";
import type { AkanIpcMessage } from "akanjs/service";
import { resetEnvCache } from "../base/baseEnv";
import { timerMs } from "../common/timerMs";
import type { BuilderMessage } from "./artifact";
import { ChildSupervisor } from "./gateway/childSupervisor";
import { DevHostChannel } from "./gateway/devHostChannel";
import { GatewayAnswers } from "./gateway/gatewayAnswers";
import { GatewayChildren } from "./gateway/gatewayChildren";
import { type AkanAppOptions, GatewayConfig } from "./gateway/gatewayConfig";
import { GatewayHttpProxy } from "./gateway/gatewayHttpProxy";
import { GatewayLogging } from "./gateway/gatewayLogging";
import { GatewayRooms } from "./gateway/gatewayRooms";
import { GatewayStatus } from "./gateway/gatewayStatus";
import { GatewayWebSocketRelay, type GatewayWsData } from "./gateway/gatewayWebSocketRelay";
import { ListeningPort } from "./gateway/listeningPort";
import { LocalhostHolder } from "./gateway/localhostHolder";
import { OpenRequests } from "./gateway/openRequests";
import { AppTimeZone } from "./lifecycle/appTimeZone";
import { EnvProfile } from "./lifecycle/envProfile";
import { ListenerDrain } from "./lifecycle/listenerDrain";
import { isPortInUseError } from "./lifecycle/portInUse";
import { ProcessExit } from "./lifecycle/processExit";
import { SecretEnv } from "./lifecycle/secretEnv";
import { StartRefusal } from "./lifecycle/startRefusal";
import { AppInfo } from "./ops/appInfo";
import type { OpsHost } from "./ops/opsCommand";
import type { OpsRoute } from "./ops/opsRoute";
import { StatusAccess } from "./ops/statusAccess";
import { OtlpExporter } from "./otlp/otlpExporter";
import { ProcessMetricsCollector } from "./processMetricsCollector";
import type { ArrivingBody } from "./routing/arrivingBody";
import { isDevHosted } from "./routing/devBuild";
import { DevSurfacePolicy } from "./routing/devSurfacePolicy";
import { DevSurfaces } from "./routing/devSurfaces";
import { HostAllowlist } from "./routing/hostAllowlist";
import { OperatorRoutes } from "./routing/operatorRoutes";
import { RouteHosts } from "./routing/routeHosts";
import { ServerLimits } from "./routing/serverLimits";
import { WsUpgrade } from "./routing/wsUpgrade";
import { SelfExec } from "./selfExec";
import { ServerConfig } from "./serverConfig";

export type { AkanAppOptions } from "./gateway/gatewayConfig";

type GatewayRoute = (req: Request, client: string | null) => Response | null;

interface SoloServer {
  start: (options: { listen: boolean }) => Promise<unknown>;
}

interface SoloModule {
  server?: SoloServer;
  app?: SoloServer;
  migrations?: {
    beforeServing?: (server: SoloServer) => Promise<void>;
    tellPending?: (server: SoloServer) => Promise<void>;
  };
}

//? A build has the commands in a file beside main.js, which a copy of single files may leave out.
const runOps = async (argv: string[], host: OpsHost) => {
  const ops = await import("./ops/opsCommand").catch((error: { code?: string; specifier?: string }) => {
    if (error.code !== "ERR_MODULE_NOT_FOUND" || !error.specifier?.startsWith("./")) throw error;
    const missing = error.specifier.slice(2);
    process.stderr.write(
      `ops: ${missing} is missing beside main.js; copy all of dist/apps/<app>, not single files of it.\n`,
    );
    return null;
  });
  return ops ? await ops.OpsCommand.run(argv, host) : 1;
};

export class AkanApp {
  readonly logger = new Logger("AkanApp");
  readonly #config: GatewayConfig;
  readonly #children: GatewayChildren;
  readonly #logging: GatewayLogging;
  readonly #rooms: GatewayRooms;
  readonly #host: DevHostChannel;
  readonly #supervisor: ChildSupervisor;
  readonly #status: GatewayStatus;
  readonly #proxy: GatewayHttpProxy;
  readonly #ws: GatewayWebSocketRelay;
  readonly #answers: GatewayAnswers;
  readonly #open = OpenRequests.fromEnv();
  #server: Bun.Server<GatewayWsData> | null = null;
  #snapshotTimer: Timer | null = null;
  #healthTimer: Timer | null = null;
  #metricsTimer: Timer | null = null;
  #ops: OpsRoute | null = null;
  #hostAllowlist = HostAllowlist.fromEnv();
  //? Under `akan start` the first base build has not written the route hosts yet: a Host refused now may be the app's.
  #routeHostsPending = false;
  readonly #limits = new ServerLimits();
  readonly #statusAccess = StatusAccess.fromEnv();
  readonly #ownRoutes = this.#createOwnRoutes();
  #resolveStopped: (() => void) | null = null;
  #exitAfterStop = false;
  #announces = false;

  constructor(serverPathOrOptions: string | AkanAppOptions = "./server", options: AkanAppOptions = {}) {
    SelfExec.adopt();
    const resolvedOptions = typeof serverPathOrOptions === "string" ? options : serverPathOrOptions;
    const serverPath = typeof serverPathOrOptions === "string" ? serverPathOrOptions : "./server";
    const logger = this.logger;
    const config = new GatewayConfig(serverPath, resolvedOptions);
    const children = new GatewayChildren(logger);
    const logging = new GatewayLogging(config, children, logger);
    const rooms = new GatewayRooms(children, logger);
    const host = new DevHostChannel(children, logger);
    const supervisor = new ChildSupervisor({
      config,
      children,
      rooms,
      logging,
      host,
      logger,
      onMessage: (idx, message, proc) => this.#handleMessage(idx, message, proc),
    });
    const answers = new GatewayAnswers(logger);
    const status = new GatewayStatus({ config, children, rooms, open: this.#open, answers, logger });
    this.#config = config;
    this.#children = children;
    this.#logging = logging;
    this.#rooms = rooms;
    this.#host = host;
    this.#supervisor = supervisor;
    this.#status = status;
    this.#answers = answers;
    this.#proxy = new GatewayHttpProxy({
      config,
      children,
      supervisor,
      status,
      limits: this.#limits,
      open: this.#open,
      answers,
      logger,
    });
    this.#ws = new GatewayWebSocketRelay(config, children, answers);
  }

  async start() {
    if (process.argv[2] === "ops")
      process.exit(await runOps(process.argv.slice(3), { importServer: async () => await this.#importServer() }));
    try {
      await this.#start();
    } catch (error) {
      const refusal = StartRefusal.messageOf(StartRefusal.read(error));
      if (refusal === null) throw error;
      await this.#refuse(refusal);
    }
  }

  //? Told in a line and the process ended: Bun prints an error that is thrown on with the minified code around it.
  async #refuse(message: string) {
    if (this.#children.stopping) return;
    this.logger.error(message);
    await this.stop("start-refused");
    ProcessExit.with(1);
  }

  async #start() {
    //? Security: a profile's env file holds no secret, which its build refuses, so it reads none of the declared names.
    if (!EnvProfile.active()) SecretEnv.check(this.logger);
    AppTimeZone.tell(this.logger);
    this.#config.refuseImpossiblePorts();
    if (this.#config.solo) return await this.#startSolo();
    if (SelfExec.carried)
      throw new AkanError(
        "invalidConfig",
        "A desktop app's server runs in one process, and this one was asked for a gateway and replicas, which would start with the `bun` on the user's PATH: by `replica` or `solo: false` in main.ts, or by AKAN_SOLO=false, an AKAN_REPLICA other than one traffic replica, or AKAN_COMMAND_TYPE=start in its env. Leave them out of the app the desktop build carries.",
      );
    Logger.role = "gateway";
    OtlpExporter.install();
    //? By a name a build replaces, so that a production bundle leaves the import out.
    if (process.env.NODE_ENV !== "production" && this.#config.devHosted) {
      const { DevBuildAnswers } = await import("./gateway/devBuildAnswers");
      this.#answers.dev = new DevBuildAnswers(this.#config);
    }
    await this.#supervisor.prepareRuntimeDir();
    await this.#logging.start();
    for (const notice of [this.#open.shortfall, this.#open.excess]) if (notice) this.logger.warn(notice);
    await this.#startOps();
    //? A stop during the awaits above has already run `stopAll` and the log stop: spawning or listening would outlive
    //? it, and a log file opened since would stay open.
    if (this.#children.stopping) {
      await this.#logging.stop();
      return;
    }
    for (let idx = 0; idx < this.#config.replica.total; idx++) this.#supervisor.spawn(idx);
    try {
      this.#listen();
    } catch (error) {
      const isTaken = isPortInUseError(error);
      if (isTaken) this.#host.reportBackendBuildStatus({ ok: false, message: this.#tellPortTaken() });
      await this.stop("listen-failed");
      if (!isTaken) throw error;
      ProcessExit.with(1);
      return;
    }
    this.#snapshotTimer = setInterval(() => this.#rooms.requestRoomSnapshots(), 30_000);
    this.#healthTimer = setInterval(() => this.#supervisor.checkHealth(), GatewayConfig.healthPingMs);
    this.#metricsTimer ??= ProcessMetricsCollector.startReporting(() => this.#status.reportMetrics());
    process.on("message", (message) => this.#handleHostMessage(message as BuilderMessage));
    process.on("disconnect", () => this.#handleHostDisconnect());
    process.on("SIGINT", () => this.#handleShutdownSignal("SIGINT"));
    process.on("SIGTERM", () => this.#handleShutdownSignal("SIGTERM"));
    await new Promise<void>((resolve) => {
      this.#resolveStopped = resolve;
    });
  }

  // A script boot: replica 0's env, no listener and no parent socket, beside whatever server already serves the app.
  async #importServer() {
    Object.assign(process.env, this.#config.childEnv(0, this.#config.roleOf(0)), { AKAN_COMMAND_TYPE: "script" });
    resetEnvCache();
    return (await import(this.#config.serverPath)) as Awaited<ReturnType<OpsHost["importServer"]>>;
  }

  async #startSolo() {
    const role = this.#config.roleOf(0);
    // A child's env minus `AKAN_CHILD_SOCKET`, whose absence makes `AkanServer` bind `PORT` and own `/_akan/app/*`.
    Object.assign(process.env, this.#config.childEnv(0, role));
    // Anything that read the env before the assignment above cached the prefix it just changed.
    resetEnvCache();
    this.logger.info(`Starting ${role} replica in this process (solo); set AKAN_SOLO=false for the gateway`);
    const mod = (await import(this.#config.serverPath)) as SoloModule;
    const server = mod.server ?? mod.app;
    if (!server?.start) throw new AkanError("invalidArtifact", "server.ts must export server or app with start()");
    await mod.migrations?.beforeServing?.(server);
    try {
      await server.start({ listen: true });
    } catch (error) {
      //? By its port: a service of the app may find one of its own taken.
      if (!isPortInUseError(error) || (error as { port?: unknown }).port !== this.#config.port) throw error;
      this.#tellPortTaken();
      ProcessExit.with(1);
      return;
    }
    void mod.migrations?.tellPending?.(server);
  }

  //? Told in a line and the process ended: Bun prints an error that is thrown on with the minified code around it.
  #tellPortTaken() {
    const { port } = this.#config;
    const message = isDevHosted()
      ? `Port ${port} is already in use — another \`akan start\` or an orphaned gateway may still be running (try: lsof -ti :${port}).`
      : `Port ${port} is already in use, so this server did not start. Stop what listens on it (try: lsof -ti :${port}), or set PORT to another.`;
    this.logger.error(message);
    return message;
  }

  async stop(signal = "SIGTERM") {
    if (this.#children.stopping) return;
    this.#children.markStopping();
    this.#children.fanoutToAll({ type: "leaving", killAt: Date.now() + GatewayConfig.childShutdownWaitMs() });
    for (const timer of [this.#snapshotTimer, this.#healthTimer, this.#metricsTimer]) if (timer) clearInterval(timer);
    this.#snapshotTimer = null;
    this.#healthTimer = null;
    this.#metricsTimer = null;
    const since = performance.now();
    await this.#drain();
    this.#server?.stop(true);
    this.#server = null;
    this.#answers.stop();
    ListeningPort.record(this, undefined);
    await this.#supervisor.stopAll(signal, performance.now() - since);
    await OtlpExporter.shutdown();
    await this.#logging.stop();
    this.#resolveStopped?.();
    this.#resolveStopped = null;
    if (this.#exitAfterStop) process.exit(0);
  }

  async #drain() {
    const server = this.#server;
    if (!server) return;
    await this.#proxy.letGoOfPages();
    const budgetMs = ListenerDrain.budgetOf(ServerConfig.defaultShutdownTimeoutMs());
    const cut = await ListenerDrain.run(server, {
      budgetMs,
      endless: () => this.#logging.stream?.following ?? 0,
      reopen: (port) => this.#serve({ port, hostname: ServerLimits.loopbackHost }),
      announce: this.#announces
        ? (notice, bound) => {
            const { fetch, ...options } = this.#serveOptions();
            bound.reload({ ...options, fetch: notice.handler(fetch) });
          }
        : undefined,
    });
    if (cut) this.logger.warn(`Stopping with ${cut} request(s) unanswered after ${budgetMs}ms`);
  }

  #handleShutdownSignal(signal: NodeJS.Signals) {
    if (this.#children.stopping) process.exit(1);
    this.#exitAfterStop = true;
    this.#announces = signal === "SIGTERM";
    void this.stop(signal).catch((error) => {
      this.logger.error(`Failed to shutdown gateway: ${error instanceof Error ? error.message : String(error)}`);
      process.exit(1);
    });
  }

  // Fires when the dev host dies, even by SIGKILL; exiting keeps a stranded tree from blocking the next `akan start`.
  #handleHostDisconnect() {
    if (this.#children.stopping) return;
    this.logger.warn("Host IPC channel closed; shutting down gateway and children");
    this.#exitAfterStop = true;
    setTimeout(() => process.exit(1), timerMs(GatewayConfig.childShutdownWaitMs() + 5_000));
    void this.stop("ipc-disconnect").catch(() => process.exit(1));
  }

  //* Loaded only when the key is set, so a gateway without an ops channel never evaluates the snapshot code.
  async #startOps() {
    if (!process.env.AKAN_OPS_PUBLIC_KEY?.trim()) return;
    const { OpsRoute } = await import("./ops/opsRoute");
    DevSurfacePolicy.checkReserved("The gateway", [[`${OpsRoute.prefix}*`, null]]);
    this.#ops = OpsRoute.fromEnv({
      detail: () => AppInfo.detail({ serverMode: "gateway", solo: false, replicaIdx: null }),
    });
  }

  #listen() {
    //? Replicas declare the route hosts in their own processes, and here, ahead of them, is where Host is checked.
    if (this.#hostAllowlist?.devDefault) this.#routeHostsPending = !RouteHosts.written(this.#config.artifactDir);
    RouteHosts.declare(this.#config.artifactDir);
    this.#server = this.#serve({ port: this.#config.port, hostname: ServerLimits.listenHostname() });
    ListeningPort.record(this, this.#server.port);
    this.logger.info(`AkanApp gateway is running on port http://localhost:${this.#server.port}`);
    if (isDevHosted() && ServerLimits.listenHostname() === ServerLimits.loopbackHost)
      void LocalhostHolder.tell(Number(this.#server.port), this.logger);
  }

  #serve(at: { port: number | undefined; hostname: string | undefined }) {
    return Bun.serve({ ...at, ...this.#serveOptions() });
  }

  #serveOptions() {
    return {
      idleTimeout: this.#limits.idleTimeout,
      maxRequestBodySize: this.#limits.uploadBodyBytes,
      fetch: (req: Request, server: Bun.Server<GatewayWsData>) =>
        ServerLimits.holdOpen(server, req, this.#limits.idleTimeout, (body) => this.#handleFetch(req, server, body)),
      //? Without it Bun prints the error past the logger and answers a page of its own.
      error: (error: Error) => {
        this.logger.error(`A request failed in the gateway: ${error.stack ?? error.message}`);
        return new Response("Internal Server Error", { status: 500, headers: { "cache-control": "no-store" } });
      },
      websocket: {
        idleTimeout: this.#limits.wsIdleTimeout,
        maxPayloadLength: 16 * 1024 * 1024,
        ...this.#limits.wsSendBuffer,
        open: (ws) => this.#ws.open(ws),
        message: (ws, message) => this.#ws.message(ws, message),
        close: (ws, code, reason) => this.#ws.close(ws, code, reason),
        drain: (ws) => this.#ws.drain(ws),
        data: {} as GatewayWsData,
      } satisfies Bun.WebSocketHandler<GatewayWsData>,
    };
  }

  async #handleFetch(
    req: Request,
    server: Bun.Server<GatewayWsData>,
    body: ArrivingBody | null,
  ): Promise<Response | undefined> {
    if (this.#hostAllowlist && !this.#hostAllowlist.allows(req))
      return this.#routeHostsPending ? this.#answers.noReplica(req, this.#supervisor) : this.#hostAllowlist.refuse();
    const oversized = this.#limits.refuseDeclared(req);
    if (oversized) return this.#answers.counted("too_large", oversized);
    const url = new URL(req.url);
    //? With every dev surface closed, a dev path is one the app does not know, so it gets the replica's ordinary 404.
    if (DevSurfaces.find(url.pathname) && DevSurfacePolicy.anyOpens() && !HostAllowlist.devSurfaces.allows(req))
      return HostAllowlist.devSurfaces.refuse();
    const own = this.#ownRoutes.get(url.pathname)?.(req, AkanApp.#clientOf(req, server));
    if (own) return own;
    if (this.#ops?.matches(url.pathname)) return await this.#ops.handle(req, AkanApp.#clientOf(req, server));
    if (
      this.#config.isWebSocketPath(url.pathname) ||
      (WsUpgrade.isRequested(req) && this.#children.hostsPath(url.pathname))
    )
      return this.#ws.upgrade(req, server);
    const assetResponse = await this.#proxy.serveImmutableArtifact(req, url);
    if (assetResponse) return assetResponse;
    return await this.#proxy.proxyHttp(req, server, body);
  }

  #createOwnRoutes(): ReadonlyMap<string, GatewayRoute> {
    const routes = new Map<string, GatewayRoute>(
      OperatorRoutes.table({
        access: this.#statusAccess,
        health: () => this.#status.healthStatus(),
        ready: () => this.#status.readyStatus(),
        metrics: () => this.#status.metricsStatus(),
        statements: () => this.#status.statementsStatus(),
        info: () => AppInfo.handlePublic(),
        logs: () => this.#logging.stream,
      }),
    );
    const assets = GatewayHttpProxy.immutableRoutes.map((key) => [key, null] as const);
    DevSurfacePolicy.checkReserved("The gateway", [...routes, ...assets]);
    return routes;
  }

  //? The gateway listens on TCP only, so a missing peer is unknown, never the unix-socket hop whose headers count.
  static #clientOf(req: Request, server: Bun.Server<GatewayWsData>) {
    return TrustedProxy.clientAddress(req.headers, server.requestIP(req)?.address);
  }

  #handleMessage(
    idx: number,
    message: AkanIpcMessage | BuilderMessage,
    proc?: Bun.Subprocess<"ignore", "pipe", "pipe">,
  ) {
    const child = this.#children.get(idx);
    if (proc && (!child || child.proc !== proc)) return;
    if (!message || typeof message !== "object") return;
    switch (message.type) {
      case "ready":
        if (!message.webPending) {
          //? Again: under `akan start` this gateway listens before the first base build has written the hosts.
          if (this.#hostAllowlist?.devDefault) RouteHosts.declare(this.#config.artifactDir);
          this.#routeHostsPending = false;
          //? A replica respawned from here on must not wait for an artifact that is already there, or never coming, nor
          //? name the migrations again.
          delete process.env.AKAN_DEV_AWAIT_ARTIFACT;
          delete process.env.AKAN_DEV_MIGRATIONS;
        }
        this.#supervisor.markReady(idx, message);
        return;
      case "pubsub.publish":
        this.#rooms.deliverPubsub(idx, message);
        return;
      case "pubsub.subscribe":
        this.#rooms.subscribe(idx, message);
        return;
      case "pubsub.unsubscribe":
        this.#rooms.removeRoomMembership(idx, message.roomId, message.socketId);
        return;
      case "pubsub.snapshot":
        this.#rooms.replaceRoomSnapshot(idx, message.rooms);
        if (message.liveModels) this.#rooms.setLiveModels(idx, message.liveModels);
        return;
      case "live.change":
        this.#rooms.fanoutLiveChange(idx, message);
        return;
      case "live.mark":
        this.#rooms.fanoutLiveMark(message);
        return;
      case "live.models":
        this.#rooms.setLiveModels(idx, message.models);
        return;
      case "ws.revoke":
      case "pages.drop":
        this.#children.fanoutToFederation(message, idx);
        return;
      case "metrics.report":
        this.#children.updateMetrics(idx, message.metrics);
        return;
      case "log.records":
        this.#logging.hub?.ingestMany(message.records);
        if (message.dropped) this.logger.warn(`Child ${idx} dropped ${message.dropped} log records (ipc backpressure)`);
        return;
      case "health.pong":
        this.#supervisor.markHealthy(idx, message);
        return;
      case "queue.enqueued":
        this.#children.fanoutToBatch({ type: "queue.wake", queue: message.queue, name: message.name });
        return;
      case "error": {
        const refusal = StartRefusal.messageOf(message);
        //? A replica started again reads the same env and the same code, so it would refuse again for as long as it runs.
        const isFinal = refusal !== null && !StartRefusal.mayPass(message);
        if (isFinal && !this.#config.devHosted && !this.#children.anyReady) {
          void this.#refuse(refusal);
          return;
        }
        this.logger.error(refusal ?? (message.stack || message.message));
        if (child) child.lastErrorMessage = this.#answers.dev?.explained(message.message) ?? message.message;
        if (child && proc) void this.#supervisor.scheduleRestart(child, proc, "child-error");
        return;
      }
      case "build-route":
      case "build-csr":
      case "build-graph":
        if (child) this.#host.forwardBuilderReq(child, message);
        return;
    }
  }

  #handleHostMessage(message: BuilderMessage) {
    if (!message || typeof message !== "object") return;
    switch (message.type) {
      case "pages-updated":
        //? A replica respawned from here on boots without it, and has it replayed once it is ready.
        process.env.AKAN_DEV_AWAIT_REPLAY = "1";
        this.#children.fanoutToFederation(message);
        return;
      case "build-status":
        this.#answers.dev?.noteBuild(message.data);
        this.#children.fanoutToFederation(message);
        return;
      case "builder-ready":
      case "invalidate":
      case "css-updated":
      case "csr-updated":
      case "ssr-updated":
        this.#children.fanoutToFederation(message);
        return;
      case "build-route-res":
      case "build-csr-res":
      case "build-graph-res":
        this.#host.forwardBuilderRes(message);
        return;
    }
  }
}
