import type { PromiseOrObject } from "akanjs/base";
import { serialize } from "akanjs/constant";
import { deserializeArg } from "./argDeserializer";
import type { ArgInfo, EndpointInfo } from "./endpointInfo";
import { WsCleanups } from "./wsCleanups";

export interface WebSocketRequest {
  ws: Bun.ServerWebSocket<unknown>;
  data: unknown[];
  eventType: WebSocketEventType;
}

export type WebSocketEventType = "open" | "subscribe" | "unsubscribe" | "message" | "close";
export class WebSocketExecutionContext<Appended = unknown> {
  ws: Bun.ServerWebSocket<Appended>;
  data: unknown[];
  roomId: string = "";
  eventType: WebSocketEventType;
  /** Shared with the socket's other calls once this one has answered, so an `off` after that still reaches it. */
  cleanups = new WsCleanups();
  readonly #endpointKey: string;
  constructor(wsReq: WebSocketRequest, endpointKey = "") {
    this.#endpointKey = endpointKey;
    this.ws = wsReq.ws as Bun.ServerWebSocket<Appended>;
    this.data = wsReq.data;
    this.eventType = wsReq.eventType;
  }
  async getArgs(endpointInfo: EndpointInfo): Promise<unknown[]> {
    const raw = await this.readArgs(endpointInfo);
    return endpointInfo.args.map((arg, idx) => this.parseArg(arg, raw[idx]));
  }
  async readArgs(endpointInfo: EndpointInfo): Promise<unknown[]> {
    return endpointInfo.args.map((arg, idx) =>
      arg.type === "msg" || arg.type === "room" ? this.data[idx] : undefined,
    );
  }
  parseArg(arg: ArgInfo, raw: unknown): unknown {
    return arg.type === "msg" || arg.type === "room" ? deserializeArg(arg, raw) : undefined;
  }
  makeResponse(result: unknown, endpointInfo: EndpointInfo) {
    return serialize(endpointInfo.returns.returnRef, endpointInfo.returns.arrDepth, result, "object", {
      nullable: endpointInfo.returns.nullable,
    }) as unknown as Response;
  }
  // Arrows, not methods: `Ws` hands these out detached, and a method would register into its wrapper object.
  on = (event: "disconnect" | "unsubscribe", handler: () => PromiseOrObject<void>, key?: string) => {
    this.cleanups.add(event, handler, key === undefined ? undefined : `${this.#endpointKey}:${event}:${key}`);
  };
  off = (event: "disconnect" | "unsubscribe", handler: () => PromiseOrObject<void>) => {
    this.cleanups.delete(event, handler);
  };
  get onDisconnect(): Set<() => PromiseOrObject<void>> {
    return this.cleanups.disconnect;
  }
  get onUnsubscribe(): Set<() => PromiseOrObject<void>> {
    return this.cleanups.unsubscribe;
  }
  /** Takes over what a subscribe to the same room before this one registered, to run when the socket leaves the room. */
  succeed(before: WebSocketExecutionContext) {
    this.cleanups = before.cleanups.adopt(this.cleanups);
  }
}
