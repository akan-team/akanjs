import type { Sql } from "postgres";
import { DatabaseUnavailableError } from "../../../databaseUnavailableError";
import { PostgresFailure } from "./postgresFailure";
import { PostgresGate } from "./postgresGate";

export interface PostgresPoolProps {
  size: number;
  /** A driver of one connection, which tells `onclose` when that connection ends. */
  open: (onclose: () => void) => Sql;
  onClose?: () => void;
}

/** Calls `taken` once a connection has taken what it sent. */
export type PostgresWork<T> = (sql: Sql, taken: () => void) => Promise<T>;

interface Slot {
  readonly sql: Sql;
  running: number;
  /** Held by a transaction or a session, whose statements are the only ones it takes. */
  alone: boolean;
}

interface Waiting {
  alone: boolean;
  resolve: (slot: Slot) => void;
  reject: (error: unknown) => void;
}

/**
 * The connections statements are sent over: each a driver of its own, thrown away once its connection was cut.
 * postgres.js keeps a cut connection and the bytes it had not written yet. The next attempt on it then sends nothing
 * and stalls until `connect_timeout`, and in a pool of the driver's own every statement ends up waiting for those.
 */
export class PostgresPool {
  //? The driver's `max_pipeline`: past it a connection takes no more statements until one is answered.
  static readonly #pipelined = 100;
  static readonly #endWithinSeconds = 5;
  static readonly #growAgainAfterMs = 1000;
  readonly #props: PostgresPoolProps;
  readonly #gate = new PostgresGate();
  readonly #slots: Slot[] = [];
  readonly #waiting: Waiting[] = [];
  #growAt = 0;
  #ended = false;

  constructor(props: PostgresPoolProps) {
    this.#props = props;
  }

  /** Runs `work` on a connection, `alone` on it if it is more than one statement. */
  async run<T>(work: PostgresWork<T>, { alone = false } = {}): Promise<T> {
    for (;;) {
      const entering = this.#gate.enter();
      if (entering) await entering;
      const slot = this.#take(alone) ?? (await this.#queue(alone));
      let reached = false;
      const taken = () => {
        reached = true;
        this.#gate.reached();
      };
      try {
        const result = await work(slot.sql, taken);
        if (!reached) taken();
        return result;
      } catch (error) {
        if (!reached) this.#missed(error);
        if (PostgresFailure.isCut(error) || PostgresFailure.isAway(error)) this.#lost(slot);
        if (reached || !this.#servedElsewhere(slot, error)) throw error;
      } finally {
        slot.running--;
        if (alone) slot.alone = false;
        this.#serve();
      }
    }
  }

  async end() {
    this.#ended = true;
    this.#missed(PostgresPool.#endedError());
    for (const { reject } of this.#waiting.splice(0)) reject(PostgresPool.#endedError());
    await Promise.all(this.#slots.map(async ({ sql }) => await sql.end({ timeout: PostgresPool.#endWithinSeconds })));
  }

  #take(alone: boolean): Slot | null {
    if (this.#ended) throw PostgresPool.#endedError();
    return this.#waiting.length ? null : this.#occupy(alone);
  }

  #occupy(alone: boolean): Slot | null {
    const slot = this.#free();
    if (!slot) return null;
    slot.running++;
    slot.alone = alone;
    this.#slots.push(...this.#slots.splice(this.#slots.indexOf(slot), 1));
    return slot;
  }

  //? In turn rather than to the least busy, which has a slow statement on every connection and all others behind one.
  #free(): Slot | null {
    const idle = this.#slots.find(({ running }) => !running);
    if (idle) return idle;
    const grows = this.#slots.length < this.#props.size && performance.now() >= this.#growAt;
    if (grows || !this.#slots.length) return this.#add();
    return this.#slots.find(({ alone, running }) => !alone && running < PostgresPool.#pipelined) ?? null;
  }

  #add() {
    const sql = this.#props.open(() => {
      if (this.#slots.includes(slot)) this.#closed();
    });
    const slot: Slot = { sql, running: 0, alone: false };
    this.#slots.push(slot);
    return slot;
  }

  async #queue(alone: boolean) {
    return await new Promise<Slot>((resolve, reject) => {
      this.#waiting.push({ alone, resolve, reject });
    });
  }

  #serve() {
    for (let next = this.#waiting[0]; next; next = this.#waiting[0]) {
      const slot = this.#occupy(next.alone);
      if (!slot) return;
      this.#waiting.shift();
      next.resolve(slot);
    }
  }

  #missed(error: unknown) {
    this.#gate.missed(error);
    if (!PostgresFailure.isAway(error)) return;
    for (const { reject } of this.#waiting.splice(0)) reject(PostgresFailure.of(error));
  }

  #closed() {
    this.#gate.doubt();
    this.#props.onClose?.();
  }

  #lost(slot: Slot) {
    if (this.#discard(slot)) this.#closed();
  }

  /** Whether what `slot` refused before it was sent may go to another connection. */
  #servedElsewhere(slot: Slot, error: unknown) {
    if (PostgresFailure.isDiscarded(error)) return true;
    if (!PostgresFailure.isFull(error)) return false;
    this.#growAt = performance.now() + PostgresPool.#growAgainAfterMs;
    this.#discard(slot);
    return !!this.#slots.length;
  }

  #discard(slot: Slot) {
    const idx = this.#slots.indexOf(slot);
    if (idx < 0) return false;
    this.#slots.splice(idx, 1);
    void slot.sql.end({ timeout: 0 }).catch(() => undefined);
    return true;
  }

  static #endedError() {
    return new DatabaseUnavailableError("databaseUnreachable", "The database's connections are closed");
  }
}
