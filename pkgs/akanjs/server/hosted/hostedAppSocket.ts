import { CrossSiteGuard } from "../../signal/CrossSiteGuard";
import { dialWebSocket } from "../dialWebSocket";
import { WsPipe, type WsPipeData } from "../routing/wsPipe";
import type { HostedApp, HostedAppLease } from "./hostedApp";
import { HostedAppRelay } from "./hostedAppRelay";

export interface HostedWsData extends WsPipeData {
  kind: "akan-hosted";
  release: () => void;
}

export interface HostedWsSite {
  /** What a socket over the server's caps is answered instead of its upgrade. */
  refuse?: (req: Request) => Response | null;
  upgrade: (req: Request, data: HostedWsData) => boolean;
}

export class HostedAppSocket {
  static readonly kind = "akan-hosted";

  static owns(ws: Bun.ServerWebSocket<unknown>): ws is Bun.ServerWebSocket<HostedWsData> {
    return (ws.data as { kind?: string } | undefined)?.kind === HostedAppSocket.kind;
  }

  static async upgrade(
    req: Request,
    app: HostedApp,
    target: string,
    headers: Headers,
    { refuse, upgrade }: HostedWsSite,
  ): Promise<Response | undefined> {
    //? Once upgraded here, the app's refusal can only close the socket: the browser has to see the 403 from this hop.
    try {
      CrossSiteGuard.assertOrigin(req, new URL(req.url), "websocket");
    } catch {
      return new Response("Forbidden", { status: 403 });
    }
    const refused = refuse?.(req);
    if (refused) return refused;
    //? Security: Bun resolves `..`, `%2e%2e` and `\` in a `ws+unix:` URL as parts of the socket's path, which would
    //? dial another app's socket. A parsed request path holds none of them; the dial is not left to rely on that.
    if (/(^|\/)(\.|%2e){2}(\/|$)|\\/i.test(target.split("?", 1)[0] ?? ""))
      return new Response("Not Found", { status: 404 });
    let lease: HostedAppLease;
    try {
      lease = await app.enter();
    } catch {
      return HostedAppRelay.unavailable(req, HostedAppRelay.notUp(app));
    }
    //? Bun refuses a `ws+unix:` URL holding a backslash, and dials the same Windows socket spelled with slashes.
    const socketPath = process.platform === "win32" ? lease.socketPath.replaceAll("\\", "/") : lease.socketPath;
    const upstream = dialWebSocket(`ws+unix://${socketPath}:${target}`, { headers });
    const data: HostedWsData = {
      kind: HostedAppSocket.kind,
      upstream,
      pending: [],
      pendingBytes: 0,
      release: lease.release,
    };
    if (upgrade(req, data)) return undefined;
    upstream.close();
    lease.release();
    return new Response("WebSocket upgrade failed", { status: 500 });
  }

  static open(ws: Bun.ServerWebSocket<HostedWsData>) {
    WsPipe.open(ws);
  }

  static message(ws: Bun.ServerWebSocket<HostedWsData>, message: string | ArrayBuffer | Uint8Array) {
    WsPipe.message(ws, message);
  }

  static drain(ws: Bun.ServerWebSocket<HostedWsData>) {
    WsPipe.drain(ws);
  }

  static close(ws: Bun.ServerWebSocket<HostedWsData>, code: number, reason: string) {
    WsPipe.close(ws, code, reason);
    ws.data.release();
  }
}
