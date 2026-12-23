import type { Redis } from "ioredis";

/**
 * Replaces a connection whose other end is gone without a word, as when Redis's machine is lost. Nothing else would:
 * ioredis has no timeout of its own, and a subscriber sends nothing, so TCP never finds out that nobody listens.
 */
export class RedisPulse {
  static everyMs = 5_000;
  //? Counted in beats, not by the clock: a process that was stopped itself has missed answers that are there to read.
  static readonly #missable = 2;
  readonly #client: Redis;
  readonly #timer: ReturnType<typeof setInterval>;
  #asked = false;
  #missed = 0;

  private constructor(client: Redis) {
    this.#client = client;
    this.#timer = setInterval(() => this.#beat(), RedisPulse.everyMs);
    this.#timer.unref();
    client.on("close", () => this.#heard());
    client.once("end", () => clearInterval(this.#timer));
  }

  /** Until the client ends. */
  static keep(client: Redis) {
    return new RedisPulse(client);
  }

  #heard() {
    this.#asked = false;
    this.#missed = 0;
  }

  #beat() {
    const { status } = this.#client;
    if (status === "end") return clearInterval(this.#timer);
    //? "connect" is a handshake Redis has not answered; ioredis bounds the steps before it by itself.
    if (status !== "ready" && status !== "connect") return;
    if (status === "ready" && !this.#asked) {
      this.#asked = true;
      void this.#client.ping().then(
        () => this.#heard(),
        () => undefined,
      );
      return;
    }
    this.#missed += 1;
    if (this.#missed < RedisPulse.#missable) return;
    this.#heard();
    this.#client.disconnect(true);
  }
}
