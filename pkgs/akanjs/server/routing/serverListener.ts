import { AkanError } from "akanjs/base";
import type { Logger } from "akanjs/common";
import type { WebsocketAdaptor } from "akanjs/service";
import { HttpPeer } from "../../signal/httpPeer";
import { SignalContext } from "../../signal/signalContext";
import { AKAN_CHILD_HOST } from "../akanAppHeaders";
import type { AkanServer } from "../akanServer";
import { BinaryPubsub } from "../binaryPubsub";
import type { DiLifecycle } from "../di/diLifecycle";
import type { HmrWsData, HmrWsHub } from "../hmr/wsHub";
import type { HostedApps } from "../hosted/hostedApps";
import type { HostedWsData } from "../hosted/hostedAppSocket";
import type { LeavingNotice } from "../lifecycle/leavingNotice";
import { ListenerDrain } from "../lifecycle/listenerDrain";
import { isPortInUseError } from "../lifecycle/portInUse";
import type { WebProxyRunner } from "../proxy";
import { SignalResolver } from "../resolver";
import type { HttpRoutes, LocalPublish, SignalRoutes, WebsocketRoutes } from "../routeTypes";
import type { WebRouter } from "../web/webRouter";
import { ApiRouter, type NonNullHttpRoutes } from "./apiRouter";
import type { AppWsData } from "./appWsData";
import { HostAllowlist } from "./hostAllowlist";
import { localRoomsOf } from "./localRooms";
import { RoomReplay } from "./roomReplay";
import { ServerLimits } from "./serverLimits";
import { SocketCaps } from "./socketCaps";
import type { WebSurfaceHold } from "./webSurfaceHold";
import { WsCredentialRevocation } from "./wsCredentialRevocation";

export interface AkanAppPrepared {
  routes: SignalRoutes["routes"];
  routeOptions: SignalRoutes["routeOptions"];
  wsRoutes: WebsocketRoutes;
  builtinRoutes: HttpRoutes;
  renderEnvRoutes: HttpRoutes;
  hmrHub: HmrWsHub | null;
  webProxyRunner: WebProxyRunner | null;
}

type ListenerOwner = Pick<AkanServer, "name" | "logger" | "prefix" | "websocketPrefix">;
type AppServer = Bun.Server<AppWsData | HmrWsData | HostedWsData>;

interface ListenSite {
  unix: string | undefined;
  limits: ServerLimits;
  hostAllowlist: HostAllowlist | null;
  idleTimeout: number;
  hold: WebSurfaceHold | null;
}

export class ServerListener {
  readonly #owner: ListenerOwner;
  readonly #logger: Logger;
  readonly #di: DiLifecycle;
  readonly #solo: boolean;
  readonly #hosted: HostedApps | null;
  //? Behind the gateway it is the gateway that counts, and every socket here is one it has let in.
  readonly #socketCaps: SocketCaps | null;
  readonly #binaryPubsub = new BinaryPubsub();
  #server: AppServer | null = null;
  #wsServer: AppServer | null = null;
  #localPublish: LocalPublish | null = null;
  #roomReplay: RoomReplay | null = null;
  #websocket: WebsocketAdaptor | null = null;
  #site: ListenSite | null = null;
  #own: AppServer | null = null;
  #reopen: ((port: number | undefined) => AppServer) | null = null;
  #announce: ((notice: LeavingNotice, bound: AppServer) => void) | null = null;
  #announces = false;
  #attached: { main: NonNullHttpRoutes; ws: NonNullHttpRoutes | null } | null = null;

  constructor(owner: ListenerOwner, di: DiLifecycle, solo: boolean, hosted: HostedApps | null = null) {
    this.#owner = owner;
    this.#logger = owner.logger;
    this.#di = di;
    this.#solo = solo;
    this.#hosted = hosted;
    this.#socketCaps = solo ? new SocketCaps() : null;
  }

  get port() {
    return this.#server?.port;
  }

  get wsPort() {
    return this.#wsServer?.port;
  }

  get coalescedCount() {
    return this.#binaryPubsub.coalescedCount;
  }

  get replayBytes() {
    return this.#roomReplay?.bytes ?? 0;
  }

  get liveRoomCount() {
    return this.#di.live.syncHub.roomCount;
  }

  get pubsubBufferedCount() {
    return this.#websocket?.bufferedCount;
  }

  //? Bun throws when `upgrade()` runs on a server that did not receive the request, and behind the gateway an HMR
  //? socket arrives at the TCP ws server, the one of the two that knows its peer.
  upgradeHmrWs(req: Request, data: HmrWsData) {
    return (
      (this.#wsServer?.requestIP(req as Bun.BunRequest) ? this.#wsServer : this.#server)?.upgrade(req, { data }) ??
      false
    );
  }

  publishLocal(roomId: string, data: Parameters<LocalPublish>[1]) {
    this.#localPublish?.(roomId, data);
  }

  listen(prepared: AkanAppPrepared, webRouter: WebRouter | null, hold: WebSurfaceHold | null = null) {
    const port = process.env.AKAN_CHILD_SOCKET
      ? undefined
      : Number(process.env.AKAN_CHILD_WS_PORT || process.env.PORT || 8282);
    const unix = process.env.AKAN_CHILD_SOCKET || undefined;
    this.#logger.verbose(`${this.#owner.name} is serving on ${unix ? `unix://${unix}` : `port ${port}`}`);
    const limits = new ServerLimits();
    const site: ListenSite = {
      unix,
      limits,
      //? Behind the gateway the Host a child sees is the gateway's hop, so only a server bound to TCP checks it.
      hostAllowlist: unix ? null : HostAllowlist.fromEnv(),
      //? Off on the gateway's socket: it bounds each client, and a pooled keep-alive this side closed would answer 502.
      idleTimeout: unix ? 0 : limits.idleTimeout,
      hold,
    };
    this.#site = site;
    const websocket = this.#websocketHandlers(prepared, webRouter, limits);
    const hostname = ServerLimits.listenHostname();
    const routes = this.#routeTable(site, prepared, "main");
    const options = { idleTimeout: site.idleTimeout, maxRequestBodySize: limits.uploadBodyBytes, websocket };
    const serve = () =>
      Bun.serve({ ...options, ...(unix ? { unix } : { port, hostname }), routes } as Parameters<typeof Bun.serve>[0]);
    this.#server = unix ? ServerLimits.serveOwnerOnly(unix, serve) : serve();
    if (unix && process.env.AKAN_CHILD_WS_PORT) this.#serveWsFallback(site, prepared, websocket);

    const server = this.#server;
    const wsServer = this.#wsServer;
    //? `requestIP` answers `null` for a unix socket and for a request this server never received alike; only the
    //? first is a local hop, and on TCP a request with no socket behind it must not read as one.
    if (!unix)
      this.#reopen = (ownPort) => {
        const at = { port: ownPort, hostname: ServerLimits.loopbackHost };
        //? Bound before its routes load, in one tick: loading them first leaves the port closed to a page's call.
        const own: AppServer = Bun.serve({ ...options, ...at, fetch: () => new Response(null, { status: 503 }) });
        own.reload({ routes: this.#attached?.main ?? routes, websocket } as Parameters<AppServer["reload"]>[0]);
        this.#own = own;
        return own;
      };
    this.#announce = (notice, bound) => {
      const main = notice.routes(this.#attached?.main ?? routes);
      bound.reload({ routes: main, websocket } as Parameters<AppServer["reload"]>[0]);
    };
    SignalContext.setHttpPeerResolver(
      (req) =>
        server?.requestIP(req as Bun.BunRequest) ??
        this.#own?.requestIP(req as Bun.BunRequest) ??
        (unix ? null : undefined),
    );
    HttpPeer.hangUp = (req) => {
      for (const bound of [server, wsServer, this.#own]) bound?.timeout(req, 1);
    };
    this.#publishHmr(prepared.hmrHub);
    this.#bindLocalPublish(server, wsServer);
    return { unix, port };
  }

  //? Before the hold opens: a held HMR upgrade must meet the websocket handlers that know its data.
  attachWeb(prepared: AkanAppPrepared, webRouter: WebRouter | null) {
    const held = this.#site;
    if (!held) return;
    const site: ListenSite = { ...held, hold: null };
    this.#site = site;
    const websocket = this.#websocketHandlers(prepared, webRouter, site.limits);
    const main = this.#routeTable(site, prepared, "main");
    const ws = this.#wsServer ? this.#routeTable(site, prepared, "ws") : null;
    this.#attached = { main, ws };
    this.#server?.reload({ routes: main, websocket } as Parameters<AppServer["reload"]>[0]);
    if (ws) this.#wsServer?.reload({ routes: ws, websocket } as Parameters<AppServer["reload"]>[0]);
    this.#publishHmr(prepared.hmrHub);
  }

  /** Has the coming `drain` answer on for a moment, telling whoever asks to go elsewhere. */
  announceLeaving() {
    this.#announces = true;
  }

  async drain(budgetMs: number, endless: () => number) {
    if (!this.#server) return;
    const cut = await ListenerDrain.run(this.#server, {
      budgetMs,
      endless,
      reopen: this.#reopen ?? undefined,
      announce: this.#announces ? (this.#announce ?? undefined) : undefined,
    });
    if (cut) this.#logger.warn(`Stopping with ${cut} request(s) unanswered after ${budgetMs}ms`);
  }

  close() {
    this.#server?.stop(true);
    this.#wsServer?.stop(true);
    this.#server = null;
    this.#wsServer = null;
    this.#site = null;
    this.#own = null;
    this.#reopen = null;
    this.#announce = null;
    this.#attached = null;
    SignalContext.setHttpPeerResolver(null);
    HttpPeer.hangUp = null;
  }

  #websocketHandlers(prepared: AkanAppPrepared, webRouter: WebRouter | null, limits: ServerLimits) {
    const handlers = ApiRouter.buildWebsocketHandlers({
      wsRoutes: prepared.wsRoutes,
      registry: this.#di.registry,
      live: this.#di.live,
      hmrHub: prepared.hmrHub,
      hmrState: webRouter
        ? {
            state: webRouter.renderState,
            refresh: () => webRouter.refreshHmrState(),
            errors: () => webRouter.hmrBuildErrors(),
            hmrRuntime: webRouter.hmrRuntime,
          }
        : null,
      logger: this.#logger,
      onDrain: () => this.#binaryPubsub.flush(),
    });
    return {
      ...handlers,
      close: (ws, code, reason) => {
        this.#socketCaps?.leave(ws.data);
        return handlers.close?.(ws as Parameters<NonNullable<typeof handlers.close>>[0], code, reason);
      },
      ...limits.wsSendBuffer,
      idleTimeout: limits.wsIdleTimeout,
      data: {},
    } as Bun.WebSocketHandler<AppWsData | HmrWsData | HostedWsData>;
  }

  //? Entered ahead of the upgrade, inside which a socket may open and close already.
  #upgrade(kind: "main" | "ws", req: Request, data: AppWsData | HostedWsData): boolean {
    this.#socketCaps?.enter(data, SignalContext.clientIpOf(req));
    const isUpgraded = (kind === "main" ? this.#server : this.#wsServer)?.upgrade(req, { data }) ?? false;
    if (!isUpgraded) this.#socketCaps?.leave(data);
    return isUpgraded;
  }

  #refuseSocket(req: Request): Response | null {
    const refusal = this.#socketCaps?.refusalOf(SignalContext.clientIpOf(req)) ?? null;
    return refusal && SocketCaps.answer(refusal);
  }

  #routeTable(site: ListenSite, prepared: AkanAppPrepared, kind: "main" | "ws"): NonNullHttpRoutes {
    //? Only the gateway dials the ws port, at the loopback address the ready message names. A page on a name
    //? rebound to 127.0.0.1 reaches it too, with its own name as Host, which the gateway's hop never carries.
    const allowlist = kind === "main" ? site.hostAllowlist : new HostAllowlist([AKAN_CHILD_HOST]);
    const { hold } = site;
    const refuse = (req: Request) => this.#refuseSocket(req);
    const upgrade = (req: Request, data: AppWsData | HostedWsData) => this.#upgrade(kind, req, data);
    const routes = ApiRouter.buildRoutes({
      prefix: this.#owner.prefix,
      websocketPrefix: this.#owner.websocketPrefix,
      routes: prepared.routes,
      builtinRoutes: prepared.builtinRoutes,
      routeOptions: prepared.routeOptions,
      renderEnvRoutes: prepared.renderEnvRoutes,
      hostedRoutes: this.#hosted?.routes({ refuse, upgrade }),
      refuseAppWs: refuse,
      upgradeAppWs: upgrade,
      webProxyRunner: prepared.webProxyRunner,
      hostAllowlist: hold ? null : allowlist,
      bodyLimits: site.limits,
      countChunkedBodies: !site.unix,
      idleTimeout: site.idleTimeout,
    });
    if (!hold) return routes;
    const held = hold.route(() => this.#attached?.[kind] ?? null);
    return hold.guard({ ...routes, "/*": held } as NonNullHttpRoutes, allowlist, held);
  }

  #serveWsFallback(
    site: ListenSite,
    prepared: AkanAppPrepared,
    websocketHandlers: Bun.WebSocketHandler<AppWsData | HmrWsData | HostedWsData>,
  ) {
    const preferredWsPort = Number(process.env.AKAN_CHILD_WS_PORT);
    const wsServeOptions = (port: number) => ({
      idleTimeout: 0,
      port,
      hostname: "127.0.0.1",
      routes: this.#routeTable(site, prepared, "ws"),
      websocket: websocketHandlers,
    });
    try {
      this.#wsServer = Bun.serve(wsServeOptions(preferredWsPort));
    } catch (error) {
      if (!isPortInUseError(error)) throw error;
      // A stale replica may hold the preferred port; the gateway routes to the port the ready message reports.
      this.#logger.warn(`ws port ${preferredWsPort} is in use; falling back to an ephemeral port`);
      this.#wsServer = Bun.serve(wsServeOptions(0));
    }
    this.#logger.verbose(`${this.#owner.name} websocket fallback is serving on port ${this.#wsServer.port}`);
  }

  #publishHmr(hmrHub: HmrWsHub | null) {
    const server = this.#server;
    const wsServer = this.#wsServer;
    hmrHub?.setPublisher((topic, payload) => {
      server?.publish(topic, payload);
      wsServer?.publish(topic, payload);
    });
  }

  #bindLocalPublish(server: AppServer | null, wsServer: AppServer | null) {
    const websocket = this.#di.getWebsocketAdaptor();
    if (!websocket) throw new AkanError("invalidConfig", "WebSocket Redis adaptor is not registered");
    this.#binaryPubsub.setServers(server, wsServer);
    const subscribed = (roomId: string) =>
      (server?.subscriberCount(roomId) ?? 0) + (wsServer?.subscriberCount(roomId) ?? 0) > 0;
    const roomReplay = new RoomReplay({ vouches: RoomReplay.vouchesFor(websocket, this.#solo), subscribed });
    const rooms = localRoomsOf({
      servers: [server, wsServer],
      replay: roomReplay,
      binary: this.#binaryPubsub,
      subscribed,
      coalesces: (roomId) => SignalResolver.coalescesRoom(roomId),
    });
    SignalResolver.setLocalPublish(rooms.publish, websocket, this.#di.live, roomReplay, rooms.resync);
    WsCredentialRevocation.use(websocket);
    this.#localPublish = rooms.publish;
    this.#roomReplay = roomReplay;
    this.#websocket = websocket;
  }
}
