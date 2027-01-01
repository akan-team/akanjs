import {
  type BackoffPolicy,
  decodeJwtPayload,
  isRecord,
  Logger,
  websocketAuthContract,
  websocketBinaryFrameContract,
  websocketCredentialContract,
  type WebsocketHeartbeatAckData,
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
import { begunAnew, type GrowingPause, grown } from "./growingPause";
import type { LiveRoomReads } from "./liveReads";
import { type ErrorConstructor, restoreRemoteError } from "./remoteError";
import { WsHeartbeat } from "./wsHeartbeat";
import { WsReconnect } from "./wsReconnect";
import { WsRooms } from "./wsRooms";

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
  /**
   * A frame the server answered with an error, and the subscribe or message key it answered. A room that fails with a
   * 5xx is asked for again until it is accepted, and only its first failure is told.
   */
  onError?: (error: unknown, key?: string) => void;
  /**
   * Awaited, up to `WsClient.renewTimeoutMs`, before the reconnect that follows the server closing the socket at its
   * credential's expiry: renew the session cookie, or call `setJwt`, so the new handshake carries a live credential.
   */
  onCredentialExpired?: () => unknown;
  /** @internal Called right before a handshake, which carries the cookies of that moment. */
  onHandshake?: () => void;
  /**
   * Messages kept while the socket is down, the oldest dropped past it; 100 unless named, `0` keeps none and says so
   * once, and a negative limit or `Infinity` keeps every one. Subscribes never queue here: every room is sent again
   * on open.
   */
  outboxLimit?: number;
}

interface SubscribeOption {
  roomId: string;
  joinedAs: string | null;
  key: string;
  data: unknown[];
  listener: Set<(data: unknown) => void>;
  /** After a resubscribe following a drop, or a hole in the frames: what was published meanwhile is gone. */
  resync: Set<() => void>;
  /** The numbering of the frames the room delivered, while the server numbers them: each of its rooms by itself. */
  cursor: { roomId: string | null; epoch: string | null; seq: number | null };
  /** Where the room stood when its last socket dropped, until it is accepted again. */
  since?: { epoch: string; seq: number };
  /** Refused, or resubscribed after a drop: the ack says whether what was missed came back. */
  recovering: boolean;
  refused: Set<(error: unknown) => void>;
  reads: Set<LiveRoomReads>;
  /** The server accepted the room once, so a limit that others fill is waited out rather than ending it. */
  joined: boolean;
  /** How many of the room's subscribers the last subscribe frame sent a cursor for. */
  asked: number;
  /** Subscribes sent again after a refusal since the room was last acked or failed. */
  retries: number;
  /** The last subscribe frame sent for the room; an error frame carrying another answers an earlier one. */
  token: number;
  /** The socket that was asked for the room and has not accepted it, `null` too while a refusal's own wait runs. */
  askedOf: WebSocket | null;
  settled: boolean;
  /**
   * Neither a new token of the same `person` nor a failure has the room asked for before `until`; `waits` once either
   * came in between. `failed` while the server's last answer was a 5xx.
   */
  renewal: GrowingPause & { waits: boolean; failed: boolean; person?: string | null; people: number };
}
interface Listener {
  callback: (data: unknown) => void;
  once: boolean;
}
interface RoomSubscription {
  key: string;
  data: unknown[];
  /** Named by a generated call, which knows an `Any` argument from a text. */
  roomId?: string;
  handleEvent: (data: unknown) => void;
  handleResync?: () => void;
  handleRefused?: (error: unknown) => void;
  reads?: LiveRoomReads;
}

interface SubscribeRefusal {
  code?: string;
  statusCode?: number;
  data?: unknown;
  token?: number;
}

type WsRequestPayload = unknown | unknown[];

//? On a dead peer the `close` event waits for a Close frame that never comes, 30 s in Bun and a minute in Chrome.
const abandon = (ws: WebSocket) => {
  if ("terminate" in ws) (ws as unknown as Bun.WebSocket).terminate();
  else ws.close();
  ws.onclose?.(new CloseEvent("close", { code: 1006 }));
  ws.onmessage = null;
};

export class WsClient {
  /** What a room is called to a person or a hook. Two rooms can share it, so nothing is looked up by it. */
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
  readonly #reconnect = new WsReconnect(this.logger, () => this.#connect());
  readonly #heartbeat = new WsHeartbeat(this.logger, abandon);
  readonly #rooms = new WsRooms<SubscribeOption>();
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
  //? One for all rooms: those of a page that failed together are asked for together, and apart from other pages'.
  readonly #spread = Math.random() / 4;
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

  askSince(at: number) {
    this.#heartbeat.ask(at);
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
   * `null` drops that cookie server-side and revokes the rooms it authorized. With a token, an open socket asks again for
   * the rooms not accepted yet, such as those refused for the token before: at once, then after a pause that grows from a
   * second to a minute until they are accepted, and that a token of another person begins anew, three times at most.
   */
  setJwt(jwt: string | null) {
    if (this.#jwt === jwt) return;
    this.#jwt = jwt;
    if (this.#ws?.readyState !== WebSocket.OPEN) return;
    this.#sendAuth();
    if (!jwt) return;
    const person = personOf(jwt);
    for (const room of this.#rooms.all()) {
      const { people } = room.renewal;
      //? A token can name another person each time, by a record that every renewal makes anew.
      if (room.renewal.person !== person && people <= otherPeopleLimit)
        room.renewal = { ...notRenewed(), person, people: people + 1 };
      if (room.askedOf === this.#ws && !room.renewal.waits) this.#askRenewed(room);
    }
  }

  /** @internal Whether a room is still to be accepted: refused, not answered yet, or asked for once the socket opens. */
  get awaitsRooms() {
    return this.#rooms.all().some(({ askedOf }) => !this.connected || askedOf === this.#ws);
  }

  #sendAuth() {
    this.#ws?.send(JSON.stringify(websocketAuthContract.makeRequest(this.#jwt, nextFrameToken())));
  }

  //? An app may renew its token on every refusal, so a room refused under each one would be asked for without end.
  #askRenewed(room: SubscribeOption) {
    const { renewal } = room;
    const spreadMs = renewal.failed ? renewal.pauseMs * this.#spread : 0;
    const waitMs = renewal.until + spreadMs - performance.now();
    if (waitMs > 0) {
      renewal.waits = true;
      askLater(this.#rooms, room, waitMs, () => {
        room.renewal.waits = false;
        const isOpen = this.#ws?.readyState === WebSocket.OPEN;
        const isDue = this.#jwt || room.renewal.failed;
        if (isDue && isOpen && room.askedOf === this.#ws) this.#askRenewed(room);
      });
      return;
    }
    room.renewal = { ...renewal, ...grown(renewal) };
    this.#sendSubscribe(room, true, { since: room.since, rejoin: room.joined });
  }

  /** Opens the socket at the first emit or subscribe, so a page that never uses it never opens one. */
  connectOnUse() {
    this.#connectOnUse = true;
    if (this.#outbox.length > 0 || this.#rooms.size > 0) this.connect();
  }

  connect({ fresh = false }: { fresh?: boolean } = {}) {
    this.#connectRequested = true;
    if (fresh && this.#ws) {
      const stale = this.#ws;
      this.#ws = null;
      this.connected = false;
      this.#heartbeat.stop();
      stale.onopen = null;
      stale.onmessage = null;
      stale.close();
    }
    if (this.#ws && this.#ws.readyState !== WebSocket.CLOSED) return;
    this.logger.debug(`Connecting to ${this.url}`);
    this.#destroyed = false;
    this.#reconnect.restartCount();
    this.#connect();
  }

  #connect() {
    if (this.#destroyed || this.#opening) return;
    this.#reconnect.cancel();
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
      const { heardAt } = this.#heartbeat;
      this.#heartbeat.start(ws);
      // Before the resubscribes: the server applies it synchronously, so every room below is authorized with it.
      if (this.#jwt) this.#sendAuth();
      const reconnected = this.#hadConnection;
      this.#hadConnection = true;
      this.#rooms.all().forEach((option) => {
        const { roomId, epoch, seq } = option.cursor;
        const isCounted = reconnected && epoch !== null && seq !== null && roomId === option.joinedAs;
        const isReadSince = [...option.reads].some((reads) => reads.hasReadSince?.(heardAt));
        option.since = isCounted && !isReadSince ? { epoch, seq } : undefined;
        this.#sendSubscribe(option, true, { since: option.since, rejoin: option.joined });
        //? Counted afresh: a replay starts right after `since`, and a restarted server numbers from 1 again.
        option.cursor = { roomId: null, epoch: null, seq: null };
        option.recovering = reconnected;
        option.renewal = notRenewed();
      });
      const queued = this.#outbox;
      this.#outbox = [];
      const keepsNone = outboxLimitOf(this.#options.outboxLimit) === 0;
      if (this.#outboxDrops.count > 0 && !(keepsNone && this.#outboxDrops.noneWarned)) {
        this.logger.warn(`WebSocket dropped ${this.#outboxDrops.count} oldest queued message(s) while disconnected`);
        this.#outboxDrops.noneWarned ||= keepsNone;
      }
      this.#outboxDrops.count = 0;
      for (const frame of queued) this.#heartbeat.send(ws, frame);
      this.#handleMessage("connect", undefined);
    };
    this.#ws.onmessage = (e) => {
      this.#heartbeat.heard();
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
          //? Ahead of the hook, which may set a token that has the room asked for at once.
          const isRepeated = noteRefusal(this.#rooms.sentAs(parsed.token), parsed);
          if (!isRepeated) this.#tellEach([() => this.#options.onError?.(error, parsed.key)]);
          const room = this.#rooms.sentAs(parsed.token);
          if (room?.renewal.failed) {
            Object.assign(room.renewal, begunAnew(room.renewal));
            this.#askRenewed(room);
          } else if (room && parsed.statusCode === 429)
            refuseForLimit(this.#rooms, room, parsed, error, () => {
              if (this.#ws?.readyState === WebSocket.OPEN) this.#sendSubscribe(room, true, { rejoin: room.joined });
            });
          if (isRepeated) return;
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
            this.logger.verbose(`Websocket ${sub.subscribe ? "subscribe" : "unsubscribe"} accepted: ${sub.roomId}`);
            if (sub.subscribe) this.#acknowledge(sub);
            else this.#askAgain(sub.token);
            break;
          }
          case "pub": {
            const publishData = parsed as WebsocketPublishData;
            this.#handlePubsub(publishData.roomId, publishData.data, publishData.seq);
            break;
          }
          case "pong":
            this.#heartbeat.answered();
            break;
          case "auth": {
            const ack = parsed as WebsocketAuthAck;
            for (const roomId of ack.revokedRooms) {
              const named = this.#rooms.takenBackAs(roomId);
              //? One asked for after the token this answers, or about to be, has an answer of its own.
              const rooms = named.filter(
                ({ token, renewal }) => !(renewal.waits && this.#jwt) && (ack.token === undefined || token < ack.token),
              );
              if (named.length && !rooms.length) continue;
              for (const room of rooms) this.#rooms.delete(room);
              this.logger.warn(`Websocket room ${roomId} is no longer authorized`);
              const labels = rooms.map(({ key, data }) => WsClient.makeRoomId(key, data));
              for (const label of labels.length ? labels : [roomId]) this.#options.onRevoked?.(label);
            }
            break;
          }
          case "resync": {
            const { roomId, seq } = parsed as WebsocketResyncData;
            for (const room of this.#rooms.in(roomId)) {
              const last = lastSeqOf(room, roomId);
              if (seq !== undefined && last !== null && seq <= last) continue;
              if (seq !== undefined) Object.assign(room.cursor, { roomId, seq });
              this.#tellEach(room.resync);
            }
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
      this.#heartbeat.stop();
      //? Only a socket that stayed up ends the streak: a gateway that upgrades and drops at once is another failure.
      if (openedAt && Date.now() - openedAt >= WsClient.stableMs) this.#reconnect.restartCount();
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
      this.#options.onHandshake?.();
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
    if (this.#destroyed || this.#ws || this.#reconnect.pending || this.#state !== "closed") return;
    if (!this.#reconnect.schedule(this.url, this.#options.reconnect)) this.#setState("gaveUp");
  }

  //? Not a failure: the server ends a healthy socket on time, so the reconnect skips the backoff and its count.
  #renewThenReconnect() {
    this.#reconnect.restartCount();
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
      if (this.#destroyed || this.#ws || this.#reconnect.pending) return;
      this.#connect();
    });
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
    const option = this.#rooms.answeredBy(ack);
    if (!option) return;
    option.joinedAs = ack.roomId;
    //? An ack naming another frame answers a subscribe the room has since been left and joined again over.
    if (ack.token !== undefined && ack.token !== option.token) return;
    option.retries = 0;
    option.joined = true;
    option.askedOf = null;
    option.settled = ack.token !== undefined;
    option.since = undefined;
    option.renewal = notRenewed();
    if (ack.cursor) {
      const seq = lastSeqOf(option, ack.roomId);
      //? A frame that came before the room's first ack is numbered by the room just left, unless the ack replayed it.
      const isRenumbered = option.cursor.epoch === null && !ack.replayed;
      const isAhead = seq !== null && !isRenumbered && seq > ack.cursor.seq;
      option.cursor = { roomId: ack.roomId, epoch: ack.cursor.epoch, seq: isAhead ? seq : ack.cursor.seq };
    }
    const current = !!ack.current && option.asked >= option.resync.size;
    const missed = ack.current === false || (option.recovering && !ack.replayed && !current);
    option.recovering = false;
    for (const reads of [...option.reads]) reads.subscribed(ack.current);
    if (missed) this.#tellEach(option.resync);
  }
  //? A subscribe that still stands and joined nothing: another of this socket's took its place in the room, was left
  //? over it, or the room was withdrawn meanwhile, which the guard answers this time with a refusal.
  #askAgain(token: number | undefined) {
    const option = this.#rooms.sentAs(token);
    if (!option || option.retries >= subscribeRetryLimit) return;
    option.retries += 1;
    this.#sendSubscribe(option, true, { rejoin: option.joined });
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
    for (const room of this.#rooms.in(roomId)) {
      const last = lastSeqOf(room, roomId);
      //? A frame numbered at or below the last one taken arrived twice, once replayed and once live.
      if (seq !== undefined && last !== null && seq <= last) continue;
      if (seq !== undefined) Object.assign(room.cursor, { roomId, seq });
      this.#tellEach(room.listener, data);
      //? A hole in the numbering is a frame the server dropped for this socket, under backpressure.
      if (seq !== undefined && last !== null && seq > last + 1) this.#tellEach(room.resync);
    }
  }

  //? The room's cursor has moved past the frame, so one that a throwing listener kept from the others is gone for good.
  #tellEach<Args extends unknown[]>(listeners: Iterable<(...args: Args) => void>, ...args: Args) {
    for (const listener of listeners)
      try {
        listener(...args);
      } catch (error) {
        this.logger.error(`WebSocket listener failed: ${error instanceof Error ? error.message : error}`);
      }
  }

  destroy() {
    this.logger.debug(`WebSocket destroying`);
    this.#destroyed = true;
    this.#connectRequested = false;
    this.#connectOnUse = false;
    this.#heartbeat.stop();
    this.#reconnect.cancel();
    for (const timer of this.#unconnectedWarnTimers.values()) clearTimeout(timer);
    this.#unconnectedWarnTimers.clear();
    this.#outbox = [];
    this.#outboxDrops.count = 0;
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
    this.#rooms.clear();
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
    if (this.#listenerMap.get(key)?.size) return true;
    return this.#rooms.all().some((room) => room.listener.size > 0 && WsClient.makeRoomId(room.key, room.data) === key);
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
    this.#heartbeat.send(this.#ws, frame);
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
    const roomId = roomIdOf(option);
    let roomSubscribe = this.#rooms.get(roomId);
    if (!roomSubscribe) {
      roomSubscribe = {
        roomId,
        joinedAs: null,
        key: option.key,
        data: option.data,
        listener: new Set(),
        resync: new Set(),
        cursor: { roomId: null, epoch: null, seq: null },
        recovering: false,
        refused: new Set(),
        reads: new Set(),
        joined: false,
        asked: 0,
        retries: 0,
        token: 0,
        askedOf: null,
        settled: false,
        renewal: notRenewed(),
      };
      this.#rooms.add(roomSubscribe);
      this.logger.verbose(`Websocket subscribe pubsub for ${roomId}`);
    }
    const joined = roomSubscribe.listener.size > 0;
    if (option.reads) roomSubscribe.reads.add(option.reads);
    //? Sent again for a room already joined only to ask about the rows this subscriber shows.
    if ((!joined || option.reads) && this.#ws?.readyState === WebSocket.OPEN) this.#sendSubscribe(roomSubscribe, true);
    roomSubscribe.listener.add(option.handleEvent);
    if (option.handleResync) roomSubscribe.resync.add(option.handleResync);
    if (option.handleRefused) roomSubscribe.refused.add(option.handleRefused);
    if (!this.#ws) this.#requireConnection("subscribe", option.key);
    this.logger.verbose(`Websocket subscribe pubsub for ${roomId} - ${roomSubscribe.listener.size} listeners added`);
    return this;
  }
  unsubscribe(option: RoomSubscription) {
    const roomId = roomIdOf(option);
    const roomSusbscribe = this.#rooms.get(roomId);
    if (!roomSusbscribe) return;
    roomSusbscribe.listener.delete(option.handleEvent);
    if (option.handleResync) roomSusbscribe.resync.delete(option.handleResync);
    if (option.handleRefused) roomSusbscribe.refused.delete(option.handleRefused);
    if (option.reads) roomSusbscribe.reads.delete(option.reads);
    this.logger.verbose(`Unsubscribe pubsub for ${roomId} - ${roomSusbscribe.listener.size} listeners remaining`);
    if (roomSusbscribe.listener.size === 0) {
      this.#rooms.delete(roomSusbscribe);
      //? Another argument list the server parsed into the same room still listens there.
      const isShared = this.#rooms.all().some(({ joinedAs }) => joinedAs && joinedAs === roomSusbscribe.joinedAs);
      if (!isShared && this.#ws?.readyState === WebSocket.OPEN) this.#sendSubscribe(roomSusbscribe, false);
      this.logger.verbose(`Websocket unsubscribe for ${roomId}`);
    }
  }
  #sendSubscribe(
    option: SubscribeOption,
    subscribe: boolean,
    { since, rejoin }: Pick<WebsocketReqData, "since" | "rejoin"> = {},
  ) {
    if (subscribe) {
      option.token = nextFrameToken();
      option.askedOf = this.#ws;
      option.settled = false;
      option.renewal.waits = false;
    }
    const asked = subscribe ? [...option.reads].map((reads) => reads.cursors() ?? []) : [];
    option.asked = asked.filter(({ length }) => length).length;
    const reads = asked.flat();
    const payload: WebsocketReqData = {
      key: option.key,
      data: option.data,
      subscribe,
      ...(subscribe ? { token: option.token } : {}),
      ...(since ? { since } : {}),
      ...(rejoin && !since ? { rejoin } : {}),
      ...(reads.length ? { reads } : {}),
    };
    this.#ws?.send(JSON.stringify(payload));
  }
}

const roomIdOf = ({ key, data, roomId }: RoomSubscription) =>
  roomId ?? websocketRoomContract.roomOf(key, data.map(websocketRoomContract.tokenOf));

const lastSeqOf = ({ cursor }: SubscribeOption, serverRoomId: string) =>
  cursor.roomId === serverRoomId ? cursor.seq : null;

const notRenewed = (): SubscribeOption["renewal"] => ({ pauseMs: 0, until: 0, waits: false, failed: false, people: 0 });

//? Its ids alone: with a claim that each renewal rewrites, every token would look like another person's.
const personOf = (jwt: string) => {
  try {
    const claims = Object.entries(decodeJwtPayload<Record<string, unknown>>(jwt));
    const ids = claims.map(([claim, value]) => (isRecord(value) ? value.id : idClaims.test(claim) && value));
    return JSON.stringify(ids.filter(Boolean));
  } catch {
    return null;
  }
};
const idClaims = /^(sub|u?id|(user|account)_?id)$/i;

const otherPeopleLimit = 3;
const subscribeRetryLimit = 5;
let lastFrameToken = 0;
const nextFrameToken = () => ++lastFrameToken;

const askLater = (rooms: WsRooms<SubscribeOption>, room: SubscribeOption, waitMs: number, ask: () => void) => {
  const { token } = room;
  setTimeout(() => {
    if (rooms.get(room.roomId) === room && room.token === token) ask();
  }, waitMs).unref?.();
};

//? A room refused for a limit is dropped, or every reconnect would send it again and be refused again; one refused
//? for a budget is sent again after the server's `seconds`, plus up to a second per attempt so sockets refused
//? together do not return together, and dropped like a limit once it has been sent `subscribeRetryLimit` times.
//? A room that was live is dropped only for what its own socket holds: what others hold on a server they were all
//? moved to is no fault of its own, and the place it needs comes free.
const subscribeRetryDelayOf = (refusal: SubscribeRefusal, option: SubscribeOption) => {
  const data = isRecord(refusal.data) ? refusal.data : {};
  const isLimit = refusal.code === "liveRoomLimit";
  if (option.joined ? isLimit && data.per === "socket" : isLimit || option.retries >= subscribeRetryLimit) return null;
  option.retries += 1;
  const seconds = Number(isLimit ? 5 * 2 ** Math.min(4, option.retries - 1) : data.seconds);
  const waitMs = Math.min(60, Math.max(1, Number.isFinite(seconds) ? seconds : 1)) * 1_000;
  return waitMs + Math.random() * 1_000 * Math.min(subscribeRetryLimit, option.retries);
};

/** Whether the server failed again at a room its last answer had failed at. */
const noteRefusal = (room: SubscribeOption | undefined, { statusCode = 500 }: SubscribeRefusal) => {
  if (!room) return false;
  const hadFailed = room.renewal.failed;
  room.recovering = true;
  room.renewal.failed = statusCode >= 500;
  if (room.renewal.failed) room.retries = 0;
  return hadFailed && room.renewal.failed;
};

const refuseForLimit = (
  rooms: WsRooms<SubscribeOption>,
  room: SubscribeOption,
  refusal: SubscribeRefusal,
  error: unknown,
  resend: () => void,
) => {
  const retryInMs = subscribeRetryDelayOf(refusal, room);
  if (retryInMs !== null) {
    room.askedOf = null;
    askLater(rooms, room, retryInMs, resend);
    return;
  }
  rooms.delete(room);
  for (const handler of room.refused) handler(error);
};

const outboxLimitOf = (outboxLimit: number | undefined) => {
  if (outboxLimit === undefined || Number.isNaN(outboxLimit)) return WsClient.defaultOutboxLimit;
  return outboxLimit < 0 ? Number.POSITIVE_INFINITY : Math.floor(outboxLimit);
};
