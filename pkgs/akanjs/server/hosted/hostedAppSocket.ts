import { CrossSiteGuard } from "../../signal/CrossSiteGuard";
import { WsPipe, type WsPipeData } from "../routing/wsPipe";
import type { HostedApp, HostedAppLease } from "./hostedApp";
import { HostedAppRelay } from "./hostedAppRelay";

export interface HostedWsData extends WsPipeData {
  kind: "akan-hosted";
  release: () => void;
}

export type HostedWsUpgrade = (req: Request, data: HostedWsData) => boolean;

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
    upgrade: HostedWsUpgrade,
  ): Promise<Response | undefined> {
    //? Once upgraded here, the app's refusal can only close the socket: the browser has to see the 403 from this hop.
    try {
      CrossSiteGuard.assertOrigin(req, new URL(req.url), "websocket");
    } catch {
      return new Response("Forbidden", { status: 403 });
    }
    let lease: HostedAppLease;
    try {
      lease = await app.enter();
    } catch (error) {
      return HostedAppRelay.unavailable(req, error instanceof Error ? error.message : String(error));
    }
    //? Bun refuses a `ws+unix:` URL holding a backslash, and dials the same Windows socket spelled with slashes.
    const socketPath = process.platform === "win32" ? lease.socketPath.replaceAll("\\", "/") : lease.socketPath;
    const upstream = new WebSocket(`ws+unix://${socketPath}:${target}`, { headers } as unknown as string[]);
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

  static close(ws: Bun.ServerWebSocket<HostedWsData>, code: number, reason: string) {
    WsPipe.close(ws, code, reason);
    ws.data.release();
  }
}
