import type { Logger } from "akanjs/common";
import type { Redis } from "ioredis";
import { errorMessageOf } from "../../common/errorMessageOf";
import { DatabaseUnavailableError } from "../databaseUnavailableError";

interface Wait {
  since: number;
  refuse: () => void;
}

/**
 * Bounds what a call waits for Redis. ioredis keeps one for as long as Redis is away, and its caller with it: here a
 * call waits `patienceMs`, and once one has, those behind it and after it are refused at once until Redis answers.
 */
export class RedisLink {
  static patienceMs = 3_000;
  //? Counted in steps, not by the clock: a process that was stopped itself has missed answers that are there to read.
  static readonly #steps = 12;
  readonly #client: Redis;
  readonly #logger: Logger;
  readonly #waits = new Set<Wait>();
  #timer: ReturnType<typeof setInterval> | null = null;
  #step = 0;
  #back = Promise.withResolvers<void>();
  #awaySince: number | null = null;

  constructor(client: Redis, logger: Logger) {
    this.#client = client;
    this.#logger = logger;
    client.on("ready", () => {
      this.#answered();
      this.#back.resolve();
      this.#back = Promise.withResolvers<void>();
    });
  }

  /** The connection a start waits for. ioredis refuses it with "Connection is closed." and tells the reason apart. */
  static async open(client: Redis) {
    let reason: Error | undefined;
    const hear = (error: Error) => void (reason ??= error);
    client.on("error", hear);
    try {
      await client.connect();
    } catch (error) {
      client.disconnect();
      const { path, host, port } = client.options;
      const cause = reason ?? error;
      const text = `Redis cannot be reached at ${path ?? `${host}:${port}`}. Check REDIS_URI, and that Redis runs there and lets this server in: ${errorMessageOf(cause)}`;
      throw new DatabaseUnavailableError("databaseUnreachable", text, { cause });
    } finally {
      client.off("error", hear);
    }
  }

  /** What was asked may be asked again, whatever became of it. */
  async read<T>(command: () => Promise<T>): Promise<T> {
    return await this.#ask(command, RedisLink.#unreachable);
  }

  async write<T>(command: () => Promise<T>): Promise<T> {
    return await this.#ask(command, RedisLink.#unanswered);
  }

  async #ask<T>(command: () => Promise<T>, refusal: (cause?: unknown) => Error): Promise<T> {
    if (this.#awaySince !== null || this.#client.status === "end") throw RedisLink.#unreachable();
    //? Held here and not in ioredis's offline queue, which would still send a call its caller was told is not written.
    if (this.#client.status !== "ready") await this.#within(this.#back.promise, RedisLink.#unreachable);
    return await this.#within(command(), refusal, () => this.#answered());
  }

  #within<T>(answer: Promise<T>, refusal: (cause?: unknown) => Error, heard?: () => void): Promise<T> {
    return new Promise<T>((resolve, reject) => {
      const wait: Wait = { since: this.#step, refuse: () => reject(refusal()) };
      this.#waits.add(wait);
      this.#timer ??= setInterval(() => this.#count(), RedisLink.patienceMs / RedisLink.#steps);
      answer.then(
        (value) => {
          this.#waits.delete(wait);
          heard?.();
          resolve(value);
        },
        (error: unknown) => {
          this.#waits.delete(wait);
          if (RedisLink.#lostLink(error)) return reject(refusal(error));
          heard?.();
          reject(error);
        },
      );
    });
  }

  #count() {
    this.#step += 1;
    const [oldest] = this.#waits;
    if (oldest && this.#step - oldest.since < RedisLink.#steps) return;
    if (this.#timer) clearInterval(this.#timer);
    this.#timer = null;
    if (!oldest) return;
    this.#awaySince ??= performance.now() - RedisLink.patienceMs;
    this.#logger.warn("Redis does not answer; what needs it is refused at once until it does");
    for (const { refuse } of this.#waits) refuse();
    this.#waits.clear();
    if (this.#client.status === "ready") void this.#replaceLost();
  }

  //? Redis answers one command after the other, so one that answers a new connection answers nothing on this one.
  async #replaceLost() {
    const probe = this.#client.duplicate({ lazyConnect: true, retryStrategy: () => null });
    probe.on("error", () => undefined);
    const late = Bun.sleep(RedisLink.patienceMs).then(() => false);
    const answers = await Promise.race([
      probe.connect().then(
        async () => (await probe.ping()) === "PONG",
        () => false,
      ),
      late,
    ]).catch(() => false);
    probe.disconnect();
    if (answers && this.#awaySince !== null && this.#client.status === "ready") this.#client.disconnect(true);
  }

  #answered() {
    if (this.#awaySince === null) return;
    this.#logger.warn(`Redis answers again after ${((performance.now() - this.#awaySince) / 1000).toFixed(1)} s`);
    this.#awaySince = null;
  }

  static #unreachable(cause?: unknown) {
    return new DatabaseUnavailableError("databaseUnreachable", "Redis does not answer; nothing was written", { cause });
  }

  static #unanswered(cause?: unknown) {
    return new DatabaseUnavailableError(
      "databaseUnanswered",
      "Redis did not answer a write that was sent, which may be done",
      { cause },
    );
  }

  static #lostLink(error: unknown) {
    if (!(error instanceof Error)) return false;
    return (
      error.name === "MaxRetriesPerRequestError" ||
      error.name === "AbortError" ||
      error.message === "Connection is closed." ||
      /^(ECONN|EPIPE|ETIMEDOUT|ENOTFOUND|EHOSTUNREACH)/.test(String((error as NodeJS.ErrnoException).code ?? ""))
    );
  }
}
