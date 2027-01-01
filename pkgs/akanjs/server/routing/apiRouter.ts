import { AkanError, dayjs } from "akanjs/base";
import {
  CookieJar,
  type Logger,
  SessionCookies,
  trimSlashes,
  websocketAuthContract,
  websocketHeartbeatContract,
} from "akanjs/common";
import type { InjectRegistry, LiveRegistry } from "akanjs/service";
import { CrossSiteGuard, isExceptionLike, SignalContext, SignalFailure, type WebsocketReqData } from "akanjs/signal";
import { enclosedCallContract } from "../../common/enclosedCall";
import { websocketBinaryMessageContract, websocketRoomContract } from "../../common/websocketContract";
import { HttpPeer } from "../../signal/httpPeer";
import { RequestTrace } from "../../signal/requestTrace";
import { compressResponse, compressStreamResponse } from "../contentEncoding";
import type { HmrWsData, HmrWsHub } from "../hmr/wsHub";
import { HostedAppSocket } from "../hosted/hostedAppSocket";
import { AppInfo } from "../ops/appInfo";
import { copyBunRequestFields, type WebProxyRunner } from "../proxy";
import { ProxiedAnswer } from "../proxy/proxiedAnswer";
import { SignalResolver } from "../resolver";
import type { HttpRoutes, SignalRouteOptions, WebsocketRoutes } from "../routeTypes";
import { AppWsData } from "./appWsData";
import type { ArrivingBody } from "./arrivingBody";
import { DevSurfacePolicy } from "./devSurfacePolicy";
import { EnclosedCall } from "./enclosedCall";
import type { HostAllowlist } from "./hostAllowlist";
import { ServerLimits } from "./serverLimits";
import { WsCredentialExpiry } from "./wsCredentialExpiry";
import { WsCredentialRevocation } from "./wsCredentialRevocation";
import { WsUpgrade } from "./wsUpgrade";

export interface HmrStateSource {
  readonly state: {
    buildId: number;
    cssAssets?: Record<string, { cssUrl: string; cssRelPath: string }>;
    csrGeneration?: number;
    ssrGeneration?: number;
    ssrEpoch?: number;
    dictionaryStamp?: string;
  };
  /** The browser runtimes dev pages are served with; a tab running others reloads onto them. */
  hmrRuntime?: string;
  /** What a hello waits for: until then this server runs another pages build than the open tabs. */
  replay?: () => Promise<void> | null;
  /** Called before each hello: brings what the state says about the dev registries up to what is on disk. */
  refresh?: () => void;
  /** Sent right after hello: the build statuses failing now, which the socket connected too late to hear. */
  errors?: () => { phase: string }[];
}

export type NonNullHttpRoutes = NonNullable<HttpRoutes>;

export interface ApiRouteInputs {
  prefix: string;
  websocketPrefix: string;
  routes: HttpRoutes;
  builtinRoutes?: HttpRoutes;
  routeOptions?: Record<string, SignalRouteOptions>;
  renderEnvRoutes: HttpRoutes;
  hostedRoutes?: HttpRoutes;
  /** What a socket over the server's caps is answered instead of its upgrade. */
  refuseAppWs?: (req: Request) => Response | null;
  upgradeAppWs: (req: Request, data: AppWsData) => boolean;
  webProxyRunner?: WebProxyRunner | null;
  hostAllowlist?: HostAllowlist | null;
  bodyLimits?: ServerLimits | null;
  /** Off behind the gateway, which already counted the chunked body it streams on. */
  countChunkedBodies?: boolean;
  idleTimeout?: number;
}

type RouteValue = NonNullHttpRoutes[keyof NonNullHttpRoutes];
type RouteHandler = (req: Request) => Response | Promise<Response | undefined> | undefined;

export interface WebsocketHandlersInputs {
  wsRoutes: WebsocketRoutes;
  registry: InjectRegistry;
  live?: LiveRegistry;
  hmrHub: HmrWsHub | null;
  hmrState: HmrStateSource | null;
  logger: Logger;
  onDrain?: () => void;
}

type WsTaggedData = { kind?: string };

export class ApiRouter {
  static readonly unknownNamesLogged = 100;
  // Render-env (CSR/SSR) routes merge last so they can catch-all `/*`.
  static buildRoutes({
    prefix,
    websocketPrefix,
    routes,
    builtinRoutes,
    routeOptions,
    renderEnvRoutes,
    hostedRoutes,
    refuseAppWs,
    upgradeAppWs,
    webProxyRunner,
    hostAllowlist,
    bodyLimits,
    countChunkedBodies = true,
    idleTimeout = 0,
  }: ApiRouteInputs): NonNullHttpRoutes {
    SignalFailure.builtAt = AppInfo.builtAt();
    const endpoints = Object.entries(routes ?? {}).map(
      ([p, handler]) => [ApiRouter.applyGlobalPrefix(prefix, p, routeOptions?.[p]), handler] as const,
    );
    DevSurfacePolicy.checkReserved("An endpoint", [...endpoints, [`${prefix}${websocketPrefix}`, null]]);
    DevSurfacePolicy.checkReserved("A framework route", Object.entries(builtinRoutes ?? {}));
    DevSurfacePolicy.checkReserved("A web route", Object.entries(renderEnvRoutes ?? {}));
    DevSurfacePolicy.checkReserved("A hosted app path", Object.entries(hostedRoutes ?? {}));
    const endpointEntries = endpoints.map(
      ([path, handler]) => [path, ApiRouter.#corsRoute(ApiRouter.#compressRoute(handler))] as const,
    );
    const enclosedEntries = EnclosedCall.routesOf(prefix, endpointEntries);
    const builtinEntries = Object.entries(builtinRoutes ?? {}).map(
      ([path, handler]) => [path, ApiRouter.#compressRoute(handler)] as const,
    );
    const endpointPaths = new Set([
      ...endpointEntries.map(([path]) => path),
      ...builtinEntries.map(([path]) => path),
      ...Object.keys(hostedRoutes ?? {}),
    ]);
    const routeTable = {
      [`${prefix}${websocketPrefix}`]: (req) => {
        //? A socket has no CORS: a page on another origin that opens one reads every room it may subscribe to, and
        //? from the same site (a sibling subdomain, another port) it carries the Lax auth cookie. The browser only
        //? sends Origin; the server is the one to refuse it.
        try {
          CrossSiteGuard.assertOrigin(req, new URL(req.url), "websocket");
        } catch {
          return new Response("Forbidden", { status: 403 });
        }
        const refused = WsUpgrade.isRequested(req) ? refuseAppWs?.(req) : null;
        if (refused) return refused;
        const upgraded = upgradeAppWs(req, AppWsData.fromRequest(req));
        if (upgraded) return;
        if (!WsUpgrade.isRequested(req)) return WsUpgrade.required();
        return new Response("Failed to upgrade to WebSocket", { status: 500 });
      },
      ...enclosedEntries,
      ...Object.fromEntries(endpointEntries),
      ...Object.fromEntries(builtinEntries),
      ...hostedRoutes,
      ...ApiRouter.#refuseUnknownApiPaths(renderEnvRoutes ?? {}, prefix),
    } as NonNullHttpRoutes;
    const proxied = webProxyRunner
      ? ApiRouter.#wrapRoutesWithWebProxy(routeTable, webProxyRunner, prefix, endpointPaths)
      : routeTable;
    const served = ApiRouter.#compressRenderRoutes(proxied, new Set(Object.keys(renderEnvRoutes ?? {})));
    const swept = ApiRouter.#sweepSessionCookies(
      served,
      new Set([...endpointEntries.map(([path]) => path), ...Object.keys(renderEnvRoutes ?? {})]),
    );
    const limited = bodyLimits ? ApiRouter.#limitBodies(swept, bodyLimits, countChunkedBodies) : swept;
    const routed = ApiRouter.#identifyRequests(
      ApiRouter.#dropForgedForwarding(hostAllowlist ? ApiRouter.#guardHosts(limited, hostAllowlist) : limited),
      new Set(Object.keys(hostedRoutes ?? {})),
    );
    return idleTimeout ? ApiRouter.#holdOpen(routed, idleTimeout) : routed;
  }

  //? Outermost, so a wrapper's own refusal names the request too.
  static #identifyRequests(routes: NonNullHttpRoutes, hostedPaths: ReadonlySet<string>): NonNullHttpRoutes {
    return Object.fromEntries(
      Object.entries(routes).map(([path, route]) => {
        if (route instanceof Response) return [path, route];
        const enclosed = enclosedCallContract.calledAt(path);
        const hostedAt = hostedPaths.has(path) ? path.slice(0, path.lastIndexOf("/")) : null;
        const traced = ApiRouter.#mapRoute(route, (handler) => (req) => {
          const trace = RequestTrace.accept(req.headers, HttpPeer.of(req));
          const { method } = (hostedAt ? EnclosedCall.hostedCallOf(req, hostedAt) : enclosed) ?? req;
          return RequestTrace.serve(trace, { method, url: req.url }, enclosed?.pathname ?? path, () => handler(req));
        });
        return [path, traced];
      }),
    );
  }

  static buildWebsocketHandlers({
    wsRoutes,
    registry,
    live,
    hmrHub,
    hmrState,
    logger,
    onDrain,
  }: WebsocketHandlersInputs): Bun.WebSocketHandler<WsTaggedData> {
    const unknownNames = new Set<string>();
    return {
      // The only signal that a backpressured socket has caught up, so a parked frame retries here or on a timer.
      drain: (ws) => (HostedAppSocket.owns(ws) ? HostedAppSocket.drain(ws) : onDrain?.()),
      open: (ws) => {
        if (HostedAppSocket.owns(ws)) return HostedAppSocket.open(ws);
        // HMR and app sockets share this upgrade; HMR ones are tagged `kind: "akan-hmr"` at upgrade time.
        const data = ws.data as WsTaggedData | undefined;
        if (data?.kind === "akan-hmr" && hmrHub && hmrState) {
          const greet = () => ApiRouter.#greetTab(ws as Bun.ServerWebSocket<HmrWsData>, hmrHub, hmrState);
          const replay = hmrState.replay?.();
          if (replay) void replay.then(() => (ws.readyState === WebSocket.OPEN ? greet() : undefined));
          else greet();
          return;
        }
        SignalResolver.handleWsOpen(ws, registry);
        WsCredentialExpiry.watch(ws);
        WsCredentialRevocation.track(ws, (option) => SignalResolver.revalidateWsRooms(ws, registry, live, option));
      },
      message: async (ws, message) => {
        if (HostedAppSocket.owns(ws)) return HostedAppSocket.message(ws, message);
        const data = ws.data as WsTaggedData | undefined;
        if (data?.kind === "akan-hmr") {
          if (typeof message === "string" && typeof hmrHub?.handleMessage === "function") hmrHub.handleMessage(message);
          return;
        }
        //? Named on an error frame, so a client can tell which subscribe or message the refusal answers.
        let failed: { key?: string; requestRoomId?: string; token?: number; traceId?: string } = {};
        const trace = (ws.data as { trace?: RequestTrace | null } | undefined)?.trace;
        try {
          const msg = ApiRouter.#frameOf(message);
          failed = {
            key: msg.key,
            ...(msg.subscribe === true && Array.isArray(msg.data)
              ? { requestRoomId: websocketRoomContract.idOf(msg.key, msg.data), token: msg.token }
              : {}),
          };
          if (msg.key === websocketAuthContract.key) {
            // Must stay synchronous: the next frame (e.g. a subscribe) has to see the new credential.
            AppWsData.applyCredential(AppWsData.of(ws), websocketAuthContract.readJwt(msg.data));
            WsCredentialExpiry.watch(ws);
            //? Closed rather than refused: it leaves every room, and its client comes back by the credential it has now.
            if (!SignalResolver.admitsWsSignIn(ws)) return;
            const revokedRooms = await SignalResolver.revalidateWsRooms(ws, registry, live);
            ws.send(JSON.stringify(websocketAuthContract.makeAck(revokedRooms, msg.token)));
            return;
          }
          if (msg.key === websocketHeartbeatContract.key) {
            ws.send(JSON.stringify(websocketHeartbeatContract.makeAck()));
            return;
          }
          //? Security: an own key only, or a frame keyed `constructor` or `valueOf` finds `Object.prototype`'s member.
          const wsRoute = Object.hasOwn(wsRoutes, msg.key) ? wsRoutes[msg.key] : undefined;
          if (!wsRoute) {
            //? A client bundle older or newer than the server names routes this one lacks: kept visible in the log, once
            //? a name.
            const name = JSON.stringify(msg.key.slice(0, 100));
            if (unknownNames.size < ApiRouter.unknownNamesLogged && !unknownNames.has(name)) {
              unknownNames.add(name);
              logger.warn(`WebSocket route ${name} is not registered`);
            }
            throw new AkanError("routeNotFound", `WebSocket route "${msg.key}" is not registered`, {
              statusCode: 404,
            });
          }
          if (!Array.isArray(msg.data))
            throw new AkanError("invalidMessage", "Message data is not an array", { statusCode: 400 });
          const eventType =
            typeof msg.subscribe === "boolean" ? (msg.subscribe ? "subscribe" : "unsubscribe") : "message";
          const { since, reads } = msg;
          const token = typeof msg.token === "number" ? msg.token : undefined;
          const rejoin = msg.rejoin === true || !!since;
          const frameLength = message.length;
          const call = () => wsRoute(ws, msg.data, eventType, { since, reads, token, rejoin, frameLength });
          const result = await (trace ? RequestTrace.run(trace, call) : call());
          ws.send(JSON.stringify(result));
        } catch (error) {
          if (trace) failed = { ...failed, traceId: trace.traceId };
          if (isExceptionLike(error)) {
            failed = { ...SignalFailure.builtAtFor(error), ...failed };
            ws.send(JSON.stringify({ ...error.toJSON(), ...failed, timestamp: new Date().toISOString() }));
            return;
          }
          if (!SignalContext.wasReported(error) && SignalFailure.generalized(error).statusCode >= 500) {
            logger.error(error instanceof Error ? (error.stack ?? error.message) : String(error));
          }
          // The same generalization the HTTP 500 makes: a socket frame is no less readable by the caller.
          ws.send(JSON.stringify({ ...SignalFailure.body(error), ...failed, at: dayjs() }));
        }
      },
      close: (ws, code, reason) => {
        if (HostedAppSocket.owns(ws)) return HostedAppSocket.close(ws, code, reason);
        const data = ws.data as WsTaggedData | undefined;
        if (data?.kind === "akan-hmr" && hmrHub) {
          hmrHub.detach(ws as Bun.ServerWebSocket<HmrWsData>);
          return;
        }
        WsCredentialExpiry.unwatch(ws);
        WsCredentialRevocation.untrack(ws);
        SignalResolver.handleWsClose(ws, registry, live);
      },
    };
  }

  static #greetTab(ws: Bun.ServerWebSocket<HmrWsData>, hub: HmrWsHub, source: HmrStateSource): void {
    hub.attach(ws);
    source.refresh?.();
    const { state } = source;
    const errors = source.errors?.() ?? [];
    ws.send(
      JSON.stringify({
        type: "hello",
        buildId: state.buildId,
        cssAssets: state.cssAssets,
        csrGeneration: state.csrGeneration,
        ssrGeneration: state.ssrGeneration,
        ssrEpoch: state.ssrEpoch,
        dictionaryStamp: state.dictionaryStamp,
        startedAt: performance.timeOrigin,
        hmrRuntime: source.hmrRuntime,
        ...(source.errors ? { failingPhases: errors.map((status) => status.phase) } : {}),
      }),
    );
    for (const status of errors) ws.send(JSON.stringify(status));
  }

  static #frameOf(message: string | Buffer): WebsocketReqData {
    if (typeof message !== "string") {
      const frame = websocketBinaryMessageContract.decode(message);
      if (!frame) throw new AkanError("invalidMessage", "Message is not JSON or a message frame", { statusCode: 400 });
      return frame;
    }
    let frame: unknown;
    try {
      frame = JSON.parse(message);
    } catch (cause) {
      throw new AkanError("invalidMessage", "Message is not JSON", { statusCode: 400, cause });
    }
    if (!frame || typeof frame !== "object")
      throw new AkanError("invalidMessage", "Message is not an object", { statusCode: 400 });
    const { key } = frame as { key?: unknown };
    if (!key || typeof key !== "string")
      throw new AkanError("invalidMessage", "Message key is required", { statusCode: 400 });
    return frame as WebsocketReqData;
  }

  static applyGlobalPrefix(prefix: string, path: string, options?: SignalRouteOptions): string {
    if (options?.globalPrefix === false) return ApiRouter.#normalizeRoutePath(path);
    return ApiRouter.joinRoutePath(prefix, path);
  }

  static joinRoutePath(prefix: string, path: string): string {
    const normalizedPrefix = ApiRouter.#normalizeRoutePath(prefix).replace(/\/$/, "");
    const normalizedPath = ApiRouter.#normalizeRoutePath(path);
    if (normalizedPrefix === "/") return normalizedPath;
    if (normalizedPath === "/") return normalizedPrefix;
    return `${normalizedPrefix}${normalizedPath}`;
  }

  static #normalizeRoutePath(path: string): string {
    const trimmed = path.trim();
    if (!trimmed || trimmed === "/") return "/";
    return `/${trimSlashes(trimmed)}`;
  }

  static #wrapRoutesWithWebProxy(
    routes: NonNullHttpRoutes,
    runner: WebProxyRunner,
    apiPrefix: string,
    endpointPaths: Set<string>,
  ): NonNullHttpRoutes {
    return Object.fromEntries(
      Object.entries(routes).map(([path, route]) => [
        path,
        endpointPaths.has(path) || ApiRouter.#isApiRoute(path, apiPrefix) || ApiRouter.#isInternalRenderRoute(path)
          ? route
          : ApiRouter.#mapRoute(route, (handler) => async (req) => {
              const result = await runner.run(req);
              if (result.response) return result.response;
              if (result.responseHeaders) ProxiedAnswer.announce(req, result.responseHeaders);
              const response = await handler(copyBunRequestFields(result.request, req));
              if (!response || !result.responseHeaders) return response;
              return ProxiedAnswer.withHeaders(response, result.responseHeaders);
            }),
      ]),
    );
  }

  static readonly #forwardedOrigin = ["x-forwarded-host", "x-forwarded-proto", "x-forwarded-port"] as const;

  //? Any caller can write these to name another host, scheme or port; dropped here, every reader past this point
  //? (origin checks, sub-route hosts, OAuth metadata, the page's public URL) takes them as a trusted hop's.
  static #dropForgedForwarding(routes: NonNullHttpRoutes): NonNullHttpRoutes {
    return Object.fromEntries(
      Object.entries(routes).map(([path, route]) => [
        path,
        route instanceof Response
          ? route
          : ApiRouter.#mapRoute(route, (handler) => (req) => {
              const names = ApiRouter.#forwardedOrigin.filter((name) => req.headers.has(name));
              if (names.length && !SignalContext.isTrustedHop(req)) for (const name of names) req.headers.delete(name);
              return handler(req);
            }),
      ]),
    );
  }

  //? A handler that fails on the cut body may answer it as its own error, so a tripped limit decides the answer.
  static #limitBodies(routes: NonNullHttpRoutes, limits: ServerLimits, countChunked: boolean): NonNullHttpRoutes {
    return Object.fromEntries(
      Object.entries(routes).map(([path, route]) => [
        path,
        route instanceof Response
          ? route
          : ApiRouter.#mapRoute(route, (handler) => (req) => {
              const refused = limits.refuseDeclared(req);
              if (refused) return refused;
              const limit = countChunked && !req.headers.has("content-length") ? limits.bodyLimitOf(req) : null;
              if (limit === null || !req.body) return handler(req);
              let exceeded = false;
              const body = ServerLimits.limitBody(req.body, limit, () => {
                exceeded = true;
              });
              const counted = new Request(req.url, {
                method: req.method,
                headers: req.headers,
                body,
                signal: req.signal,
                duplex: "half",
              } as RequestInit);
              return (async () => {
                try {
                  const response = await handler(copyBunRequestFields(counted, req));
                  return exceeded ? ServerLimits.payloadTooLarge() : response;
                } catch (error) {
                  if (exceeded) return ServerLimits.payloadTooLarge();
                  throw error;
                }
              })();
            }),
      ]),
    );
  }

  //? Outermost: `server.timeout` needs the request Bun dispatched, not a copy a wrapper made.
  static #holdOpen(routes: NonNullHttpRoutes, idleTimeout: number): NonNullHttpRoutes {
    return Object.fromEntries(
      Object.entries(routes).map(([path, route]) => [
        path,
        route instanceof Response
          ? route
          : ApiRouter.#mapRoute(
              route,
              (handler) => (req, server?: Bun.Server<unknown>) =>
                server
                  ? ServerLimits.holdOpen(server, req, idleTimeout, (body) =>
                      body ? ApiRouter.#handReceived(req, body, handler) : handler(req),
                    )
                  : handler(req),
            ),
      ]),
    );
  }

  static async #handReceived(req: Request, body: ArrivingBody, handler: RouteHandler) {
    let received: Request;
    try {
      received = await body.request();
    } catch {
      //? The caller left, or sent nothing until its connection was closed: no one is there to read an answer.
      return new Response(null, { status: 499, headers: { "cache-control": "no-store" } });
    }
    return await handler(copyBunRequestFields(received, req));
  }

  static #guardHosts(routes: NonNullHttpRoutes, allowlist: HostAllowlist): NonNullHttpRoutes {
    return Object.fromEntries(
      Object.entries(routes).map(([path, route]) => [
        path,
        ApiRouter.#mapRoute(route, (handler) => (req) => (allowlist.allows(req) ? handler(req) : allowlist.refuse())),
      ]),
    );
  }

  //? Builtins (`/mcp`, ops, devtools) and the socket are skipped: their callers are not the browser holding the copies.
  static #sweepSessionCookies(routes: NonNullHttpRoutes, sweptPaths: Set<string>): NonNullHttpRoutes {
    return Object.fromEntries(
      Object.entries(routes).map(([path, route]) => [
        path,
        sweptPaths.has(path)
          ? ApiRouter.#mapRoute(route, (handler) => (req) => {
              const cookie = req.headers.get("cookie");
              const duplicates = cookie ? SessionCookies.duplicatesIn(CookieJar.parse(cookie)) : [];
              if (!duplicates.length) return handler(req);
              const url = new URL(req.url);
              const host = ApiRouter.#sweepHost(req, url);
              SessionCookies.report(duplicates, host);
              const sweep = SessionCookies.sweepOf(duplicates, host, url.pathname);
              return (async () => {
                const response = await handler(req);
                return response ? ApiRouter.#withSetCookies(response, sweep) : response;
              })();
            })
          : route,
      ]),
    );
  }

  //? Any caller can send x-forwarded-host; only a trusted hop's (the gateway's, whose replicas see `akan-child` as
  //? Host) names the host the browser addressed.
  static #sweepHost(req: Request, url: URL): string {
    const forwarded = SignalContext.isTrustedHop(req)
      ? req.headers.get("x-forwarded-host")?.split(",")[0]?.trim()
      : undefined;
    return forwarded || req.headers.get("host")?.trim() || url.host;
  }

  static #withSetCookies(response: Response, setCookies: string[]): Response {
    try {
      for (const cookie of setCookies) response.headers.append("Set-Cookie", cookie);
      return response;
    } catch {
      // A fetched Response's headers are immutable; the copy streams the same body.
      const copy = new Response(response.body, response);
      for (const cookie of setCookies) copy.headers.append("Set-Cookie", cookie);
      return copy;
    }
  }

  static #isApiRoute(path: string, apiPrefix: string): boolean {
    const normalized = apiPrefix.replace(/\/$/, "");
    return path === normalized || path.startsWith(`${normalized}/`);
  }

  //? In the page catch-all, not a `${prefix}/*` route of its own, so a web proxy still answers or rewrites it first.
  static #refuseUnknownApiPaths(routes: NonNullHttpRoutes, apiPrefix: string): NonNullHttpRoutes {
    const catchAll = routes["/*"];
    if (!catchAll || !apiPrefix.replace(/\/$/, "")) return routes;
    const refused = ApiRouter.#mapRoute(catchAll, (handler) => (req) => {
      const { pathname } = new URL(req.url);
      if (!ApiRouter.#isApiRoute(pathname, apiPrefix)) return handler(req);
      return SignalFailure.response(new AkanError("routeNotFound", `No endpoint at ${pathname}`, { statusCode: 404 }));
    });
    return { ...routes, "/*": refused };
  }

  static #isInternalRenderRoute(path: string): boolean {
    return path === "/__csr" || path === "/__rsc" || path.startsWith("/__rsc/") || path.startsWith("/_akan/");
  }

  // Signal routes only: web bodies stream and `compressResponse` buffers.
  static #compressRoute(route: RouteValue): RouteValue {
    return ApiRouter.#mapRoute(route, (handler) => async (req) => {
      const response = await handler(req);
      return response ? await compressResponse(req, response) : response;
    });
  }

  // Outside the web proxy, whose answer stands in for the page.
  static #compressRenderRoutes(routes: NonNullHttpRoutes, renderPaths: Set<string>): NonNullHttpRoutes {
    return Object.fromEntries(
      Object.entries(routes).map(([path, route]) => [
        path,
        renderPaths.has(path)
          ? ApiRouter.#mapRoute(route, (handler) => async (req) => {
              const response = await handler(req);
              return response ? compressStreamResponse(req, response) : response;
            })
          : route,
      ]),
    );
  }

  // Signal routes are method maps, so the preflight answers with exactly the verbs the path serves.
  static #corsRoute(route: RouteValue): RouteValue {
    if (!route || typeof route !== "object" || route instanceof Response || "OPTIONS" in route) return route;
    const methods = Object.keys(route);
    const answered = ApiRouter.#mapRoute(route, (handler) => async (req) => {
      const response = await handler(req);
      return response ? CrossSiteGuard.withCors(req, response) : response;
    });
    return { ...answered, OPTIONS: (req: Request) => CrossSiteGuard.preflight(req, methods) };
  }

  //? A static Response is cloned per request once wrapped: a handler hands the same body out only once.
  static #mapRoute(route: RouteValue, wrap: (handler: RouteHandler) => RouteHandler): RouteValue {
    if (typeof route === "function") return wrap(route as RouteHandler);
    if (route instanceof Response) return wrap(() => route.clone());
    if (!route || typeof route !== "object") return route;
    return Object.fromEntries(
      Object.entries(route).map(([method, handler]) => [
        method,
        typeof handler === "function"
          ? wrap(handler as RouteHandler)
          : handler instanceof Response
            ? wrap(() => handler.clone())
            : handler,
      ]),
    ) as RouteValue;
  }
}
