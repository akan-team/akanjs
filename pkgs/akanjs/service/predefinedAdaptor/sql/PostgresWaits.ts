import type { PostgresSend } from "./PostgresTransaction";

interface Waiter {
  pid: number;
  /** What it waits for, by the ids of the processes that hold it. */
  by: number[];
  application: string | null;
  state: string | null;
  seconds: number;
  /** The process that holds the lock it works on an index under. */
  under: number | null;
  indexing: boolean;
}

/** Who waits for whom in Postgres, followed from the holder of a lock on. */
export class PostgresWaits {
  static readonly #mark = "akan:index under";
  static readonly #indexing = `"state" = 'active' AND "query" ~* '^\\s*(/\\*.*\\*/)?\\s*(create|drop|alter)\\M.*\\mindex\\M'`;
  readonly #seen: Map<number, Waiter>;
  readonly holder: number | null;
  /** Whether any process of the database works on an index. */
  readonly isIndexing: boolean;

  private constructor(holder: number | null, seen: Waiter[], isIndexing: boolean) {
    this.holder = holder;
    this.#seen = new Map(seen.map((waiter) => [waiter.pid, waiter]));
    this.isIndexing = isIndexing;
  }

  //? Behind a pooler one process holds the lock while another builds, and Postgres knows of nothing that joins them.
  static marked(statement: string, holder: number) {
    return `/* ${PostgresWaits.#mark} ${holder} */ ${statement}`;
  }

  static async ofHolder(send: PostgresSend, pid: number) {
    return await PostgresWaits.#read(send, `SELECT ${pid}`);
  }

  /** From whoever holds the advisory lock `key`, an SQL expression. */
  static async ofLock(send: PostgresSend, key: string) {
    return await PostgresWaits.#read(send, `SELECT "pid" FROM pg_locks WHERE ${PostgresWaits.#isLock(key)}`);
  }

  static #isLock(key: string) {
    return `"locktype" = 'advisory' AND "granted" AND "objsubid" = 1
      AND "database" = (SELECT "oid" FROM pg_database WHERE "datname" = current_database())
      AND ("classid"::bigint << 32 | "objid"::bigint) = ${key}::bigint`;
  }

  /** Takes the lock `key` if nobody has it, and says on which process of Postgres. */
  static async take(send: PostgresSend, key: string, { within }: { within: "session" | "transaction" }) {
    //? Postgres gives a session a lock it has already, and behind a pooler that may be the lock of another server.
    const [answer] = await send(
      `SELECT CASE WHEN EXISTS (SELECT 1 FROM pg_locks WHERE "pid" = pg_backend_pid() AND ${PostgresWaits.#isLock(key)})
         THEN false ELSE pg_try_advisory_${within === "transaction" ? "xact_" : ""}lock(${key}) END AS "held", pg_backend_pid() AS "pid"`,
    );
    return answer?.held ? Number(answer.pid) : null;
  }

  /** Gives a session's lock back if it is the process `pid` that gets this, and otherwise keeps that one for a moment. */
  static async giveBack(send: PostgresSend, key: string, pid: number) {
    const [given] = await send(
      `SELECT CASE WHEN pg_backend_pid() = ${pid} THEN pg_advisory_unlock(${key}) ELSE pg_sleep(0.05) IS NULL END AS "is"`,
    );
    return !!given?.is;
  }

  /** Ends the statement that works on an index under the lock of `holder`. */
  static async cancel(send: PostgresSend, holder: number) {
    await send(
      `SELECT pg_cancel_backend("pid") FROM pg_stat_activity WHERE "state" = 'active' AND "query" LIKE '${PostgresWaits.marked("%", holder)}'`,
    );
  }

  /** Ends a connection that does nothing, and with it the locks it holds. The one that is asked gives them back. */
  static async dismiss(send: PostgresSend, pid: number) {
    const [ended] = await send(
      `SELECT CASE WHEN "pid" = pg_backend_pid() THEN pg_advisory_unlock_all() IS NOT NULL ELSE pg_terminate_backend("pid") END AS "is"
         FROM pg_stat_activity WHERE "pid" = ${pid} AND ("state" = 'idle' OR "pid" = pg_backend_pid())`,
    );
    return !!ended?.is;
  }

  static async #read(send: PostgresSend, holder: string) {
    //? Within a transaction Postgres answers from its first look at the sessions until it is told to look again. The
    //? one that answers does nothing else.
    await send("SELECT pg_stat_clear_snapshot()");
    const rows = await send(
      `WITH RECURSIVE "first"("pid") AS (${holder}), "reached"("pid") AS (
         SELECT "pid" FROM "first" UNION SELECT "next"."pid" FROM "reached" CROSS JOIN LATERAL (
           SELECT unnest(pg_blocking_pids("reached"."pid")) UNION ALL
           SELECT "pid" FROM pg_stat_activity
           WHERE "state" = 'active' AND "query" LIKE '/* ${PostgresWaits.#mark} ' || "reached"."pid" || ' */%'
         ) AS "next"("pid"))
       SELECT "pid", array_to_string(pg_blocking_pids("pid"), ',') AS "by", "application_name" AS "application",
         CASE WHEN "pid" = pg_backend_pid() THEN 'idle' ELSE "state" END AS "state",
         extract(epoch FROM clock_timestamp() - coalesce("xact_start", "state_change"))::int AS "seconds",
         substring("query" FROM '^/\\* ${PostgresWaits.#mark} (\\d+) \\*/') AS "under",
         coalesce(${PostgresWaits.#indexing}, false) AS "indexing",
         "pid" IN (SELECT "pid" FROM "first") AS "first",
         EXISTS (SELECT 1 FROM pg_stat_activity WHERE "datname" = current_database() AND ${PostgresWaits.#indexing}) AS "any"
       FROM "reached" LEFT JOIN pg_stat_activity USING ("pid")`,
    );
    const first = rows.find(({ first }) => first);
    const seen = rows.map((row) => ({
      pid: Number(row.pid),
      by: String(row.by).split(",").filter(Boolean).map(Number),
      application: (row.application as string | null) || null,
      state: row.state as string | null,
      seconds: Number(row.seconds ?? 0),
      under: row.under ? Number(row.under) : null,
      indexing: !!row.indexing,
    }));
    return new PostgresWaits(first ? Number(first.pid) : null, seen, !!first?.any);
  }

  /** What works under the lock: the holder itself, or behind a pooler another process. */
  #workerOf(holder: number | null) {
    const workers = [...this.#seen.values()].filter(({ under }) => under !== null && under === holder);
    return workers.find(({ pid }) => pid !== holder) ?? this.#seen.get(holder ?? 0);
  }

  /** Whether Postgres runs a statement that works under the lock. */
  get isWorking() {
    return [...this.#seen.values()].some(({ under }) => under !== null && under === this.holder);
  }

  get isHeldUp() {
    return !!this.#workerOf(this.holder)?.by.length;
  }

  /** Whether one that the work waits for waits, in the end, for that work to be over. */
  get isCircle() {
    const own = [this.holder, this.#workerOf(this.holder)?.pid];
    return [...this.#seen.values()].some(({ by }) => by.some((pid) => own.includes(pid)));
  }

  /** Whether the holder does nothing at all, not even within a transaction. */
  get isIdle() {
    return this.#seen.get(this.holder ?? 0)?.state === "idle";
  }

  /** The processes everything waits for in the end. */
  get told() {
    const waiters = [...this.#seen.values()];
    const ends = waiters.filter(({ pid, by }) => !by.length && this.#workerOf(pid)?.pid === pid);
    if (!ends.length)
      return `processes ${waiters.map(({ pid }) => pid).join(", ")} of Postgres, of which each waits for another`;
    return ends
      .map(({ pid, application, state, seconds, indexing }) => {
        const doing = indexing ? "working on an index" : (state ?? "not to be seen");
        return `process ${pid} of Postgres (${application ? `${application}, ` : ""}${doing} for ${seconds} s)`;
      })
      .join(" and ");
  }
}
