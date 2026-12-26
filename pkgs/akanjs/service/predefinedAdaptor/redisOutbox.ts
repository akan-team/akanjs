import type { Logger } from "akanjs/common";
import type { Redis } from "ioredis";
import { OnceAMinute } from "./onceAMinute";

/** What the outbox reads off its adaptor, whose client and logger are injected after it is constructed. */
export interface RedisOutboxHost {
  readonly publisher: Redis;
  readonly logger: Logger;
}

export interface OutboxMessage {
  channel: string;
  roomId: string;
  message: Buffer;
  coalesce: boolean;
}

interface BufferedMessage extends OutboxMessage {
  seq: number;
}

/** Publishes in the order sent, and holds back what a Redis that is away cannot take yet. */
export class RedisOutbox {
  static readonly #maxBufferSize = 10000;
  //? ioredis sends what a lost link left unanswered again once Redis is back, which can be an outage away.
  static readonly #answerWaitMs = 3_000;
  readonly #host: RedisOutboxHost;
  readonly #buffer: BufferedMessage[] = [];
  readonly #refusals = new OnceAMinute();
  #ready = false;
  #draining = false;
  #drained: Promise<void> = Promise.resolve();
  #retryTimer: ReturnType<typeof setTimeout> | null = null;
  #retries = 0;
  #sent = 0;

  constructor(host: RedisOutboxHost) {
    this.#host = host;
  }

  get size() {
    return this.#buffer.length;
  }

  listen() {
    const { publisher, logger } = this.#host;
    //* Not `connect`: ioredis writes a PUBLISH during the handshake and loses it if the handshake fails. It resends what
    //* a dropped connection left unanswered just before `ready`, so a drain started here goes out behind those.
    publisher.on("ready", () => {
      this.#ready = true;
      logger.verbose("Publisher connected");
      this.#cancelRetry();
      void this.#flush();
    });
    publisher.on("close", () => {
      if (!this.#ready) return;
      this.#ready = false;
      logger.warn("Publisher disconnected, buffering messages...");
    });
  }

  send(message: OutboxMessage) {
    void this.#publish(message);
  }

  /** Whether Redis has the message; one it could not take yet is held back all the same, and goes out later. */
  async deliver(message: OutboxMessage): Promise<boolean> {
    const stalled = Promise.withResolvers<false>();
    const timer = setTimeout(() => stalled.resolve(false), RedisOutbox.#answerWaitMs);
    try {
      return await Promise.race([this.#publish(message), stalled.promise]);
    } finally {
      clearTimeout(timer);
    }
  }

  //? Behind a non-empty buffer a message waits its turn: published now, it would overtake the ones still draining.
  #publish(message: OutboxMessage): false | Promise<boolean> {
    const buffered = { ...message, seq: this.#sent++ };
    if (!this.#ready || this.#draining || this.#buffer.length) {
      this.#hold(buffered);
      void this.#flush();
      return false;
    }
    return this.#host.publisher.publish(buffered.channel, buffered.message).then(
      () => true,
      (err: Error) => {
        if (this.#refused(buffered, err)) return false;
        this.#host.logger.warn(`Publish failed, buffering: ${err.message}`);
        this.#requeue([buffered]);
        void this.#flush();
        return false;
      },
    );
  }

  async close() {
    const { publisher, logger } = this.#host;
    this.#cancelRetry();
    //? One deadline for both waits below: a link that stalls without closing answers neither.
    const stalled = Promise.withResolvers<"stalled">();
    const timer = setTimeout(() => stalled.resolve("stalled"), 1_000);
    //? A batch the publisher was cut off under waits in ioredis for Redis to return, which a shutdown must not.
    if (this.#ready) await Promise.race([this.#flush(), this.#closed(), stalled.promise]);
    this.#cancelRetry();
    const connected = this.#ready;
    this.#ready = false;
    //? `disconnect` returns with the socket still writing, and the process exits next, so the rest of a backlog never
    //? leaves. Redis answers QUIT only after every command ahead of it.
    const ended = connected
      ? await Promise.race([publisher.quit().catch(() => undefined), this.#closed(), stalled.promise])
      : undefined;
    clearTimeout(timer);
    if (ended === "stalled")
      logger.warn("Redis did not answer within 1 s of shutdown; cross-server events still being sent may be lost");
    //? On a link that already ended, ioredis would arm a 2 s destroy timer that no close ever clears.
    if (publisher.status !== "end") publisher.disconnect();
  }

  #hold(buffered: BufferedMessage): void {
    if (buffered.coalesce) {
      const stale = this.#buffer.findIndex(
        (item) => item.coalesce && item.roomId === buffered.roomId && item.channel === buffered.channel,
      );
      if (stale >= 0) this.#buffer.splice(stale, 1);
    }
    if (this.#buffer.length >= RedisOutbox.#maxBufferSize) {
      this.#buffer.shift();
      this.#host.logger.warn("Buffer full, dropping oldest message");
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
    const over = Math.max(0, kept.length - RedisOutbox.#maxBufferSize);
    this.#buffer.splice(0, this.#buffer.length, ...kept.slice(over));
    if (over) this.#host.logger.warn(`Buffer full, dropping the oldest ${over} messages`);
  }

  #flush(): Promise<void> {
    if (!this.#draining && !this.#retryTimer && this.#ready && this.#buffer.length) {
      this.#draining = true;
      this.#drained = this.#drain();
    }
    return this.#drained;
  }

  //? Not awaited one by one: ioredis writes commands to its one connection in the order they were issued.
  async #drain(): Promise<void> {
    const { publisher, logger } = this.#host;
    try {
      while (this.#ready && this.#buffer.length) {
        logger.verbose(`Flushing ${this.#buffer.length} buffered messages`);
        const batch = this.#buffer.splice(0);
        const results = await Promise.allSettled(
          batch.map((buffered) => publisher.publish(buffered.channel, buffered.message)),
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
        logger.warn(`Flush failed, ${this.#buffer.length} messages remain buffered`);
        if (this.#ready) this.#retryLater();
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
    if (!this.#refusals.allows(family)) return true;
    this.#host.logger.error(
      `Redis refused a PUBLISH to ${channel}; events on ${family} are being dropped: ${err.message}`,
    );
    return true;
  }

  //? An error reply leaves the publisher connected, and a flush on the next send would fail the same way.
  #retryLater() {
    this.#retries += 1;
    this.#retryTimer = setTimeout(
      () => {
        this.#retryTimer = null;
        void this.#flush();
      },
      Math.min(this.#retries * 200, 5000),
    );
  }

  #cancelRetry() {
    if (this.#retryTimer) clearTimeout(this.#retryTimer);
    this.#retryTimer = null;
  }

  #closed() {
    return new Promise<void>((resolve) => this.#host.publisher.once("close", () => resolve()));
  }
}
