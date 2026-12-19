import {
  Backoff,
  type BackoffPolicy,
  isRecord,
  Logger,
  type WebsocketHeartbeatAckData,
  websocketAuthContract,
  websocketBinaryFrameContract,
  websocketCredentialContract,
  websocketHeartbeatContract,
} from "akanjs/common";
import type {
  WebsocketAuthAck,
  WebsocketMessageData,
  WebsocketPublishData,
  WebsocketReqData,
  WebsocketResData,
  WebsocketResyncData,
  WebsocketSubscribeAck,
} from "akanjs/signal";
import { websocketBinaryMessageContract, websocketRoomContract } from "../../common/websocketContract";
import { type ErrorConstructor, restoreRemoteError } from "./remoteError";

export interface WsClientReconnectOptions extends BackoffPolicy {
  /** Attempts in a row before the client gives up; unset, it never does. */
  maxAttempts?: number;
}

export type WsClientState = "connecting" | "open" | "closed" | "gaveUp";

export interface WsClientOptions {
  /** `false` stays closed after a drop. */
  reconnect?: WsClientReconnectOptions | false;
  /** Sent with the upgrade by a server-side client, the token among them as `authorization`; a browser sends none. */
  headers?: Record<string, string>;
  tls?: { rejectUnauthorized?: boolean; ca?: string | string[] };
  onStateChange?: (state: WsClientState) => void;
  /** A room the server took back when the credential changed. */
  onRevoked?: (roomId: string) => void;
  /** A frame the server answered with an error, and the subscribe or message key it answered. */
  onError?: (error: unknown, key?: string) => void;
  /**
   * Awaited, up to `WsClient.renewTimeoutMs`, before the reconnect that follows the server closing the socket at its
   * credential's expiry: renew the session cookie, or call `setJwt`, so the new handshake carries a live credential.
   */
  onCredentialExpired?: () => unknown;
  /**
   * Messages kept while the socket is down, the oldest dropped past it; 100 unless named, `0` keeps none and says so
   * once, and a negative limit or `Infinity` keeps every one. Subscribes never queue here: every room is sent again
   * on open.
   */
  outboxLimit?: number;
}

interface SubscribeOption {
  key: string;
  data: unknown[];
  listener: Set<(data: unknown) => void>;
  /** After a resubscribe following a drop, or a hole in the frames: what was published meanwhile is gone. */
  resync: Set<() => void>;
  /** The numbering of the frames the room delivered, while the server numbers them. */
  cursor: { epoch: string | null; seq: number | null };
  /** Resubscribed after a drop or a budget refusal: the ack says whether what was missed came back. */
  recovering: boolean;
  refused: Set<(error: unknown) => void>;
  /** Subscribes sent again after a budget refusal since the room was last acked. */
  retries: number;
  /** The last subscribe frame sent for the room; an error frame carrying another answers an earlier one. */
  token: number;
}
interface Listener {
  callback: (data: unknown) => void;
  once: boolean;
}
interface RoomSubscription {
  key: string;
  data: unknown[];
  handleEvent: (data: unknown) => void;
  handleResync?: () => void;
  handleRefused?: (error: unknown) => void;
}

interface SubscribeRefusal {
  code?: string;
  statusCode?: number;
  data?: unknown;
  requestRoomId?: string;
  token?: number;
}

type WsRequestPayload = unknown | unknown[];

export class WsClient {
  static makeRoomId(key: string, args: unknown[]) {
    return websocketRoomContract.idOf(key, args);
  }
  static readonly stableMs = 5_000;
  static renewTimeoutMs = 10_000;
  static readonly defaultOutboxLimit = 100;

  readonly logger = new Logger("WsClient");
  url: string;
  #ws: WebSocket | null = null;
  #opening = false;
  #reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  #reconnectAttempts = 0;
  #roomSubscribeMap = new Map<string, SubscribeOption>();
  /**
   * Server room id → the id subscribed under: a live room's id carries internal args the client cannot know, so the
   * subscribe ack names it, and the subscription map stays keyed by the client's own id.
   */
  #roomAliasMap = new Map<string, string>();
  #listenerMap = new Map<string, Set<Listener>>();
  #destroyed = false;
  #connectRequested = false;
  #connectOnUse = false;
  /** Whether this client has been connected before, so the first open is a start rather than a recovery. */
  #hadConnection = false;
  #outbox: (string | Uint8Array<ArrayBuffer>)[] = [];
  #outboxDrops = { count: 0, noneWarned: false };
  #unconnectedWarnTimers = new Map<string, ReturnType<typeof setTimeout>>();
  #jwt: string | null = null;
  #renewing: Promise<unknown> | null = null;
  #heartbeatTimer: ReturnType<typeof setInterval> | null = null;
  #lastInboundAt = 0;
  #options: WsClientOptions = {};
  #state: WsClientState = "closed";
  connected = false;

  constructor(
    url: string,
    private ErrorCls?: ErrorConstructor,
  ) {
    this.url = url;
  }

  /** Merged over what was set before; read at the next connect and the next drop. */
  configure(options: WsClientOptions) {
    this.#options = { ...this.#options, ...options };
    return this;
  }

  get state(): WsClientState {
    return this.#state;
  }

  #setState(state: WsClientState) {
    if (this.#state === state) return;
    this.#state = state;
    this.#options.onStateChange?.(state);
  }

  /**
   * For clients holding the token in memory (native, cross-origin): the handshake carries only a same-origin cookie.
   * `null` drops that cookie server-side and revokes the rooms it authorized.
   */
  setJwt(jwt: string | null) {
    if (this.#jwt === jwt) return;
    this.#jwt = jwt;
    if (this.#ws?.readyState === WebSocket.OPEN) this.#sendAuth();
  }

  #sendAuth() {
    this.#ws?.send(JSON.stringify(websocketAuthContract.makeRequest(this.#jwt)));
  }

  /** Opens the socket at the first emit or subscribe, so a page that never uses it never opens one. */
  connectOnUse() {
    this.#connectOnUse = true;
    if (this.#outbox.length > 0 || this.#roomSubscribeMap.size > 0) this.connect();
  }

  connect({ fresh = false }: { fresh?: boolean } = {}) {
    this.#connectRequested = true;
    if (fresh && this.#ws) {
      const stale = this.#ws;
      this.#ws = null;
      this.connected = false;
      this.#stopHeartbeat();
      stale.onopen = null;
      stale.onmessage = null;
      stale.close();
    }
    if (this.#ws && this.#ws.readyState !== WebSocket.CLOSED) return;
    this.logger.debug(`Connecting to ${this.url}`);
    this.#destroyed = false;
    this.#reconnectAttempts = 0;
    this.#connect();
  }

  #connect() {
    if (this.#destroyed || this.#opening) return;
    this.#cancelReconnect();
    this.#setState("connecting");
    const ws = this.#tryOpen();
    if (!ws) return;
    this.#ws = ws;
    let openedAt = 0;
    this.#ws.binaryType = "arraybuffer";
    this.#ws.onopen = (e) => {
      openedAt = Date.now();
      this.connected = true;
      this.logger.debug(`WebSocket connected`);
      this.#setState("open");
      this.#startHeartbeat();
      // Before the resubscribes: the server applies it synchronously, so every room below is authorized with it.
      if (this.#jwt) this.#sendAuth();
      const reconnected = this.#hadConnection;
      this.#hadConnection = true;
      this.#roomSubscribeMap.forEach((option) => {
        const { epoch, seq } = option.cursor;
        const since = reconnected && epoch !== null && seq !== null ? { epoch, seq } : undefined;
        option.token = nextSubscribeToken();
        const data: WebsocketReqData = {
          key: option.key,
          data: option.data,
          subscribe: true,
          token: option.token,
          ...(since ? { since } : {}),
        };
        this.#ws?.send(JSON.stringify(data));
        //? Counted afresh: a replay starts right after `since`, and a restarted server numbers from 1 again.
        option.cursor = { epoch: null, seq: null };
        option.recovering = reconnected;
      });
      const queued = this.#outbox;
      this.#outbox = [];
      const keepsNone = outboxLimitOf(this.#options.outboxLimit) === 0;
      if (this.#outboxDrops.count > 0 && !(keepsNone && this.#outboxDrops.noneWarned)) {
        this.logger.warn(`WebSocket dropped ${this.#outboxDrops.count} oldest queued message(s) while disconnected`);
        this.#outboxDrops.noneWarned ||= keepsNone;
      }
      this.#outboxDrops.count = 0;
      for (const frame of queued) this.#ws?.send(frame);
      this.#handleMessage("connect", undefined);
    };
    this.#ws.onmessage = (e) => {
      this.#lastInboundAt = Date.now();
      try {
        if (typeof e.data !== "string") {
          const frame = websocketBinaryFrameContract.decode(e.data as ArrayBuffer);
          if (frame) this.#handlePubsub(frame.roomId, frame.payload);
          else this.logger.warn("Unknown binary WebSocket frame");
          return;
        }
        const frame: unknown = JSON.parse(e.data);
        if (!isRecord(frame)) {
          this.logger.warn(`Unknown WebSocket frame ${e.data.slice(0, 200)}`);
          return;
        }
        const parsed = frame as unknown as { error?: unknown; key?: string } & SubscribeRefusal & WebsocketResData;
        if (parsed.error) {
          const error = restoreRemoteError(parsed, 500, this.ErrorCls);
          this.#options.onError?.(error, parsed.key);
          refuseSubscribe(this.#roomSubscribeMap, parsed, error, (option) => {
            if (this.#ws?.readyState === WebSocket.OPEN) this.#sendSubscribe(option, true);
          });
          throw error;
        }
        const type = (parsed as WebsocketResData | WebsocketHeartbeatAckData).type;
        switch (type) {
          case "msg": {
            const msg = parsed as unknown as WebsocketMessageData;
            this.#handleMessage(msg.key, msg.data);
            break;
          }
          case "sub": {
            const sub = parsed as unknown as WebsocketSubscribeAck;
            if (sub.requestRoomId && sub.requestRoomId !== sub.roomId) {
              if (sub.subscribe) this.#roomAliasMap.set(sub.roomId, sub.requestRoomId);
              else this.#roomAliasMap.delete(sub.roomId);
            }
            this.logger.verbose(`Websocket ${sub.subscribe ? "subscribe" : "unsubscribe"} accepted: ${sub.roomId}`);
            if (sub.subscribe) this.#acknowledge(sub);
            break;
          }
          case "pub": {
            const publishData = parsed as WebsocketPublishData;
            this.#handlePubsub(publishData.roomId, publishData.data, publishData.seq);
            break;
          }
          case "pong":
            break;
          case "auth": {
            const ack = parsed as WebsocketAuthAck;
            for (const roomId of ack.revokedRooms) {
              const requestRoomId = this.#roomAliasMap.get(roomId) ?? roomId;
              this.#roomSubscribeMap.delete(requestRoomId);
              this.#roomAliasMap.delete(roomId);
              this.logger.warn(`Websocket room ${roomId} is no longer authorized`);
              this.#options.onRevoked?.(requestRoomId);
            }
            break;
          }
          case "resync": {
            const { roomId, seq } = parsed as WebsocketResyncData;
            const roomSubscribe = this.#roomSubscribeMap.get(this.#roomAliasMap.get(roomId) ?? roomId);
            const last = roomSubscribe?.cursor.seq ?? null;
            if (!roomSubscribe || (seq !== undefined && last !== null && seq <= last)) break;
            if (seq !== undefined) roomSubscribe.cursor.seq = seq;
            for (const handler of roomSubscribe.resync) handler();
            break;
          }
          default:
            this.logger.warn(`Unknown WebSocket message type: ${type} ${JSON.stringify(parsed)}`);
            break;
        }
      } catch (error) {
        const errMsg = error instanceof Error ? error.message : String(error);
        this.logger.warn(`WebSocket message process failed ${errMsg}`);
      }
    };
    this.#ws.onerror = (e) => {
      const errMsg = e instanceof Error ? e.message : String(e);
      this.logger.verbose(`WebSocket error ${errMsg}`);
    };
    this.#ws.onclose = (event) => {
      if (this.#ws !== ws) return;
      this.logger.debug(`WebSocket closed: ${event.code} ${event.reason}`);
      this.#ws = null;
      this.connected = false;
      this.#stopHeartbeat();
      //? Only a socket that stayed up ends the streak: a gateway that upgrades and drops at once is another failure.
      if (openedAt && Date.now() - openedAt >= WsClient.stableMs) this.#reconnectAttempts = 0;
      if (this.#destroyed) return;
      if (event.code === websocketCredentialContract.expiredCode) this.#renewThenReconnect();
      else this.#closed();
      // After the reconnect is scheduled, so a listener that throws cannot cancel it.
      this.#handleMessage("disconnect", { code: event.code, reason: event.reason });
    };
  }

  //? The constructor throws only for what no instant retry fixes (a refused scheme or port, a malformed header), and
  //? thrown from ClientBridge's effect it unmounts the whole React root; so it is logged, as a failed attempt.
  #tryOpen(): WebSocket | null {
    this.#opening = true;
    try {
      return this.#open();
    } catch (error) {
      this.logger.error(`Cannot open a WebSocket to ${this.url}: ${error instanceof Error ? error.message : error}`);
      this.#closed();
      return null;
    } finally {
      this.#opening = false;
    }
  }

  //? The state hook may reconnect, destroy or give up meanwhile, and a reconnect it starts while an open is failing
  //? (`#opening`) is left to this backoff: a synchronous retry of the same constructor would recurse.
  #closed() {
    this.#setState("closed");
    if (this.#destroyed || this.#ws || this.#reconnectTimer || this.#state !== "closed") return;
    this.#scheduleReconnect();
  }

  //? Not a failure: the server ends a healthy socket on time, so the reconnect skips the backoff and its count.
  #renewThenReconnect() {
    this.#reconnectAttempts = 0;
    this.#setState("closed");
    const renewing = Promise.race([
      Promise.resolve()
        .then(() => this.#options.onCredentialExpired?.())
        .catch((error: unknown) => {
          this.logger.warn(`WebSocket credential renewal failed: ${error instanceof Error ? error.message : error}`);
        }),
      new Promise<void>((resolve) => {
        setTimeout(resolve, WsClient.renewTimeoutMs).unref?.();
      }),
    ]);
    this.#renewing = renewing;
    void renewing.then(() => {
      if (this.#renewing !== renewing) return;
      this.#renewing = null;
      if (this.#destroyed || this.#ws || this.#reconnectTimer) return;
      this.#connect();
    });
  }

  #startHeartbeat() {
    this.#stopHeartbeat();
    this.#lastInboundAt = Date.now();
    this.#heartbeatTimer = setInterval(() => this.#beat(), websocketHeartbeatContract.intervalMs);
    // A pending interval would otherwise hold a server-side runtime open past the last socket.
    this.#heartbeatTimer.unref?.();
  }

  #stopHeartbeat() {
    if (this.#heartbeatTimer) clearInterval(this.#heartbeatTimer);
    this.#heartbeatTimer = null;
  }

  #beat() {
    const ws = this.#ws;
    if (ws?.readyState !== WebSocket.OPEN) return;
    // A socket dropped without a FIN accepts `send()` forever; closing it hands it to the resubscribing reconnect.
    if (Date.now() - this.#lastInboundAt > websocketHeartbeatContract.silenceMs) {
      this.logger.warn(`WebSocket is silent, reconnecting`);
      this.#stopHeartbeat();
      //? Bun's `close()` waits up to 30 s for the Close frame a dead peer never sends; a browser has no `terminate()`.
      if ("terminate" in ws) (ws as unknown as Bun.WebSocket).terminate();
      else ws.close();
      return;
    }
    ws.send(JSON.stringify(websocketHeartbeatContract.makeRequest()));
  }

  #scheduleReconnect() {
    const { reconnect } = this.#options;
    this.#reconnectAttempts += 1;
    if (reconnect === false || this.#reconnectAttempts > (reconnect?.maxAttempts ?? Number.POSITIVE_INFINITY)) {
      this.logger.warn(`WebSocket to ${this.url} gave up after ${this.#reconnectAttempts - 1} attempt(s)`);
      this.#setState("gaveUp");
      return;
    }
    const interval = Backoff.delay(this.#reconnectAttempts, reconnect || undefined);
    this.logger.debug(`WebSocket reconnecting in ${interval}ms (attempt ${this.#reconnectAttempts})`);
    this.#reconnectTimer = setTimeout(() => {
      this.#reconnectTimer = null;
      this.#connect();
    }, interval);
    // A pending reconnect would otherwise hold a server-side runtime open past its last use.
    this.#reconnectTimer.unref?.();
    this.#watchWake(true);
  }

  #cancelReconnect() {
    if (this.#reconnectTimer) clearTimeout(this.#reconnectTimer);
    this.#reconnectTimer = null;
    this.#watchWake(false);
  }

  //? A tab back online or back in view would otherwise sit out the rest of a backoff that reaches 30 s.
  readonly #wake = () => {
    if (this.#reconnectTimer && document.visibilityState !== "hidden") this.#connect();
  };

  //? Adding a listener already added, or removing one never added, is a no-op the DOM defines.
  #watchWake(watch: boolean) {
    if (typeof window === "undefined" || typeof document === "undefined") return;
    if (watch) {
      window.addEventListener("online", this.#wake);
      document.addEventListener("visibilitychange", this.#wake);
    } else {
      window.removeEventListener("online", this.#wake);
      document.removeEventListener("visibilitychange", this.#wake);
    }
  }

  //? Bun takes headers and TLS on a WebSocket; a browser's constructor takes neither.
  #open(): WebSocket {
    if (typeof window !== "undefined") return new WebSocket(this.url);
    const { headers, tls } = this.#options;
    const authorization: Record<string, string> = this.#jwt ? { authorization: `Bearer ${this.#jwt}` } : {};
    const BunWebSocket = WebSocket as unknown as new (
      url: string,
      options: { headers?: Record<string, string>; tls?: WsClientOptions["tls"] },
    ) => WebSocket;
    return new BunWebSocket(this.url, { headers: { ...headers, ...authorization }, ...(tls ? { tls } : {}) });
  }

  #acknowledge(ack: WebsocketSubscribeAck) {
    const option = this.#roomSubscribeMap.get(ack.requestRoomId);
    if (!option) return;
    option.retries = 0;
    if (ack.cursor) {
      option.cursor.epoch = ack.cursor.epoch;
      if (option.cursor.seq === null || ack.cursor.seq > option.cursor.seq) option.cursor.seq = ack.cursor.seq;
    }
    if (!option.recovering) return;
    option.recovering = false;
    if (ack.replayed === true) return;
    for (const handler of option.resync) handler();
  }
  #handleMessage(key: string, data: unknown) {
    const listenerSet = this.#listenerMap.get(key);
    if (!listenerSet?.size) return;
    for (const listener of listenerSet) {
      listener.callback(data);
      if (listener.once) {
        listenerSet.delete(listener);
        if (listenerSet.size === 0) this.#listenerMap.delete(key);
      }
    }
  }
  #handlePubsub(roomId: string, data: unknown, seq?: number) {
    const roomSubscribe = this.#roomSubscribeMap.get(this.#roomAliasMap.get(roomId) ?? roomId);
    if (!roomSubscribe) return;
    const last = roomSubscribe.cursor.seq;
    //? A frame numbered at or below the last one taken arrived twice, once replayed and once live.
    if (seq !== undefined && last !== null && seq <= last) return;
    if (seq !== undefined) roomSubscribe.cursor.seq = seq;
    for (const listener of roomSubscribe.listener) listener(data);
    //? A hole in the numbering is a frame the server dropped for this socket, under backpressure.
    if (seq !== undefined && last !== null && seq > last + 1) for (const handler of roomSubscribe.resync) handler();
  }

  destroy() {
    this.logger.debug(`WebSocket destroying`);
    this.#destroyed = true;
    this.#connectRequested = false;
    this.#connectOnUse = false;
    this.#stopHeartbeat();
    this.#cancelReconnect();
    for (const timer of this.#unconnectedWarnTimers.values()) clearTimeout(timer);
    this.#unconnectedWarnTimers.clear();
    this.#outbox = [];
    this.#outboxDrops.count = 0;
    this.#roomAliasMap.clear();
    this.#ws?.close();
    this.#ws = null;
    this.connected = false;
    this.#setState("closed");
  }

  /**
   * Points the socket at another server. Its rooms, queued messages and token were the last server's and stay behind
   * with it; listeners and options stay, and a socket that was asked to connect connects again.
   */
  retarget(url: string) {
    if (url === this.url) return;
    const [requested, onUse, destroyed] = [this.#connectRequested, this.#connectOnUse, this.#destroyed];
    if (this.#ws) Object.assign(this.#ws, { onopen: null, onmessage: null });
    this.destroy();
    this.#roomSubscribeMap.clear();
    this.#jwt = null;
    this.#renewing = null;
    this.#hadConnection = false;
    this.url = url;
    this.#destroyed = destroyed;
    if (onUse) this.connectOnUse();
    if (requested) this.connect();
  }

  on<Data = unknown>(key: string, callback: (data: Data) => void) {
    const listenerSet = this.#listenerMap.get(key) ?? new Set<Listener>();
    listenerSet.add({ callback: callback as (data: unknown) => void, once: false });
    this.#listenerMap.set(key, listenerSet);
    return this;
  }
  once<Data = unknown>(key: string, callback: (data: Data) => void) {
    const listenerSet = this.#listenerMap.get(key) ?? new Set<Listener>();
    listenerSet.add({ callback: callback as (data: unknown) => void, once: true });
    this.#listenerMap.set(key, listenerSet);
    return this;
  }
  off<Data = unknown>(key: string, callback: (data: Data) => void) {
    const listenerSet = this.#listenerMap.get(key);
    if (!listenerSet) return this;
    for (const listener of listenerSet) {
      if (listener.callback === callback) {
        listenerSet.delete(listener);
        break;
      }
    }
    if (listenerSet.size === 0) this.#listenerMap.delete(key);
    return this;
  }
  removeAllListeners(key: string) {
    this.#listenerMap.delete(key);
    return this;
  }
  hasListeners(key: string) {
    return (this.#listenerMap.get(key)?.size ?? 0) > 0 || (this.#roomSubscribeMap.get(key)?.listener.size ?? 0) > 0;
  }
  #requireConnection(action: "emit" | "subscribe", key: string) {
    if (this.#connectRequested) return;
    if (this.#connectOnUse) this.connect();
    else this.#warnUnconnected(action, key);
  }
  #warnUnconnected(action: "emit" | "subscribe", key: string) {
    const timerKey = `${action}:${key}`;
    if (this.#connectRequested || this.#unconnectedWarnTimers.has(timerKey)) return;
    const timer = setTimeout(() => {
      this.#unconnectedWarnTimers.delete(timerKey);
      if (this.#connectRequested || this.#destroyed) return;
      console.warn(
        `[akanjs] WebSocket is not connected. Call fetch.instance.connect(), or drop the root layout's .wsConnect(false), before ${action} "${key}".`,
      );
    }, 0);
    this.#unconnectedWarnTimers.set(timerKey, timer);
  }
  emit(key: string, data: WsRequestPayload) {
    const payload: WebsocketReqData = { key, data: Array.isArray(data) ? data : [data] };
    const frame = websocketBinaryMessageContract.encode(payload) ?? JSON.stringify(payload);
    // Queued: a socket opened on demand is still handshaking when the call that opened it emits.
    if (this.#ws?.readyState !== WebSocket.OPEN) {
      this.#enqueue(frame);
      this.#requireConnection("emit", key);
      return this;
    }
    this.#ws.send(frame);
    return this;
  }
  #enqueue(frame: string | Uint8Array<ArrayBuffer>) {
    this.#outbox.push(frame);
    const overflow = this.#outbox.length - outboxLimitOf(this.#options.outboxLimit);
    if (overflow <= 0) return;
    this.#outbox.splice(0, overflow);
    this.#outboxDrops.count += overflow;
  }
  subscribe(option: RoomSubscription) {
    const roomId = WsClient.makeRoomId(option.key, option.data);
    let roomSubscribe = this.#roomSubscribeMap.get(roomId);
    if (!roomSubscribe) {
      roomSubscribe = {
        key: option.key,
        data: option.data,
        listener: new Set(),
        resync: new Set(),
        cursor: { epoch: null, seq: null },
        recovering: false,
        refused: new Set(),
        retries: 0,
        token: 0,
      };
      this.#roomSubscribeMap.set(roomId, roomSubscribe);
      if (this.#ws?.readyState === WebSocket.OPEN) this.#sendSubscribe(roomSubscribe, true);
      this.logger.verbose(`Websocket subscribe pubsub for ${roomId}`);
    }
    roomSubscribe.listener.add(option.handleEvent);
    if (option.handleResync) roomSubscribe.resync.add(option.handleResync);
    if (option.handleRefused) roomSubscribe.refused.add(option.handleRefused);
    if (!this.#ws) this.#requireConnection("subscribe", option.key);
    this.logger.verbose(`Websocket subscribe pubsub for ${roomId} - ${roomSubscribe.listener.size} listeners added`);
    return this;
  }
  unsubscribe(option: RoomSubscription) {
    const roomId = WsClient.makeRoomId(option.key, option.data);
    const roomSusbscribe = this.#roomSubscribeMap.get(roomId);
    if (!roomSusbscribe) return;
    roomSusbscribe.listener.delete(option.handleEvent);
    if (option.handleResync) roomSusbscribe.resync.delete(option.handleResync);
    if (option.handleRefused) roomSusbscribe.refused.delete(option.handleRefused);
    this.logger.verbose(`Unsubscribe pubsub for ${roomId} - ${roomSusbscribe.listener.size} listeners remaining`);
    if (roomSusbscribe.listener.size === 0) {
      if (this.#ws?.readyState === WebSocket.OPEN) {
        this.#sendSubscribe(roomSusbscribe, false);
      }
      this.#roomSubscribeMap.delete(roomId);
      this.logger.verbose(`Websocket unsubscribe for ${roomId}`);
    }
  }
  #sendSubscribe(option: SubscribeOption, subscribe: boolean) {
    if (subscribe) option.token = nextSubscribeToken();
    const payload: WebsocketReqData = {
      key: option.key,
      data: option.data,
      subscribe,
      ...(subscribe ? { token: option.token } : {}),
    };
    this.#ws?.send(JSON.stringify(payload));
  }
}

const subscribeRetryLimit = 5;
let lastSubscribeToken = 0;
const nextSubscribeToken = () => ++lastSubscribeToken;

//? A room refused for a limit is dropped, or every reconnect would send it again and be refused again; one refused
//? for a budget is sent again after the server's `seconds`, plus up to a second per attempt so sockets refused
//? together do not return together, and dropped like a limit once it has been sent `subscribeRetryLimit` times.
const subscribeRetryDelayOf = (refusal: SubscribeRefusal, option: SubscribeOption) => {
  if (refusal.code === "liveRoomLimit" || option.retries >= subscribeRetryLimit) return null;
  option.retries += 1;
  const seconds = Number(isRecord(refusal.data) ? refusal.data.seconds : undefined);
  const waitMs = Math.min(60, Math.max(1, Number.isFinite(seconds) ? seconds : 1)) * 1_000;
  return waitMs + Math.random() * 1_000 * option.retries;
};

const refuseSubscribe = (
  rooms: Map<string, SubscribeOption>,
  refusal: SubscribeRefusal,
  error: unknown,
  resend: (option: SubscribeOption) => void,
) => {
  const roomId = refusal.statusCode === 429 ? refusal.requestRoomId : undefined;
  const held = roomId ? rooms.get(roomId) : undefined;
  if (!roomId || !held || refusal.token !== held.token) return;
  const retryInMs = subscribeRetryDelayOf(refusal, held);
  if (retryInMs !== null) {
    setTimeout(() => {
      if (rooms.get(roomId) !== held || held.token !== refusal.token) return;
      held.recovering = true;
      resend(held);
    }, retryInMs).unref?.();
    return;
  }
  rooms.delete(roomId);
  for (const handler of held.refused) handler(error);
};

const outboxLimitOf = (outboxLimit: number | undefined) => {
  if (outboxLimit === undefined || Number.isNaN(outboxLimit)) return WsClient.defaultOutboxLimit;
  return outboxLimit < 0 ? Number.POSITIVE_INFINITY : Math.floor(outboxLimit);
};
