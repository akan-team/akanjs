import { getApiPrefix } from "akanjs/base";
import { Err } from "akanjs/common";
import type { SerializedEndpoint } from "akanjs/signal";
import { appBuildContract } from "../../common/appBuild";
import { HttpClient } from "./httpClient";
import { notedOldPage } from "./oldPage";
import type { ErrorConstructor } from "./remoteError";
import { makeWsUri, normalizeOrigin, sameOrigin } from "./requestScope";
import { serverSwitched } from "./serverSwitched";
import { shellAppBuild } from "./shellAppBuild";
import { WsClient } from "./wsClient";
import type { WsClientOptions } from "./wsClientOptions";

//* The server a `FetchClient` calls, its socket there, and one more socket per `FetchPolicy.origin` it was asked for.
export class FetchTarget {
  origin: string;
  http: HttpClient;
  readonly ws: WsClient;
  readonly #originWs = new Map<string, WsClient>();
  #wsOptions: WsClientOptions = {};
  readonly #ErrorCls?: ErrorConstructor;

  constructor(origin: string, ErrorCls?: ErrorConstructor) {
    this.origin = origin;
    this.http = new HttpClient(origin);
    this.ws = FetchTarget.#socketOf(FetchTarget.#ownWsUri(origin), ErrorCls);
    this.#ErrorCls = ErrorCls;
  }

  get wsOptions(): WsClientOptions {
    return this.#wsOptions;
  }

  configureWs(options: WsClientOptions) {
    this.#wsOptions = { ...this.#wsOptions, ...options };
    this.ws.configure(options);
    for (const ws of this.#originWs.values()) ws.configure(options);
  }

  baseUrlOf(endpoint: SerializedEndpoint, origin?: string) {
    if (endpoint.globalPrefix !== false) return origin;
    const base = (origin ?? this.origin).replace(/\/$/, "");
    const apiPrefix = getApiPrefix();
    return base.endsWith(apiPrefix) ? base.slice(0, -apiPrefix.length) : base;
  }

  // A socket's URL is fixed, so `FetchPolicy.origin` gets a socket of its own, connected on first use.
  wsOf(origin?: string) {
    if (!origin || sameOrigin(origin, this.origin)) return this.ws;
    const target = normalizeOrigin(origin);
    const cached = this.#originWs.get(target);
    if (cached) return cached;
    const ws = FetchTarget.#socketOf(makeWsUri(target), this.#ErrorCls).configure(this.#wsOptions);
    this.#originWs.set(target, ws);
    ws.connect();
    return ws;
  }

  disconnect() {
    this.ws.destroy();
    for (const ws of this.#originWs.values()) ws.destroy();
    this.#originWs.clear();
  }

  //? Security: an answer to a request sent before the switch would land in the next server's session, so every one
  //? still out is abandoned; the HTTP client is a new one, keeping only the budget and retry policy.
  retarget(origin: string) {
    const http = new HttpClient(origin);
    http.setTimeout(this.http.timeout);
    http.setRetry(this.http.retry);
    this.http.abort(serverSwitched());
    this.http = http;
    this.origin = origin;
    this.ws.retarget(FetchTarget.#ownWsUri(origin));
  }

  static #socketOf(uri: string, ErrorCls: ErrorConstructor = Err) {
    return new WsClient(uri, { fromJSON: (payload) => notedOldPage(ErrorCls.fromJSON(payload), payload, uri) });
  }

  static #ownWsUri(origin: string) {
    const app = shellAppBuild();
    return `${makeWsUri(origin)}${app ? `?${appBuildContract.socketParam}=${encodeURIComponent(app)}` : ""}`;
  }
}
