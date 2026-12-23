import type { PromiseOrObject } from "akanjs/base";
import type { WebsocketReqData } from "akanjs/signal";

export type WebsocketRoute = (
  ws: Bun.ServerWebSocket<unknown>,
  data: unknown[],
  event?: "message" | "subscribe" | "unsubscribe",
  request?: Pick<WebsocketReqData, "since" | "reads" | "token" | "rejoin">,
) => PromiseOrObject<unknown>;

export type WebsocketRoutes = Record<string, WebsocketRoute>;

export type HttpRoutes = Bun.Serve.Options<unknown>["routes"];

export type LocalPublish = (roomId: string, data: object | object[] | Uint8Array | null) => void;

export interface SignalRouteOptions {
  globalPrefix?: false;
}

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
