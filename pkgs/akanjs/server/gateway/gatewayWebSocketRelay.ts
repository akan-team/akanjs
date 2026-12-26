import { TrustedProxy } from "akanjs/common";
import { CallerHops } from "../../signal/callerHops";
import { CrossSiteGuard } from "../../signal/CrossSiteGuard";
import { makeAkanChildProxyHeaders } from "../akanAppHeaders";
import { dialWebSocket } from "../dialWebSocket";
import { SocketCaps } from "../routing/socketCaps";
import { WsPipe, type WsPipeData } from "../routing/wsPipe";
import { WsUpgrade } from "../routing/wsUpgrade";
import type { GatewayAnswers } from "./gatewayAnswers";
import type { GatewayChildren } from "./gatewayChildren";
import type { GatewayConfig } from "./gatewayConfig";

export interface GatewayWsData extends WsPipeData {
  childIdx: number;
}

export class GatewayWebSocketRelay {
  readonly #config: GatewayConfig;
  readonly #children: GatewayChildren;
  readonly #answers: GatewayAnswers;
  readonly #caps = new SocketCaps();

  constructor(config: GatewayConfig, children: GatewayChildren, answers: GatewayAnswers) {
    this.#config = config;
    this.#children = children;
    this.#answers = answers;
  }

  upgrade(req: Request, server: Bun.Server<GatewayWsData>): Response | undefined {
    const child = this.#children.pickFederationChild();
    // Prefer the ws port the child actually bound (it may have fallen back); the computed one covers older children.
    const upstream = child?.upstream
      ? (child.wsUpstream ?? this.#config.childUpstreamOf(child.idx, child.role).ws)
      : null;
    if (!child || !upstream)
      return this.#answers.counted("no_replica", new Response("No websocket upstream is ready", { status: 503 }));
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
    const refusal = this.#caps.refusalOf(clientIp);
    if (refusal) return this.#answers.counted(refusal, SocketCaps.answer(refusal));
    const headers = makeAkanChildProxyHeaders(req, child.idx, peer);
    headers.set(CallerHops.header, CallerHops.handedOn(req.headers, peer, this.#config.ownCallKey));
    const upstreamWs = dialWebSocket(`ws://${upstream.host}:${upstream.port}${url.pathname}${url.search}`, { headers });
    // No socket id on this hop: the child mints the one its room bookkeeping and endpoints see.
    const data: GatewayWsData = { childIdx: child.idx, upstream: upstreamWs, pending: [], pendingBytes: 0 };
    const upgraded = server.upgrade(req, { data });
    if (!upgraded) {
      upstreamWs.close();
      return new Response("WebSocket upgrade failed", { status: 500 });
    }
    child.metrics.activeWebSockets = (child.metrics.activeWebSockets ?? 0) + 1;
    this.#caps.enter(data, clientIp);
    return undefined;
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
    this.#caps.leave(ws.data);
  }
}
