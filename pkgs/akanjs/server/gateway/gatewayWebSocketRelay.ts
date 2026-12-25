import { TrustedProxy } from "akanjs/common";
import { CrossSiteGuard } from "../../signal/CrossSiteGuard";
import { makeAkanChildProxyHeaders } from "../akanAppHeaders";
import { dialWebSocket } from "../dialWebSocket";
import { WsPipe, type WsPipeData } from "../routing/wsPipe";
import { WsUpgrade } from "../routing/wsUpgrade";
import type { GatewayChildren } from "./gatewayChildren";
import type { GatewayConfig } from "./gatewayConfig";

export interface GatewayWsData extends WsPipeData {
  childIdx: number;
  clientIp: string | null;
}

export class GatewayWebSocketRelay {
  readonly #config: GatewayConfig;
  readonly #children: GatewayChildren;
  readonly #wsCaps = {
    total: GatewayWebSocketRelay.#positiveIntEnv("AKAN_MAX_WEBSOCKETS"),
    perIp: GatewayWebSocketRelay.#positiveIntEnv("AKAN_MAX_WEBSOCKETS_PER_IP"),
  };
  #wsOpen = 0;
  readonly #wsOpenByIp = new Map<string, number>();

  constructor(config: GatewayConfig, children: GatewayChildren) {
    this.#config = config;
    this.#children = children;
  }

  upgrade(req: Request, server: Bun.Server<GatewayWsData>): Response | undefined {
    const child = this.#children.pickFederationChild();
    // Prefer the ws port the child actually bound (it may have fallen back); the computed one covers older children.
    const upstream = child?.upstream
      ? (child.wsUpstream ?? this.#config.childUpstreamOf(child.idx, child.role).ws)
      : null;
    if (!child || !upstream) return new Response("No websocket upstream is ready", { status: 503 });
    const url = new URL(req.url);
    //? Once upgraded here, a replica's refusal can only close the socket: the browser has to see the 403 from this hop.
    try {
      CrossSiteGuard.assertOrigin(req, url, url.pathname === "/_akan/hmr" ? "hmr" : "websocket");
    } catch {
      return new Response("Forbidden", { status: 403 });
    }
    if (!WsUpgrade.isRequested(req)) return WsUpgrade.required();
    const peer = server.requestIP(req) ?? undefined;
    const clientIp = TrustedProxy.clientAddress(req.headers, peer?.address);
    const refused = this.#refuseWebSocket(clientIp);
    if (refused) return refused;
    const upstreamWs = dialWebSocket(`ws://${upstream.host}:${upstream.port}${url.pathname}${url.search}`, {
      headers: makeAkanChildProxyHeaders(req, child.idx, peer),
    });
    // No socket id on this hop: the child mints the one its room bookkeeping and endpoints see.
    const upgraded = server.upgrade(req, {
      data: { childIdx: child.idx, upstream: upstreamWs, clientIp, pending: [], pendingBytes: 0 },
    });
    if (!upgraded) {
      upstreamWs.close();
      return new Response("WebSocket upgrade failed", { status: 500 });
    }
    child.metrics.activeWebSockets = (child.metrics.activeWebSockets ?? 0) + 1;
    this.#wsOpen += 1;
    if (clientIp) this.#wsOpenByIp.set(clientIp, (this.#wsOpenByIp.get(clientIp) ?? 0) + 1);
    return undefined;
  }

  #refuseWebSocket(clientIp: string | null): Response | null {
    const headers = { "cache-control": "no-store" };
    if (this.#wsCaps.total && this.#wsOpen >= this.#wsCaps.total)
      return new Response("Too many open websockets", { status: 503, headers });
    if (this.#wsCaps.perIp && clientIp && (this.#wsOpenByIp.get(clientIp) ?? 0) >= this.#wsCaps.perIp)
      return new Response("Too many open websockets from this address", { status: 429, headers });
    return null;
  }

  static #positiveIntEnv(name: string): number | null {
    const value = Number(process.env[name]);
    return Number.isInteger(value) && value > 0 ? value : null;
  }

  open(ws: Bun.ServerWebSocket<GatewayWsData>) {
    WsPipe.open(ws);
  }

  message(ws: Bun.ServerWebSocket<GatewayWsData>, message: string | ArrayBuffer | Uint8Array) {
    WsPipe.message(ws, message);
  }

  drain(ws: Bun.ServerWebSocket<GatewayWsData>) {
    WsPipe.drain(ws);
  }

  close(ws: Bun.ServerWebSocket<GatewayWsData>, code: number, reason: string) {
    WsPipe.close(ws, code, reason);
    const child = this.#children.get(ws.data.childIdx);
    if (child) child.metrics.activeWebSockets = Math.max(0, (child.metrics.activeWebSockets ?? 1) - 1);
    this.#wsOpen = Math.max(0, this.#wsOpen - 1);
    const { clientIp } = ws.data;
    const remaining = clientIp ? (this.#wsOpenByIp.get(clientIp) ?? 1) - 1 : 0;
    if (clientIp && remaining > 0) this.#wsOpenByIp.set(clientIp, remaining);
    else if (clientIp) this.#wsOpenByIp.delete(clientIp);
  }
}
