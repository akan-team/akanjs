import type { Options, PostgresType, Sql } from "postgres";
import { errorMessageOf } from "../../../../common/errorMessageOf";
import { CallEnd } from "../../../callEnd";
import { DatabaseUnavailableError } from "../../../databaseUnavailableError";
import { PostgresFailure } from "./postgresFailure";
import { PostgresGate } from "./postgresGate";
import { PostgresLine } from "./postgresLine";
import { type PostgresIdling, PostgresStrays } from "./postgresStrays";
import { PostgresWatch } from "./postgresWatch";

export interface PostgresPoolProps {
  size: number;
  /** A driver of one connection. */
  open: (options?: Pick<Options<Record<string, PostgresType>>, "onclose" | "onparameter" | "fetch_types">) => Sql;
  /** See `PostgresWatch`. */
  hangTimeoutMs?: number;
  /** Behind a pooler such as PgBouncer, which shares its connections to Postgres among those made to it. */
  pooled?: boolean;
  /** How long a pooler may have no connection to Postgres for anything asked of it. 0 waits without end. */
  poolerTimeoutMs?: number;
  /** Told what went wrong with the connections, and when it is over. */
  onTrouble?: (text: string) => void;
  onClose?: () => void;
}

/** Calls `taken` once a connection has taken what it sent, and tells `line` what else it asks of the connection. */
export type PostgresWork<T> = (sql: Sql, taken: () => void, line: PostgresLine) => Promise<T>;

export interface PostgresAsks {
  /** The work is more than one statement, so no other is sent on its connection meanwhile. */
  alone?: boolean;
  /** It may write, as work `alone` is taken to. */
  writes?: boolean;
}

interface Slot {
  readonly sql: Sql;
  readonly line: PostgresLine;
  /** Asks a connection that has rested whether it is still there, before anything is sent on it. */
  check: Promise<boolean> | null;
  /** What fails each work on it that has not ended. */
  readonly running: Set<(error: unknown) => void>;
  /** Held by a transaction or a session, whose statements are the only ones it takes. */
  alone: boolean;
}

interface Waiting {
  alone: boolean;
  writes: boolean;
  /** Fails the work once it runs. */
  fail: (error: unknown) => void;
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
  static readonly #savesAgainEveryMs = 1000;
  static checkMs = 3_000;
  readonly #props: PostgresPoolProps;
  readonly #gate = new PostgresGate((away, lastedMs) => this.#turned(away, lastedMs));
  readonly #slots: Slot[] = [];
  readonly #waiting: Waiting[] = [];
  readonly #watch: PostgresWatch;
  readonly #starved: PostgresWatch;
  readonly #strays: PostgresStrays;
  /** How much of this process keeps a connection of the pooler for long, over this pool or one beside it. */
  readonly #keeping: { count: number };
  #growAt = 0;
  #ended = false;
  //? A pooler with nothing to give still takes a statement, so one that is taken does not say that it is over.
  #starving = false;
  /** Why nothing is written at the moment. */
  #stall: Error | null = null;
  #stalledAt = 0;

  constructor(props: PostgresPoolProps, keeping = { count: 0 }) {
    this.#props = props;
    this.#keeping = keeping;
    const waiting = () => this.#slots.some(({ running }) => running.size);
    this.#strays = new PostgresStrays({
      lines: () => this.#slots.map(({ line }) => line),
      idling: async (pids) => await this.#idling(pids),
      onLost: (line) => {
        this.#props.onTrouble?.("A connection to Postgres was dropped without a word; it is replaced");
        this.#strayed(line, PostgresFailure.lost());
      },
      onStall: (lines) => this.#stalled(lines),
    });
    this.#watch = new PostgresWatch({
      timeoutMs: props.hangTimeoutMs ?? 0,
      login: async () => await this.#login(),
      waiting,
      onHang: () => this.#hung(PostgresFailure.silence(props.hangTimeoutMs ?? 0)),
      //? A pooler names no server process of its connections, and there is nobody else to ask about them.
      onStep: props.pooled ? undefined : () => this.#strays.step(),
    });
    this.#starved = new PostgresWatch({
      timeoutMs: (props.pooled && props.poolerTimeoutMs) || 0,
      login: async () => (await this.#asked("SELECT 1", props.poolerTimeoutMs ?? 0)) !== null,
      waiting: () => !this.#keeping.count && waiting(),
      onHang: () => {
        this.#starving = true;
        this.#hung(PostgresFailure.starvation(props.poolerTimeoutMs ?? 0));
      },
    });
  }

  /** Runs `work` on a connection. */
  async run<T>(work: PostgresWork<T>, asks: PostgresAsks = {}): Promise<T> {
    const { alone = false, writes = alone } = asks;
    for (;;) {
      if (writes && this.#stall) throw PostgresFailure.unwritable(this.#stall);
      const entering = this.#gate.enter(CallEnd.signal);
      if (entering) await entering;
      const { promise: failed, reject: fail } = Promise.withResolvers<never>();
      const slot = this.#take(alone, fail) ?? (await this.#queue({ alone, writes, fail }));
      if ((slot.line.rested || slot.check) && !(await this.#stillThere(slot))) {
        this.#release(slot, fail);
        this.#gate.release();
        continue;
      }
      this.#watch.start();
      this.#starved.start();
      slot.line.sent();
      let reached = false;
      const taken = () => {
        reached = true;
        this.#gate.reached();
      };
      try {
        if (this.#starving) await Promise.race([this.#served(slot), failed]);
        const result = await Promise.race([work(slot.sql, taken, slot.line), failed]);
        if (!reached) taken();
        return result;
      } catch (error) {
        if (!reached) this.#missed(error);
        if (PostgresFailure.isCut(error) || PostgresFailure.isAway(error)) this.#lost(slot);
        if (reached || !this.#servedElsewhere(slot, error)) throw error;
      } finally {
        slot.line.heard();
        this.#watch.heard();
        this.#starved.heard();
        this.#release(slot, fail);
      }
    }
  }

  get pooled() {
    return !!this.#props.pooled;
  }

  get isDoubted() {
    return this.#gate.isDoubted || !!this.#stall;
  }

  async answers() {
    const asked = this.run(async (sql) => await sql.unsafe("SELECT 1"), { writes: true });
    return await asked.then(
      () => true,
      () => false,
    );
  }

  async #served(slot: Slot) {
    await slot.sql.unsafe("SELECT 1");
    this.#starving = false;
    this.#gate.reached();
  }

  /** A pool of one connection beside this one, for what is held while this one works. */
  lone() {
    return new PostgresPool({ ...this.#props, size: 1, onClose: undefined }, this.#keeping);
  }

  /** Runs work that may take long. What waits for the pooler meanwhile may be waiting for this process itself. */
  async patiently<T>(work: () => Promise<T>): Promise<T> {
    this.#keeping.count++;
    try {
      return await work();
    } finally {
      if (!--this.#keeping.count) this.#starved.start();
    }
  }

  /** `atOnce`: without what is still under way. */
  async end({ atOnce = false } = {}) {
    this.#ended = true;
    this.#watch.stop();
    this.#starved.stop();
    this.#missed(PostgresPool.#endedError());
    for (const { reject } of this.#waiting.splice(0)) reject(PostgresPool.#endedError());
    const timeout = atOnce ? 0 : PostgresPool.#endWithinSeconds;
    await Promise.all(this.#slots.map(async ({ sql }) => await sql.end({ timeout })));
  }

  #release(slot: Slot, fail: Waiting["fail"]) {
    slot.running.delete(fail);
    if (!slot.running.size) slot.alone = false;
    this.#serve();
  }

  #take(alone: boolean, fail: Waiting["fail"]): Slot | null {
    if (this.#ended) throw PostgresPool.#endedError();
    return this.#waiting.length ? null : this.#occupy(alone, fail);
  }

  #occupy(alone: boolean, fail: Waiting["fail"]): Slot | null {
    const slot = this.#free();
    if (!slot) return null;
    slot.running.add(fail);
    slot.alone = alone;
    this.#slots.push(...this.#slots.splice(this.#slots.indexOf(slot), 1));
    return slot;
  }

  //? In turn rather than to the least busy, which has a slow statement on every connection and all others behind one.
  #free(): Slot | null {
    const idle = this.#slots.find(({ running }) => !running.size);
    if (idle) return idle;
    const grows = this.#slots.length < this.#props.size && performance.now() >= this.#growAt;
    if (grows || !this.#slots.length) return this.#add();
    return this.#slots.find(({ alone, running }) => !alone && running.size < PostgresPool.#pipelined) ?? null;
  }

  #add() {
    const onclose = () => {
      if (this.#slots.includes(slot)) this.#closed();
    };
    const slot: Slot = {
      sql: this.#props.open({ onclose }),
      line: new PostgresLine(),
      check: null,
      running: new Set(),
      alone: false,
    };
    this.#slots.push(slot);
    return slot;
  }

  async #queue(work: Pick<Waiting, "alone" | "writes" | "fail">) {
    return await new Promise<Slot>((resolve, reject) => {
      this.#waiting.push({ ...work, resolve, reject });
    });
  }

  #serve() {
    for (let next = this.#waiting[0]; next; next = this.#waiting[0]) {
      const slot = this.#occupy(next.alone, next.fail);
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

  //? Its parameters are the first thing Postgres sends once a login is through. An answer to a statement would be too
  //? much to ask: behind PgBouncer one waits for a connection the slow statements hold.
  async #login() {
    const { promise: answered, resolve } = Promise.withResolvers<boolean>();
    const sql = this.#props.open({ fetch_types: false, onparameter: () => resolve(true) });
    sql.unsafe("SELECT 1").then(
      () => resolve(true),
      (error: unknown) => resolve(PostgresFailure.isAnswer(error)),
    );
    const answer = await answered;
    void sql.end({ timeout: 0 }).catch(() => undefined);
    return answer;
  }

  /** The rows of one statement on a connection of its own, or `null` when it is refused or unanswered for `withinMs`. */
  async #asked(statement: string, withinMs: number, pids: number[] = []) {
    const sql = this.#props.open({ fetch_types: false });
    const asked = sql.unsafe(statement, pids.length ? [`{${pids.join(",")}}`] : []).then(
      (rows) => [...rows],
      () => null,
    );
    let timer: ReturnType<typeof setTimeout> | undefined;
    const late = new Promise<null>((resolve) => {
      timer = setTimeout(() => resolve(null), withinMs);
    });
    const rows = await Promise.race([asked, late]);
    clearTimeout(timer);
    void sql.end({ timeout: 0 }).catch(() => undefined);
    return rows;
  }

  async #idling(pids: number[]) {
    const rows = await this.#asked(PostgresPool.#idlingSql, this.#props.hangTimeoutMs ?? 0, pids);
    return (
      rows &&
      new Map(rows.map(({ pid, why, mark }) => [Number(pid), { why, mark: String(mark) } as PostgresIdling] as const))
    );
  }

  #strayed(line: PostgresLine, error: Error) {
    const slot = this.#slots.find((one) => one.line === line);
    if (!slot) return;
    this.#lost(slot);
    for (const fail of slot.running) fail(error);
  }

  //? Their processes go on waiting though nobody hears them any more, so they tell when Postgres saves again.
  #stalled(lines: PostgresLine[]) {
    const pids = lines.map(({ pid }) => pid as number);
    const stall = PostgresFailure.stall((this.#props.hangTimeoutMs ?? 0) / 1000);
    if (!this.#stall) {
      this.#stalledAt = performance.now() - (this.#props.hangTimeoutMs ?? 0);
      this.#props.onTrouble?.(`${stall.message}. Writes are refused until it does; reads go on`);
    }
    this.#stall = stall;
    const waiting = this.#waiting.splice(0);
    this.#waiting.push(...waiting.filter(({ writes }) => !writes));
    for (const { writes, reject } of waiting) if (writes) reject(PostgresFailure.unwritable(stall));
    for (const line of lines) this.#strayed(line, stall);
    const look = async () => {
      if (this.#stall !== stall || this.#ended) return;
      const idling = await this.#idling(pids);
      if (!idling || pids.some((pid) => idling.get(pid)?.why === "stalled")) return void later();
      if (this.#stall !== stall) return;
      this.#stall = null;
      this.#props.onTrouble?.(
        `Postgres saves again after ${((performance.now() - this.#stalledAt) / 1000).toFixed(1)} s`,
      );
    };
    const later = () => setTimeout(() => void look(), PostgresPool.#savesAgainEveryMs).unref();
    later();
  }

  async #stillThere(slot: Slot) {
    slot.check ??= this.#check(slot).finally(() => {
      slot.check = null;
    });
    return await slot.check;
  }

  //? What dropped one connection for its rest dropped the others that rested as long, so none of them is asked in turn.
  async #check(slot: Slot) {
    const asked = slot.sql.unsafe("SELECT 1").then(
      () => true,
      (error: unknown) => !PostgresFailure.isCut(error),
    );
    const there = await Promise.race([asked, Bun.sleep(PostgresPool.checkMs).then(() => false)]);
    if (there) {
      slot.line.heard();
      return true;
    }
    for (const other of [...this.#slots])
      if (other === slot || (other.line.rested && !other.running.size)) this.#discard(other);
    this.#closed();
    return false;
  }

  #hung(error: Error) {
    const slots = [...this.#slots];
    for (const slot of slots) this.#discard(slot);
    this.#closed();
    this.#missed(error);
    for (const { running } of slots) for (const fail of running) fail(error);
  }

  #turned(away: unknown, lastedMs: number) {
    const text = away
      ? `Postgres cannot be reached: ${errorMessageOf(away)}. What needs it is refused until it can, and jobs wait`
      : `Postgres is reached again after ${(lastedMs / 1000).toFixed(1)} s`;
    this.#props.onTrouble?.(text);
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

  //? A wait for the log says that nothing is saved only while the log stands still: a large write waits there as well.
  //? 17 renamed the waits, hence `lower`.
  static readonly #idlingSql = `SELECT "pid", "why", CASE "why" WHEN 'lost' THEN "at" ELSE "at" || "saved" END AS "mark"
    FROM (SELECT p."pid", coalesce(a."state" || a."state_change", 'gone') AS "at",
        CASE WHEN a."wait_event" = 'SyncRep' OR pg_is_in_recovery() THEN '' ELSE pg_current_wal_flush_lsn()::text END AS "saved",
        CASE WHEN a."pid" IS NULL OR a."state" LIKE 'idle%' THEN 'lost'
          WHEN lower(a."wait_event") IN ('walsync', 'walwrite', 'walinitsync', 'walinitwrite', 'walinsert', 'walbufmapping', 'syncrep') THEN 'stalled'
        END AS "why"
      FROM unnest($1::int[]) AS p("pid") LEFT JOIN pg_stat_activity a ON a."pid" = p."pid") AS "seen"
    WHERE "why" IS NOT NULL`;

  static #endedError() {
    return new DatabaseUnavailableError("databaseUnreachable", "The database's connections are closed");
  }
}
