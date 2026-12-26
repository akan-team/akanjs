import type { Logger } from "akanjs/common";
import type { Redis } from "ioredis";
import type { RedisEnvelope } from "./redisEnvelope";

type Unpacked = NonNullable<ReturnType<typeof RedisEnvelope.unpack>>;

/** What the broadcasts read off their adaptor, whose client and logger are injected after it is constructed. */
export interface RedisBroadcastsHost {
  readonly subscriber: Redis;
  readonly logger: Logger;
}

interface BroadcastListener {
  hear: (message: Unpacked) => void;
  /** Redis hands over every message from here on, and may have kept back earlier ones. */
  onListening?: () => void;
}

//? Kept out of the rooms' channels, whose count decides the room resync and the outage warning: neither means anything here.
/** Channels a server listens on for as long as it runs, whichever rooms it holds. */
export class RedisBroadcasts {
  readonly #host: RedisBroadcastsHost;
  readonly #listeners = new Map<string, BroadcastListener>();
  #ready = false;

  constructor(host: RedisBroadcastsHost) {
    this.#host = host;
  }

  on(channel: string, listener: BroadcastListener) {
    this.#listeners.set(channel, listener);
    if (this.#ready) this.#subscribe(channel, listener);
  }

  /** Whether the message was one of these channels'. */
  hear(channel: string, message: Unpacked): boolean {
    const listener = this.#listeners.get(channel);
    listener?.hear(message);
    return !!listener;
  }

  connected() {
    this.#ready = true;
    for (const [channel, listener] of this.#listeners) this.#subscribe(channel, listener);
  }

  disconnected() {
    this.#ready = false;
  }

  close() {
    this.#ready = false;
    this.#listeners.clear();
  }

  #subscribe(channel: string, listener: BroadcastListener) {
    this.#host.subscriber.subscribe(channel).then(
      () => {
        if (this.#listeners.get(channel) === listener) listener.onListening?.();
      },
      (err: Error) => {
        this.#host.logger.warn(`Subscribe to ${channel} failed: ${err.message}`);
      },
    );
  }
}
