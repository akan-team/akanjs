import {
  type AppBuild,
  bearerTokenOf,
  clientAddressFromHeaders,
  clientPortFromHeaders,
  CookieJar,
  forwardedHeaders,
  isAuthTokenKey,
  readSessionToken,
  websocketCredentialContract,
} from "akanjs/common";

import { appBuildContract } from "../../common/appBuild";
import { CallerHops } from "../../signal/callerHops";
import { HostContext } from "../../signal/hostContext";
import { HttpPeer } from "../../signal/httpPeer";
import { RequestTrace } from "../../signal/requestTrace";

const CREDENTIAL_HEADERS = ["authorization", "cookie", "user-agent"] as const;

// Copies only the needed headers: retaining the whole Request would pin it for the socket's life.
export class AppWsData {
  static fromRequest(req: Request): AppWsData {
    const headers = new Headers();
    // Forwarded headers exist only at the handshake; behind the gateway `ws.remoteAddress` is the gateway.
    for (const key of [...CREDENTIAL_HEADERS, ...forwardedHeaders]) {
      const value = req.headers.get(key);
      if (value) headers.set(key, value);
    }
    const data = new AppWsData(headers);
    data.host = HostContext.read(req.headers);
    data.peer = HttpPeer.of(req);
    data.hops = CallerHops.of(req);
    data.appBuild = appBuildContract.read(new URL(req.url).searchParams.get(appBuildContract.socketParam));
    return data;
  }
  static of(ws: Bun.ServerWebSocket<unknown>): AppWsData {
    return ws.data as AppWsData;
  }
  static applyCredential(data: AppWsData, jwt: string | null) {
    if (jwt) data.headers.set("authorization", `Bearer ${jwt}`);
    else {
      data.headers.delete("authorization");
      // Swept by key shape, not this app's key: the copied jar is the host's and may hold the legacy global key.
      data.#setCookieHeader(data.jar.without(isAuthTokenKey).toHeader());
    }
    data.account = undefined;
  }
  createdAt: number;
  headers: Headers;
  jar: CookieJar;
  account?: unknown;
  /** What this app's host said about the caller at the handshake (`HostContext`); `null` for none. */
  host: unknown = null;
  //? Security: taken here, never from `ws.remoteAddress`, which is missing alike on a unix socket, whose forwarded
  //? headers count, and on a TCP one that has closed, whose do not.
  peer: ReturnType<typeof HttpPeer.of>;
  hops: CallerHops | null = null;
  appBuild: AppBuild | null = null;
  // Per-connection, process-local (a reconnect gets a new one): never a caller identity; survives credential swaps.
  socketId: string;
  /** The handshake's trace: every frame of the socket is a span of its own under this one id. */
  trace: RequestTrace | null = RequestTrace.current() ?? null;
  // Trusts the handshake headers blindly (a child's socket came through the gateway, which settled trust);
  // endpoints read `SignalContext.getClientIp`, which asks the peer first.
  get ip(): string | null {
    return clientAddressFromHeaders(this.headers);
  }
  get port(): number | null {
    return clientPortFromHeaders(this.headers);
  }
  //? The bearer first: `__auth` sets one over the handshake cookie, which stays in the jar.
  credentialToken(): string | null {
    return bearerTokenOf(this.headers.get("authorization")) ?? readSessionToken(this.jar).token ?? null;
  }
  credentialExpiresAt(): number | null {
    const token = this.credentialToken();
    return token ? websocketCredentialContract.expiresAtOf(token) : null;
  }
  constructor(headers: Headers) {
    this.createdAt = Date.now();
    this.headers = headers;
    this.jar = CookieJar.parse(headers.get("cookie"));
    this.socketId = Bun.randomUUIDv7();
  }
  #setCookieHeader(cookie: string) {
    if (cookie) this.headers.set("cookie", cookie);
    else this.headers.delete("cookie");
    this.jar = CookieJar.parse(cookie);
  }
}
