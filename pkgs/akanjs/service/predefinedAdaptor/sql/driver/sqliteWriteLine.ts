import type { Database } from "bun:sqlite";
import { AsyncLocalStorage } from "node:async_hooks";
import type { Logger } from "akanjs/common";
import { DatabaseUnavailableError } from "../../../databaseUnavailableError";
import { SqliteCheckpoints } from "../SqliteCheckpoints";

export interface SqliteWriteLineOptions {
  /** How long a statement waits for a lock another process holds. */
  patienceMs: number;
  /** Told every ten seconds of a wait that long, which only preparing the tables may take. */
  onLongWait?: (waitedMs: number) => void;
}

export interface SqliteWait {
  askedAt: number;
  owner?: object;
  /** Waits this long even while the tables are prepared. */
  patienceMs?: number;
  /** Whether it may leave the line and ask again: it holds nothing yet, and nothing of it has run. */
  mayGiveWay?: boolean;
}

/**
 * Who writes to a SQLite file next: this process one at a time and in the order asked, and all of it behind a lock
 * another process holds. SQLite's own `busy_timeout` stays 0, as it sleeps on the thread every request runs on.
 */
export class SqliteWriteLine {
  static readonly #lookEveryMs = 1;
  //? Between two transactions the lock is free for microseconds, which a process that looks every millisecond misses.
  static readonly #gapMs = 2;
  static readonly #gapAfterMs = 100;
  //? A waiter looks every millisecond, so a longer gap means nobody waited and the lock is another one.
  static readonly #sameLockMs = 250;
  static readonly #longWaitMs = 10_000;
  //? An index built over a large table holds the lock for minutes, and the replicas starting beside it need it too.
  static readonly #preparingPatienceMs = 5 * 60_000;
  static readonly #giveWayMs = 50;
  static readonly #gaveWay = Symbol("gaveWay");
  readonly #patient = new AsyncLocalStorage<AbortSignal>();
  readonly #patienceMs: number;
  readonly #onLongWait: (waitedMs: number) => void;
  #checkpoints: SqliteCheckpoints | null = null;
  #tail: Promise<void> = Promise.resolve();
  #length = 0;
  #holder: object | null = null;
  #heldMs = 0;
  #freeSince = 0;
  #lockedSince: number | null = null;
  #lockedAt = 0;
  #preparing = 0;
  #toldAt = Number.NEGATIVE_INFINITY;

  constructor({ patienceMs, onLongWait = () => undefined }: SqliteWriteLineOptions) {
    this.#patienceMs = patienceMs;
    this.#onLongWait = onLongWait;
  }

  /** Has the log of the file copied by a thread from the first time it fills; `db` is what writes to it. */
  followLog(db: Database, logger: Pick<Logger, "warn">) {
    this.#checkpoints = SqliteCheckpoints.of(db, logger);
  }

  /** To be called after each statement that may have written. */
  wrote() {
    this.#checkpoints?.wrote();
  }

  /** Ends the thread, before the last connection is closed. */
  async close() {
    await this.#checkpoints?.close();
  }

  /** SQLite refused the statement whole, so it may run again. An open transaction it was sent in stays open. */
  static isLocked(error: unknown): boolean {
    return String((error as { code?: unknown } | null)?.code ?? "").startsWith("SQLITE_BUSY");
  }

  /** What `owner` waits for before it may write; `null` when it may now. */
  turn(owner?: object): Promise<void> | null {
    return this.#holder && this.#holder !== owner ? this.#tail : null;
  }

  /** Runs `run` once everyone who asked before is done, with every other write in this process behind it. */
  async hold<T>(owner: object, run: () => Promise<T>): Promise<T> {
    const previous = this.#tail;
    const done = Promise.withResolvers<void>();
    this.#tail = done.promise;
    if (this.#length++) await previous;
    this.#holder = owner;
    const isBackToBack = performance.now() - this.#freeSince < SqliteWriteLine.#gapMs;
    if (!isBackToBack) this.#heldMs = 0;
    else if (this.#heldMs > SqliteWriteLine.#gapAfterMs) {
      await Bun.sleep(SqliteWriteLine.#gapMs);
      this.#heldMs = 0;
    }
    const heldSince = performance.now();
    try {
      return await run();
    } finally {
      this.#freeSince = performance.now();
      this.#heldMs += this.#freeSince - heldSince;
      this.#holder = null;
      this.#length--;
      done.resolve();
    }
  }

  /** Runs `write`: `null` when that was now, or a promise that settles once another process's lock let it. */
  run(write: () => unknown, wait: SqliteWait): Promise<unknown> | null {
    try {
      write();
      return null;
    } catch (error) {
      if (!SqliteWriteLine.isLocked(error)) throw error;
      return this.outwait(write, wait);
    }
  }

  /** Writes as soon as no other process's lock is in the way: next in line, or in the transaction that holds it. */
  async outwait<T>(attempt: () => T, { owner, ...waiting }: SqliteWait): Promise<T> {
    if (owner && owner === this.#holder) return await this.#retry(attempt, waiting);
    return await this.givingWay(
      async () => await this.hold({}, async () => await this.#retry(attempt, { ...waiting, mayGiveWay: true })),
    );
  }

  /** Runs `write` again each time a wait in it gave way to the writes behind it. */
  async givingWay<T>(write: () => Promise<T>): Promise<T> {
    for (;;) {
      try {
        return await write();
      } catch (error) {
        if (error !== SqliteWriteLine.#gaveWay) throw error;
      }
      // Those behind it get in line only once they were told that it is free.
      await Bun.sleep(SqliteWriteLine.#lookEveryMs);
    }
  }

  /**
   * Has what `run` writes wait for minutes for another process, until `signal` is aborted: work that goes on behind
   * the requests. Theirs wait no longer than ever, and are let past while it waits.
   */
  async patiently<T>(signal: AbortSignal, run: () => Promise<T>): Promise<T> {
    return await this.#patient.run(signal, run);
  }

  /** A read waits for a lock only under a rollback journal, while another process commits, and beside other reads. */
  async outwaitRead<T>(attempt: () => T, askedAt = performance.now()): Promise<T> {
    return await this.#repeat(attempt, () => performance.now() - askedAt);
  }

  /** Waits as long as another process may take to prepare the same tables, for all that `run` writes. */
  async preparing<T>(run: () => Promise<T>): Promise<T> {
    this.#preparing++;
    try {
      return await run();
    } finally {
      this.#preparing--;
    }
  }

  /** What to report of a wait: none while the tables are prepared, which wait for one another in this line. */
  reportedMs(waitedMs: number): number {
    return this.#preparing ? 0 : waitedMs;
  }

  async #retry<T>(attempt: () => T, { askedAt, patienceMs, mayGiveWay }: SqliteWait): Promise<T> {
    const isPatient = mayGiveWay && patienceMs === undefined && !!this.#patient.getStore();
    const giveWayAt = isPatient ? performance.now() + SqliteWriteLine.#giveWayMs : Number.POSITIVE_INFINITY;
    const waitedMsOf = () => {
      const now = performance.now();
      if (this.#lockedSince === null || now - this.#lockedAt > SqliteWriteLine.#sameLockMs) this.#lockedSince = now;
      this.#lockedAt = now;
      return now - Math.max(askedAt, this.#lockedSince);
    };
    const result = await this.#repeat(attempt, waitedMsOf, patienceMs, giveWayAt);
    this.#lockedSince = null;
    return result;
  }

  async #repeat<T>(
    attempt: () => T,
    waitedMsOf: () => number,
    patienceMs?: number,
    giveWayAt = Number.POSITIVE_INFINITY,
  ): Promise<T> {
    for (;;) {
      try {
        return attempt();
      } catch (error) {
        if (!SqliteWriteLine.isLocked(error)) throw error;
        const waitedMs = waitedMsOf();
        if (waitedMs >= (patienceMs ?? this.#patience)) throw SqliteWriteLine.#gaveUp(waitedMs, error);
        if (Math.min(waitedMs, performance.now() - this.#toldAt) >= SqliteWriteLine.#longWaitMs) {
          this.#toldAt = performance.now();
          this.#onLongWait(waitedMs);
        }
        if (performance.now() >= giveWayAt) throw SqliteWriteLine.#gaveWay;
      }
      await Bun.sleep(SqliteWriteLine.#lookEveryMs);
    }
  }

  get #patience() {
    const signal = this.#patient.getStore();
    if (signal) return signal.aborted ? 0 : SqliteWriteLine.#preparingPatienceMs;
    return this.#preparing ? Math.max(SqliteWriteLine.#preparingPatienceMs, this.#patienceMs) : this.#patienceMs;
  }

  static #gaveUp(waitedMs: number, cause: unknown) {
    return new DatabaseUnavailableError(
      "databaseLocked",
      `The database is locked: another process has held it for ${(waitedMs / 1000).toFixed(1)} s, so the statement was not run`,
      { cause },
    );
  }
}
