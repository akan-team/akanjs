import type { PromiseOrObject } from "akanjs/base";
import type { WebsocketReqData } from "akanjs/signal";

/** @internal */
export type WebsocketRoute = (
  ws: Bun.ServerWebSocket<unknown>,
  data: unknown[],
  event?: "message" | "subscribe" | "unsubscribe",
  request?: Pick<WebsocketReqData, "since" | "reads" | "token" | "rejoin"> & { frameLength?: number },
) => PromiseOrObject<unknown>;

/** @internal */
export type WebsocketRoutes = Record<string, WebsocketRoute>;

export type HttpRoutes = Bun.Serve.Options<unknown>["routes"];

/** @internal */
export type LocalPublish = (roomId: string, data: object | object[] | Uint8Array | null) => void;

/** @internal */
export interface SignalRouteOptions {
  globalPrefix?: false;
}

/** @internal */
export type SignalRoutes = {
  routes: HttpRoutes;
  wsRoutes: WebsocketRoutes;
  routeOptions?: Record<string, SignalRouteOptions>;
};

export interface LocalFile {
  filename: string;
  mimetype: string;
  encoding: string;
  localPath: string;
}
