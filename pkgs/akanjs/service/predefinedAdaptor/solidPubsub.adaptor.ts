import { getEnv } from "akanjs/base";
import { replicaIdxOf } from "../../common/replicaIdx";
import { adapt } from "../adapt";
import { sendAkanIpc } from "../ipcTypes";
import type {
  LiveChange,
  LiveChangeFeed,
  LiveChangeHandler,
  PageCacheDrop,
  WebsocketAdaptor,
  WsCredentialClaims,
  WsRedisEventHandler,
  WsRevocationHandler,
  WsRevocationOption,
  WsSocketData,
} from "./websocket.adaptor";

/** `AppWsData` mints the id at the handshake; the fallback covers a socket upgraded outside the app router. */
const getSocketId = (ws: Bun.ServerWebSocket<unknown>) => {
  const data = ws.data as WsSocketData;
  data.socketId ??= Bun.randomUUIDv7();
  return data.socketId;
};

export class SolidPubSub
  extends adapt("solidPubsub", ({ env }) => ({
    serverId: env(() => {
      const { appName, environment, operationMode } = getEnv();
      return `${appName}-${environment}-${operationMode}-${replicaIdxOf(process.env.AKAN_REPLICA_IDX) ?? 0}-${process.pid}`;
    }),
    //* Only the gateway answers a subscribe. A solo server has a replica index too, and a desktop one an IPC parent (the
    //* shell) that never answers; only a gateway child is handed a socket to serve on.
    behindGateway: env(() => !!process.env.AKAN_CHILD_SOCKET),
  }))
  implements WebsocketAdaptor
{
  //? A gateway that falls this far behind would otherwise hold a subscribe's ack for as long as it lags.
  static readonly #ackTimeoutMs = 3_000;
  readonly #socketRooms = new Map<string, Set<string>>();
  readonly #acks = new Map<number, () => void>();
  #lastAck = 0;
  #eventHandler: WsRedisEventHandler | null = null;
  #changeHandler: LiveChangeHandler | null = null;
  #revocationHandler: WsRevocationHandler | null = null;
  #pageDropHandler: ((drop: PageCacheDrop) => void) | null = null;
  #liveModels: string[] = [];
  #followed: string[] = [];
  #feed: LiveChangeFeed | null = null;
  readonly #messageHandler = (message: unknown) => {
    if (!message || typeof message !== "object") return;
    const data = message as {
      type?: string;
      roomId?: string;
      data?: unknown;
      origin?: string;
      change?: LiveChange;
      claims?: WsCredentialClaims;
      drop?: PageCacheDrop;
      recheck?: boolean;
      ack?: number;
      models?: string[];
      id?: string;
    };
    if (data.type === "pubsub.subscribed" && data.ack !== undefined) {
      this.#acks.get(data.ack)?.();
      return;
    }
    if (data.type === "pubsub.deliver" && data.roomId && data.origin !== this.serverId) {
      this.#eventHandler?.(data.roomId, data.data);
      return;
    }
    if (data.type === "live.change" && data.change && data.origin !== this.serverId) {
      this.#feed?.heard(data.change, data.id);
      this.#changeHandler?.(data.change);
      return;
    }
    if (data.type === "live.mark" && data.models && data.id) {
      for (const model of data.models) this.#feed?.placed(model, data.id);
      return;
    }
    if (data.type === "ws.revoke" && data.claims && data.origin !== this.serverId) {
      this.#revocationHandler?.(data.claims, { recheck: data.recheck === true });
      return;
    }
    if (data.type === "pages.drop" && data.drop && data.origin !== this.serverId) {
      this.#pageDropHandler?.(data.drop);
      return;
    }
    if (data.type === "pubsub.snapshot.request") {
      sendAkanIpc({
        type: "pubsub.snapshot",
        rooms: [...new Set([...this.#socketRooms.values()].flatMap((rooms) => [...rooms]))],
        liveModels: this.#wantedModels,
        pid: process.pid,
      });
    }
  };

  override async onInit() {
    process.on("message", this.#messageHandler);
  }

  override async onDestroy() {
    process.off("message", this.#messageHandler);
    for (const answer of this.#acks.values()) answer();
    this.#acks.clear();
    this.#eventHandler = null;
    this.#changeHandler = null;
    this.#revocationHandler = null;
    this.#pageDropHandler = null;
    this.#liveModels = [];
    this.#followed = [];
    this.#feed = null;
    this.#socketRooms.clear();
  }

  publish(roomId: string, data: unknown): void {
    sendAkanIpc({ type: "pubsub.publish", roomId, data: data as object | object[], origin: this.serverId });
  }

  publishChange(change: LiveChange): void {
    const id = crypto.randomUUID();
    this.#feed?.wrote(id, change);
    sendAkanIpc({ type: "live.change", change, origin: this.serverId, id });
    if (!this.behindGateway) this.#feed?.placed(change.refName, id);
  }

  onChange(handler: LiveChangeHandler): void {
    this.#changeHandler = handler;
  }

  publishRevocation(claims: WsCredentialClaims, { recheck = false }: WsRevocationOption = {}): void {
    sendAkanIpc({ type: "ws.revoke", claims, origin: this.serverId, ...(recheck ? { recheck } : {}) });
  }

  onRevocation(handler: WsRevocationHandler): void {
    this.#revocationHandler = handler;
  }

  /** `false` where nobody heard it: a script or a test, which has no pages and no gateway to hand it to. */
  async publishPageDrop(drop: PageCacheDrop): Promise<boolean> {
    this.#pageDropHandler?.(drop);
    sendAkanIpc({ type: "pages.drop", drop, origin: this.serverId });
    return !!this.#pageDropHandler || !!process.send;
  }

  onPageDrop(handler: (drop: PageCacheDrop) => void): void {
    this.#pageDropHandler = handler;
  }

  reportLiveModels(models: string[]): void {
    this.#liveModels = models;
    sendAkanIpc({ type: "live.models", models: this.#wantedModels, pid: process.pid });
  }

  get #wantedModels() {
    return [...new Set([...this.#followed, ...this.#liveModels])];
  }

  followChanges(models: string[], feed: LiveChangeFeed): void {
    this.#followed = models;
    this.#feed = feed;
    const id = crypto.randomUUID();
    if (!this.behindGateway) for (const model of models) feed.placed(model, id);
    //? In this order: the gateway hands a mark only to a child it knows to follow one of the models.
    else {
      sendAkanIpc({ type: "live.models", models: this.#wantedModels, pid: process.pid });
      sendAkanIpc({ type: "live.mark", models, id });
    }
  }

  setEventHandler(handler: WsRedisEventHandler): void {
    this.#eventHandler = handler;
  }

  clearEventHandler(): void {
    this.#eventHandler = null;
  }

  async joinRoom(ws: Bun.ServerWebSocket<unknown>, room: string): Promise<void> {
    const socketId = getSocketId(ws);
    const rooms = this.#socketRooms.get(socketId) ?? new Set<string>();
    rooms.add(room);
    this.#socketRooms.set(socketId, rooms);
    if (!this.behindGateway || !process.send) {
      sendAkanIpc({ type: "pubsub.subscribe", roomId: room, socketId, pid: process.pid });
      return;
    }
    const ack = ++this.#lastAck;
    const answered = Promise.withResolvers<void>();
    this.#acks.set(ack, answered.resolve);
    const timer = setTimeout(answered.resolve, SolidPubSub.#ackTimeoutMs);
    sendAkanIpc({ type: "pubsub.subscribe", roomId: room, socketId, pid: process.pid, ack });
    try {
      await answered.promise;
    } finally {
      clearTimeout(timer);
      this.#acks.delete(ack);
    }
  }

  async leaveRoom(ws: Bun.ServerWebSocket<unknown>, room: string): Promise<void> {
    const socketId = getSocketId(ws);
    const rooms = this.#socketRooms.get(socketId);
    rooms?.delete(room);
    if (!rooms || rooms.size === 0) this.#socketRooms.delete(socketId);
    sendAkanIpc({ type: "pubsub.unsubscribe", roomId: room, socketId, pid: process.pid });
  }

  async leaveAllRooms(ws: Bun.ServerWebSocket<unknown>): Promise<void> {
    const socketId = getSocketId(ws);
    const rooms = this.#socketRooms.get(socketId);
    if (rooms) {
      for (const room of rooms) sendAkanIpc({ type: "pubsub.unsubscribe", roomId: room, socketId, pid: process.pid });
    }
    this.#socketRooms.delete(socketId);
  }

  async registerSocket(ws: Bun.ServerWebSocket<unknown>): Promise<void> {
    getSocketId(ws);
  }

  async unregisterSocket(ws: Bun.ServerWebSocket<unknown>): Promise<void> {
    await this.leaveAllRooms(ws);
  }
}
