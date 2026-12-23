import { hostname } from "node:os";
import { getEnv } from "akanjs/base";
import { adapt } from "../adapt";
import { RedisCache } from "./cache.adaptor";
import { OnceAMinute } from "./onceAMinute";
import { RedisEnvelope } from "./redisEnvelope";
import { RedisPulse } from "./redisPulse";

export interface WsSocketData {
  socketId?: string;
  createdAt?: number;
}
export type WsRedisEventHandler = (roomId: string, data: unknown) => void;

/** A committed write to a model that live slices route, as text every server of the app turns back into documents. */
export interface LiveChange {
  refName: string;
  next: string;
  /** Absent on a create. */
  previous?: string;
}
export type LiveChangeHandler = (change: LiveChange) => void;

/**
 * Where an adaptor reports a model's changes in the one order every server of the app hears them, which is what lets a
 * server vouch for a list another one read. An `id` is unique and must not be guessable.
 */
export interface LiveChangeFeed {
  /** A change this server is publishing: it has no place in the order until `placed` names it. */
  wrote(id: string, change: LiveChange): void;
  /** `id` stands here: a change of this server's own come back, or a mark that carries none. */
  placed(refName: string, id: string): void;
  /** A change another server published; an older server names no id. */
  heard(change: LiveChange, id?: string): void;
  /** Changes may have been missed, so what was heard before no longer leads up to what is heard next. */
  lost(): void;
}

/** Claim name to values: a socket whose credential carries any one of them is meant. */
export type WsCredentialClaims = Record<string, string[]>;

export interface WsRevocationOption {
  /** The sockets stay open and their rooms are authorized again. An adaptor that ignores it closes them instead. */
  recheck?: boolean;
}
export type WsRevocationHandler = (claims: WsCredentialClaims, option?: WsRevocationOption) => void;

export interface WebsocketPublishOption {
  /** Only the newest frame for the room matters, so an undelivered older one may be dropped for it. */
  coalesce?: boolean;
}

export interface WebsocketJoinOption {
  /** The model a live room is routed by: its events come from that model's changes, never from a `publish`. */
  live?: string;
}

export interface WebsocketAdaptor {
  /** Across every server instance. */
  publish(roomId: string, data: unknown, option?: WebsocketPublishOption): void;
  setEventHandler(handler: WsRedisEventHandler): void;
  clearEventHandler(): void;
  /**
   * After a lost cross-server channel returns — a loss the still-open client socket never notices — with the rooms held
   * here, which may have missed events meanwhile. Called once their events reach this server again, since each room
   * refetches on it and would miss an event published before then. Optional.
   */
  onRecovered?(handler: (rooms: string[]) => void): void;
  /** To the app's other servers, behind the gateway only those with a room for its model; a writer knows only its own. */
  publishChange?(change: LiveChange): void;
  onChange?(handler: LiveChangeHandler): void;
  /** The models this server holds live rooms for, each time that changes, so changes to the rest pass it by. */
  reportLiveModels?(models: string[]): void;
  /**
   * Hears every change to these models from now on, rooms or none, and places a mark for each model once it does.
   * Without it a live list is read again after each first subscribe, as no server can tell what it missed.
   */
  followChanges?(models: string[], feed: LiveChangeFeed): void;
  /** To the app's other servers, each closing its own sockets whose credential carries one of the claims. */
  publishRevocation?(claims: WsCredentialClaims, option?: WsRevocationOption): void;
  onRevocation?(handler: WsRevocationHandler): void;
  /** Resolves once what another server publishes to the room reaches this one, or sooner if that link is down or stalls. */
  joinRoom(ws: Bun.ServerWebSocket<unknown>, room: string, option?: WebsocketJoinOption): Promise<void>;
  leaveRoom(ws: Bun.ServerWebSocket<unknown>, room: string): Promise<void>;
  leaveAllRooms(ws: Bun.ServerWebSocket<unknown>): Promise<void>;
  registerSocket(ws: Bun.ServerWebSocket<unknown>, meta?: Record<string, string>): Promise<void>;
  unregisterSocket(ws: Bun.ServerWebSocket<unknown>): Promise<void>;
  /** Publishes waiting for the cross-server link to take them; absent for an adaptor that holds none back. */
  readonly bufferedCount?: number;
}

interface BufferedMessage {
  channel: string;
  roomId: string;
  message: Buffer;
  coalesce: boolean;
  seq: number;
}

interface HeldRoom {
  sockets: Set<string>;
  channel: string;
}

interface RedisHandlers {
  event: WsRedisEventHandler | null;
  change: LiveChangeHandler | null;
  recovery: ((rooms: string[]) => void) | null;
  revocation: WsRevocationHandler | null;
}

interface ChannelHold {
  rooms: number;
  reply?: Promise<void>;
  confirmed: boolean;
}

export class WebSocketRedisAdaptor
  extends adapt("wsRedis", ({ plug, env }) => ({
    channelPrefix: plug(RedisCache, (cache) => cache.keyPrefix),
    // Unique per process: a server skips the messages it published itself, and two replicas in one pod are two servers.
    serverId: env(() => {
      const { appName, environment } = getEnv();
      return `${appName}-${environment}-${process.env.POD_NAME ?? hostname()}-${process.pid}`;
    }),
    publisher: plug(RedisCache, (cache) =>
      cache.getClient().duplicate({ lazyConnect: true, retryStrategy: (times) => Math.min(times * 200, 1_000) }),
    ),
    subscriber: plug(RedisCache, (cache) =>
      cache.getClient().duplicate({ lazyConnect: true, retryStrategy: (times) => Math.min(times * 200, 1_000) }),
    ),
  }))
  implements WebsocketAdaptor
{
  //* Every server of an app must split rooms the same way, or it listens on shards the others never publish to. More
  //* shards bring what a server hears closer to its own rooms, at one more SUBSCRIBE for a room alone in its shard.
  static readonly #shards = 16_384;
  //? A link that stalls without closing would otherwise hold a subscribe's ack for as long as it stalls.
  static readonly #subscribeTimeoutMs = 3_000;
  readonly #buffer: BufferedMessage[] = [];
  readonly #maxBufferSize = 10000;
  readonly #rooms = new Map<string, HeldRoom>();
  readonly #socketRooms = new Map<string, Set<string>>();
  readonly #channels = new Map<string, ChannelHold>();
  readonly #handlers: RedisHandlers = { event: null, change: null, recovery: null, revocation: null };
  #publisherReady = false;
  #draining = false;
  #drained: Promise<void> = Promise.resolve();
  #retryTimer: ReturnType<typeof setTimeout> | null = null;
  #retries = 0;
  #sent = 0;
  #subscriberReady = false;
  /** Whether the subscriber has ever been up, so the first `ready` is a start rather than a recovery. */
  #subscriberStarted = false;
  #destroyed = false;
  /** The models followed, by channel. */
  readonly #followed = new Map<string, string>();
  #feed: LiveChangeFeed | null = null;
  readonly #lossWaiters = new Set<() => void>();
  readonly #logs = new OnceAMinute();

  get bufferedCount() {
    return this.#buffer.length;
  }

  #roomChannel(roomId: string) {
    return `${this.channelPrefix}ws:room:${Bun.hash.crc32(roomId) % WebSocketRedisAdaptor.#shards}`;
  }

  #changeChannel(refName: string) {
    return `${this.channelPrefix}ws:change:${refName}`;
  }

  get #revocationChannel() {
    return `${this.channelPrefix}ws:revoke`;
  }

  override async onInit() {
    //* Not `connect`: ioredis writes a PUBLISH during the handshake and loses it if the handshake fails. It resends what
    //* a dropped connection left unanswered just before `ready`, so a drain started here goes out behind those.
    this.publisher.on("ready", () => {
      this.#publisherReady = true;
      this.logger.verbose("Publisher connected");
      this.#cancelRetry();
      void this.#flushBuffer();
    });
    this.publisher.on("close", () => {
      if (!this.#publisherReady) return;
      this.#publisherReady = false;
      this.logger.warn("Publisher disconnected, buffering messages...");
    });
    //? One more comes with every try to reach a Redis that is away.
    for (const [link, client] of [
      ["Publisher", this.publisher],
      ["Subscriber", this.subscriber],
    ] as const)
      client.on("error", (err: Error) => {
        if (this.#logs.allows(`${link}:${err.message}`)) this.logger.warn(`${link} error: ${err.message}`);
      });

    //* Off, so the `ready` loop below alone decides what is subscribed: ioredis would also restore a channel whose
    //* UNSUBSCRIBE it dropped in an outage, and that channel would stay subscribed with no room on it.
    this.subscriber.options.autoResubscribe = false;
    // What other servers published while the subscriber was down is lost, while every socket here stays open.
    this.subscriber.on("close", () => {
      this.#loseSubscriber();
      this.#feed?.lost();
      if (!this.#subscriberReady) return;
      this.#subscriberReady = false;
      //? Redis's idle `timeout` spares only a client holding a channel, so it cuts off a server holding no room.
      if (this.#channels.size)
        this.logger.warn("Subscriber disconnected; cross-server events are being missed until it returns");
    });
    this.subscriber.on("ready", () => {
      //? ioredis can still emit a `ready` it queued before `disconnect()`: a resync then reaches sockets being shut down.
      if (this.#destroyed) return;
      //* A SUBSCRIBE ioredis rejected in an outage included. `ready` fires before Redis answers what ioredis resent, so
      //* no earlier reply vouches for the new connection.
      const replies = [...this.#channels].map(([channel, hold]) => this.#subscribe(channel, hold));
      if (this.#handlers.revocation) this.#subscribeRevocations();
      const recovering = !this.#subscriberReady && this.#subscriberStarted && this.#channels.size > 0;
      this.#subscriberReady = true;
      this.#subscriberStarted = true;
      if (!recovering) return;
      this.logger.warn("Subscriber reconnected; asking every room on this server to resynchronize");
      //? Once Redis hands this server its rooms' events again: a room that refetched sooner could miss an event published
      //? meanwhile. A link that stalls has them told at the cap a join waits, and again once it answers; one that drops
      //? first has them told at the next `ready`.
      let lost = false;
      const recover = () => {
        if (!lost) this.#handlers.recovery?.([...this.#rooms.keys()]);
      };
      const timer = setTimeout(recover, WebSocketRedisAdaptor.#subscribeTimeoutMs);
      const lose = () => {
        lost = true;
        clearTimeout(timer);
      };
      this.#lossWaiters.add(lose);
      void Promise.all(replies).then(() => {
        this.#lossWaiters.delete(lose);
        clearTimeout(timer);
        recover();
      });
    });

    for (const client of [this.publisher, this.subscriber]) {
      RedisPulse.keep(client);
      await client.connect();
    }
    this.subscriber.on("messageBuffer", (channel: Buffer, message: Buffer) =>
      this.#receive(message, channel.toString("utf-8")),
    );
    this.logger.verbose(`WebSocket Redis adaptor initialized (serverId: ${this.serverId})`);
  }

  override async onDestroy() {
    this.#destroyed = true;
    this.#loseSubscriber();
    this.#subscriberReady = false;
    this.subscriber.disconnect();
    if (this.publisher) {
      this.#cancelRetry();
      //? One deadline for both waits below: a link that stalls without closing answers neither.
      const stalled = Promise.withResolvers<"stalled">();
      const timer = setTimeout(() => stalled.resolve("stalled"), 1_000);
      //? A batch the publisher was cut off under waits in ioredis for Redis to return, which a shutdown must not.
      if (this.#publisherReady) await Promise.race([this.#flushBuffer(), this.#closed(), stalled.promise]);
      this.#cancelRetry();
      const connected = this.#publisherReady;
      this.#publisherReady = false;
      //? `disconnect` returns with the socket still writing, and the process exits next, so the rest of a backlog never
      //? leaves. Redis answers QUIT only after every command ahead of it.
      const ended = connected
        ? await Promise.race([this.publisher.quit().catch(() => undefined), this.#closed(), stalled.promise])
        : undefined;
      clearTimeout(timer);
      if (ended === "stalled")
        this.logger.warn(
          "Redis did not answer within 1 s of shutdown; cross-server events still being sent may be lost",
        );
      //? On a link that already ended, ioredis would arm a 2 s destroy timer that no close ever clears.
      if (this.publisher.status !== "end") this.publisher.disconnect();
    }
    Object.assign(this.#handlers, { event: null, change: null, recovery: null, revocation: null });
    this.#rooms.clear();
    this.#socketRooms.clear();
    this.#channels.clear();
    this.#followed.clear();
    this.#feed = null;
    this.logger.verbose("WebSocket Redis adaptor destroyed");
  }

  publish(roomId: string, data: unknown, { coalesce = false }: WebsocketPublishOption = {}): void {
    const bytes = data instanceof Uint8Array;
    const payload = bytes ? data : JSON.stringify(data);
    if (payload === undefined) {
      this.logger.warn(`Nothing to publish to ${roomId}: the payload has no JSON form`);
      return;
    }
    this.#send({
      channel: this.#roomChannel(roomId),
      roomId,
      message: RedisEnvelope.pack(this.serverId, bytes ? "bytes" : "json", roomId, payload),
      coalesce,
      seq: this.#sent++,
    });
  }

  publishChange(change: LiveChange): void {
    const id = crypto.randomUUID();
    this.#feed?.wrote(id, change);
    this.#send({
      channel: this.#changeChannel(change.refName),
      roomId: "",
      message: RedisEnvelope.pack(this.serverId, "change", id, JSON.stringify(change)),
      coalesce: false,
      seq: this.#sent++,
    });
  }

  onChange(handler: LiveChangeHandler): void {
    this.#handlers.change = handler;
  }

  followChanges(models: string[], feed: LiveChangeFeed): void {
    this.#feed = feed;
    for (const model of models) {
      const channel = this.#changeChannel(model);
      if (this.#followed.has(channel)) continue;
      this.#followed.set(channel, model);
      const hold = this.#hold(channel);
      if (hold.confirmed) this.#mark(channel);
      else void this.#subscribe(channel, hold);
    }
  }

  #mark(channel: string) {
    this.#send({
      channel,
      roomId: "",
      message: RedisEnvelope.pack(this.serverId, "mark", crypto.randomUUID(), ""),
      coalesce: false,
      seq: this.#sent++,
    });
  }

  publishRevocation(claims: WsCredentialClaims, { recheck = false }: WsRevocationOption = {}): void {
    this.#send({
      channel: this.#revocationChannel,
      roomId: "",
      message: RedisEnvelope.pack(this.serverId, recheck ? "recheck" : "revoke", "", JSON.stringify(claims)),
      coalesce: false,
      seq: this.#sent++,
    });
  }

  //? Kept out of `#channels`, whose count decides the room resync and the outage warning: neither means anything here.
  onRevocation(handler: WsRevocationHandler): void {
    this.#handlers.revocation = handler;
    if (this.#subscriberReady) this.#subscribeRevocations();
  }

  #subscribeRevocations() {
    this.subscriber.subscribe(this.#revocationChannel).catch((err: Error) => {
      this.logger.warn(`Subscribe to ${this.#revocationChannel} failed: ${err.message}`);
    });
  }

  //? Behind a non-empty buffer a message waits its turn: published now, it would overtake the ones still draining.
  #send(buffered: BufferedMessage) {
    if (!this.#publisherReady || this.#draining || this.#buffer.length) {
      this.#addToBuffer(buffered);
      void this.#flushBuffer();
      return;
    }
    this.publisher.publish(buffered.channel, buffered.message).catch((err: Error) => {
      if (this.#refused(buffered, err)) return;
      this.logger.warn(`Publish failed, buffering: ${err.message}`);
      this.#requeue([buffered]);
      void this.#flushBuffer();
    });
  }

  setEventHandler(handler: WsRedisEventHandler): void {
    this.#handlers.event = handler;
  }

  clearEventHandler(): void {
    this.#handlers.event = null;
  }

  onRecovered(handler: (rooms: string[]) => void): void {
    this.#handlers.recovery = handler;
  }

  async joinRoom(ws: Bun.ServerWebSocket<unknown>, room: string, { live }: WebsocketJoinOption = {}): Promise<void> {
    const socketId = this.#getSocketId(ws);
    let held = this.#rooms.get(room);
    if (!held) {
      held = { sockets: new Set(), channel: live ? this.#changeChannel(live) : this.#roomChannel(room) };
      this.#rooms.set(room, held);
      this.#hold(held.channel);
    }
    held.sockets.add(socketId);
    const rooms = this.#socketRooms.get(socketId) ?? new Set<string>();
    rooms.add(room);
    this.#socketRooms.set(socketId, rooms);
    await this.#awaitChannel(held.channel);
  }

  async leaveRoom(ws: Bun.ServerWebSocket<unknown>, room: string): Promise<void> {
    const socketId = this.#getSocketId(ws);
    this.#forget(socketId, room);
    const rooms = this.#socketRooms.get(socketId);
    rooms?.delete(room);
    if (rooms?.size === 0) this.#socketRooms.delete(socketId);
  }

  async leaveAllRooms(ws: Bun.ServerWebSocket<unknown>): Promise<void> {
    const socketId = this.#getSocketId(ws);
    for (const room of this.#socketRooms.get(socketId) ?? []) this.#forget(socketId, room);
    this.#socketRooms.delete(socketId);
  }

  /** `AppWsData` mints the id at the handshake; the fallback covers a socket upgraded outside the app router. */
  #getSocketId(ws: Bun.ServerWebSocket<unknown>): string {
    const data = ws.data as WsSocketData;
    data.socketId ??= Bun.randomUUIDv7();
    return data.socketId;
  }

  async registerSocket(ws: Bun.ServerWebSocket<unknown>): Promise<void> {
    this.#getSocketId(ws);
  }

  async unregisterSocket(ws: Bun.ServerWebSocket<unknown>): Promise<void> {
    await this.leaveAllRooms(ws);
  }

  #forget(socketId: string, room: string) {
    const held = this.#rooms.get(room);
    if (!held?.sockets.delete(socketId) || held.sockets.size) return;
    this.#rooms.delete(room);
    this.#release(held.channel);
  }

  #hold(channel: string) {
    const hold = this.#channels.get(channel) ?? { rooms: 0, confirmed: false };
    hold.rooms += 1;
    this.#channels.set(channel, hold);
    return hold;
  }

  #release(channel: string) {
    const hold = this.#channels.get(channel);
    if (!hold) return;
    hold.rooms -= 1;
    if (hold.rooms > 0) return;
    this.#channels.delete(channel);
    this.subscriber.unsubscribe(channel).catch((err: Error) => {
      this.logger.warn(`Unsubscribe from ${channel} failed: ${err.message}`);
    });
  }

  //? Redis hands this connection every PUBLISH it runs after the SUBSCRIBE, so once the reply is in, nothing later is lost.
  async #awaitChannel(channel: string) {
    const hold = this.#channels.get(channel);
    if (!hold || hold.confirmed) return;
    const reply = hold.reply ?? this.#subscribe(channel, hold);
    if (!this.#subscriberReady) return;
    //? Per wait, not one promise held until the next close: every race would leave a reaction on it until then.
    let wake = () => {};
    const woken = new Promise<void>((resolve) => {
      wake = resolve;
    });
    this.#lossWaiters.add(wake);
    const timer = setTimeout(wake, WebSocketRedisAdaptor.#subscribeTimeoutMs);
    try {
      await Promise.race([reply, woken]);
    } finally {
      clearTimeout(timer);
      this.#lossWaiters.delete(wake);
    }
  }

  #loseSubscriber() {
    for (const wake of this.#lossWaiters) wake();
    this.#lossWaiters.clear();
  }

  #subscribe(channel: string, hold: ChannelHold): Promise<void> {
    const reply: Promise<void> = this.subscriber.subscribe(channel).then(
      () => {
        if (hold.reply !== reply) return;
        hold.confirmed = true;
        if (this.#followed.has(channel)) this.#mark(channel);
      },
      (err: Error) => {
        this.logger.warn(`Subscribe to ${channel} failed: ${err.message}`);
        if (hold.reply === reply) hold.reply = undefined;
      },
    );
    hold.reply = reply;
    hold.confirmed = false;
    return reply;
  }

  #receive(message: Buffer, channel: string) {
    try {
      const unpacked = RedisEnvelope.unpack(message, (version) => {
        if (this.#logs.allows("version"))
          this.logger.warn(`Dropping cross-server events of envelope version ${version}; this server reads 1`);
      });
      if (!unpacked) return;
      const own = unpacked.origin === this.serverId;
      const isChange = unpacked.kind === RedisEnvelope.kind.change;
      const model = this.#followed.get(channel);
      if (model && ((own && isChange) || unpacked.kind === RedisEnvelope.kind.mark))
        this.#feed?.placed(model, unpacked.roomId);
      if (own) return;
      if (isChange) {
        const change = JSON.parse(unpacked.payload.toString()) as LiveChange;
        if (model) this.#feed?.heard(change, unpacked.roomId || undefined);
        this.#handlers.change?.(change);
        return;
      }
      const recheck = unpacked.kind === RedisEnvelope.kind.recheck;
      if (recheck || unpacked.kind === RedisEnvelope.kind.revoke) {
        this.#handlers.revocation?.(JSON.parse(unpacked.payload.toString()) as WsCredentialClaims, { recheck });
        return;
      }
      // A shard carries other rooms too; a server with nobody in this one stops before reading the payload.
      const handleEvent = this.#handlers.event;
      if (!handleEvent || !this.#rooms.has(unpacked.roomId)) return;
      const data =
        unpacked.kind === RedisEnvelope.kind.bytes
          ? new Uint8Array(unpacked.payload)
          : (JSON.parse(unpacked.payload.toString()) as unknown);
      handleEvent(unpacked.roomId, data);
    } catch (err) {
      this.logger.warn(`Failed to handle Redis WS message: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  #addToBuffer(buffered: BufferedMessage): void {
    if (buffered.coalesce) {
      const stale = this.#buffer.findIndex(
        (item) => item.coalesce && item.roomId === buffered.roomId && item.channel === buffered.channel,
      );
      if (stale >= 0) this.#buffer.splice(stale, 1);
    }
    if (this.#buffer.length >= this.#maxBufferSize) {
      this.#buffer.shift();
      this.logger.warn("Buffer full, dropping oldest message");
    }
    this.#buffer.push(buffered);
  }

  #requeue(failed: BufferedMessage[]) {
    this.#buffer.push(...failed);
    this.#buffer.sort((a, b) => a.seq - b.seq);
    const newest = new Map<string, number>();
    for (const { coalesce, channel, roomId, seq } of this.#buffer)
      if (coalesce) newest.set(`${channel}\0${roomId}`, seq);
    const kept = this.#buffer.filter(
      ({ coalesce, channel, roomId, seq }) => !coalesce || newest.get(`${channel}\0${roomId}`) === seq,
    );
    const over = Math.max(0, kept.length - this.#maxBufferSize);
    this.#buffer.splice(0, this.#buffer.length, ...kept.slice(over));
    if (over) this.logger.warn(`Buffer full, dropping the oldest ${over} messages`);
  }

  #flushBuffer(): Promise<void> {
    if (!this.#draining && !this.#retryTimer && this.#publisherReady && this.publisher && this.#buffer.length) {
      this.#draining = true;
      this.#drained = this.#drain();
    }
    return this.#drained;
  }

  //? Not awaited one by one: ioredis writes commands to its one connection in the order they were issued.
  async #drain(): Promise<void> {
    try {
      while (this.#publisherReady && this.#buffer.length) {
        this.logger.verbose(`Flushing ${this.#buffer.length} buffered messages`);
        const batch = this.#buffer.splice(0);
        const results = await Promise.allSettled(
          batch.map((buffered) => this.publisher.publish(buffered.channel, buffered.message)),
        );
        const failed = batch.filter((buffered, idx) => {
          const result = results[idx];
          return result.status === "rejected" && !this.#refused(buffered, result.reason);
        });
        if (!failed.length) {
          this.#retries = 0;
          continue;
        }
        this.#requeue(failed);
        this.logger.warn(`Flush failed, ${this.#buffer.length} messages remain buffered`);
        if (this.#publisherReady) this.#retryLater();
        break;
      }
    } finally {
      this.#draining = false;
    }
  }

  //? An ACL refuses the channel on every retry too, and a retried message holds back every one queued behind it.
  //? Logged per family, not per shard, and again after a minute, so an ACL fixed and broken again is heard.
  #refused({ channel }: BufferedMessage, err: unknown) {
    if (!(err instanceof Error) || !err.message.startsWith("NOPERM")) return false;
    const family = channel.slice(0, channel.lastIndexOf(":"));
    if (!this.#logs.allows(family)) return true;
    this.logger.error(`Redis refused a PUBLISH to ${channel}; events on ${family} are being dropped: ${err.message}`);
    return true;
  }

  //? An error reply leaves the publisher connected, and a flush on the next send would fail the same way.
  #retryLater() {
    this.#retries += 1;
    this.#retryTimer = setTimeout(
      () => {
        this.#retryTimer = null;
        void this.#flushBuffer();
      },
      Math.min(this.#retries * 200, 5000),
    );
  }

  #cancelRetry() {
    if (this.#retryTimer) clearTimeout(this.#retryTimer);
    this.#retryTimer = null;
  }

  #closed() {
    return new Promise<void>((resolve) => this.publisher.once("close", () => resolve()));
  }
}
