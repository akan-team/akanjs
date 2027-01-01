import type { PostgresSend } from "./PostgresTransaction";

/** Work on an index: the process that holds the lock for it, and what tells it from other work under that process. */
export interface IndexWorker {
  holder: number;
  id: string;
  /** The holder does nothing else: its transaction stays open for this work. */
  isBound: boolean;
}

interface Waiter {
  pid: number;
  /** What it waits for, by the ids of the processes that hold it. */
  by: number[];
  application: string | null;
  state: string | null;
  seconds: number;
  /** Whether it waits for the lock that was asked about. */
  wants: boolean;
  /** The process that holds the lock it works on an index under. */
  under: number | null;
  indexing: boolean;
}

/** Who waits for whom in Postgres, followed on from the holder of a lock or from what works under it. */
export class PostgresWaits {
  static readonly #mark = "akan:index under";
  static readonly #indexing = `"state" = 'active' AND "query" ~* '^\\s*(/\\*.*\\*/)?\\s*(create|drop|alter)\\M.*\\mindex\\M'`;
  readonly #seen: Map<number, Waiter>;
  /** The processes everything is followed on from. */
  readonly first: number[];
  readonly #bound: number | null;
  /** Whether any process of the database works on an index. */
  readonly isIndexing: boolean;

  private constructor(first: number[], seen: Waiter[], isIndexing: boolean, bound: number | null) {
    this.first = first;
    this.#bound = bound;
    this.#seen = new Map(seen.map((waiter) => [waiter.pid, waiter]));
    this.isIndexing = isIndexing;
  }

  //? Behind a pooler one process holds the lock while another builds, and Postgres knows of nothing that joins them.
  static marked(statement: string, worker: IndexWorker) {
    return `${PostgresWaits.#markOf(worker)} ${statement}`;
  }

  static #markOf({ holder, id }: IndexWorker) {
    return `/* ${PostgresWaits.#mark} ${holder} as ${id} */`;
  }

  //? Not from the holder: behind a pooler that may be a connection somebody else works over by now.
  /** From the statement of `worker` that runs, under the advisory locks `keys`, SQL expressions. */
  static async ofWorker(send: PostgresSend, worker: IndexWorker, keys: string[]) {
    return await PostgresWaits.#read(
      send,
      PostgresWaits.#runningOf(worker),
      keys,
      worker.isBound ? worker.holder : null,
    );
  }

  static #runningOf(worker: IndexWorker) {
    return `SELECT "pid" FROM pg_stat_activity WHERE "state" = 'active' AND "query" LIKE '${PostgresWaits.marked("%", worker)}'`;
  }

  /** From whoever holds one of the advisory locks `keys`. */
  static async ofLocks(send: PostgresSend, keys: string[]) {
    const holders = `SELECT "pid" FROM pg_locks WHERE "granted" AND ${PostgresWaits.#isLock(keys)}`;
    return await PostgresWaits.#read(send, holders, keys);
  }

  static #isLock(keys: string[]) {
    return `"locktype" = 'advisory' AND "objsubid" = 1
      AND "database" = (SELECT "oid" FROM pg_database WHERE "datname" = current_database())
      AND ("classid"::bigint << 32 | "objid"::bigint) IN (${keys.map((key) => `${key}::bigint`).join(", ")})`;
  }

  static #listOf(keys: string[]) {
    return `unnest(ARRAY[${keys.join(", ")}]::bigint[]) AS "wanted"("key")`;
  }

  /** Takes the locks `keys` for a session if nobody has any of them, and says on which process of Postgres. */
  static async takeForSession(send: PostgresSend, keys: string[]) {
    //? Behind a pooler the next statement may go to another process, so this one gives back what it took in vain.
    return await PostgresWaits.#take(
      send,
      keys,
      "pg_try_advisory_lock",
      `, CASE WHEN NOT "held" THEN (SELECT bool_and(pg_advisory_unlock("key")) FROM "tried" WHERE "is") END AS "given"`,
    );
  }

  /** Takes them for the transaction that asks. */
  static async takeForTransaction(send: PostgresSend, keys: string[]) {
    await send("SAVEPOINT take");
    const pid = await PostgresWaits.#take(send, keys, "pg_try_advisory_xact_lock");
    await send(pid ? "RELEASE take" : "ROLLBACK TO take");
    return pid;
  }

  static async #take(send: PostgresSend, keys: string[], how: string, otherwise = "") {
    //? Postgres gives a session a lock it has already, and behind a pooler that may be the lock of another server.
    const [answer] = await send(
      `WITH "tried" AS MATERIALIZED (SELECT "key", ${how}("key") AS "is" FROM ${PostgresWaits.#listOf(keys)}
         WHERE NOT EXISTS (SELECT 1 FROM pg_locks WHERE "pid" = pg_backend_pid() AND "granted" AND ${PostgresWaits.#isLock(keys)})),
       "all" AS (SELECT count(*) FILTER (WHERE "is") = ${keys.length} AS "held" FROM "tried")
       SELECT "held", pg_backend_pid() AS "pid"${otherwise} FROM "all"`,
    );
    return answer?.held ? Number(answer.pid) : null;
  }

  /**
   * Gives a session's locks back if it is the process `pid` that gets this, and otherwise keeps that one for a moment.
   * Says whether `pid` has none of them now, as when it is gone.
   */
  static async giveBack(send: PostgresSend, keys: string[], pid: number) {
    const [given] = await send(
      `SELECT CASE WHEN NOT EXISTS (SELECT 1 FROM pg_locks WHERE "pid" = ${pid} AND "granted" AND ${PostgresWaits.#isLock(keys)}) THEN true
         WHEN pg_backend_pid() = ${pid} THEN (SELECT bool_and(pg_advisory_unlock("key")) FROM ${PostgresWaits.#listOf(keys)})
         ELSE pg_sleep(0.05) IS NULL END AS "is"`,
    );
    return !!given?.is;
  }

  //? Within a transaction Postgres answers from its first look at the sessions until it is told to look again. Behind a
  //? pooler, the connection seen then may work for somebody else by now.
  static async #lookAgain(send: PostgresSend) {
    await send("SELECT pg_stat_clear_snapshot()");
  }

  /** Ends the statement of `worker` that runs. */
  static async cancel(send: PostgresSend, worker: IndexWorker) {
    await PostgresWaits.#lookAgain(send);
    await send(`SELECT pg_cancel_backend("pid") FROM (${PostgresWaits.#runningOf(worker)}) AS "running"`);
  }

  /** Ends a connection that does nothing, and with it the locks it holds. The one that is asked gives them back. */
  static async dismiss(send: PostgresSend, pid: number) {
    await PostgresWaits.#lookAgain(send);
    const [ended] = await send(
      `SELECT CASE WHEN "pid" = pg_backend_pid() THEN pg_advisory_unlock_all() IS NOT NULL ELSE pg_terminate_backend("pid") END AS "is"
         FROM pg_stat_activity WHERE "pid" = ${pid} AND ("state" = 'idle' OR "pid" = pg_backend_pid())`,
    );
    return !!ended?.is;
  }

  static async #read(send: PostgresSend, from: string, keys: string[], bound: number | null = null) {
    await PostgresWaits.#lookAgain(send);
    //? The one that answers does nothing else.
    const rows = await send(
      `WITH RECURSIVE "first"("pid") AS (${from}), "reached"("pid") AS (
         SELECT "pid" FROM "first" UNION SELECT "next"."pid" FROM "reached" CROSS JOIN LATERAL (
           SELECT unnest(pg_blocking_pids("reached"."pid")) UNION ALL
           SELECT "pid" FROM pg_stat_activity
           WHERE "state" = 'active' AND "query" LIKE '/* ${PostgresWaits.#mark} ' || "reached"."pid" || ' %'
         ) AS "next"("pid"))
       SELECT "pid", array_to_string(pg_blocking_pids("pid"), ',') AS "by", "application_name" AS "application",
         CASE WHEN "pid" = pg_backend_pid() THEN 'idle' ELSE "state" END AS "state",
         extract(epoch FROM clock_timestamp() - coalesce("xact_start", "state_change"))::int AS "seconds",
         substring("query" FROM '^/\\* ${PostgresWaits.#mark} (\\d+) ') AS "under",
         EXISTS (SELECT 1 FROM pg_locks WHERE "pid" = "reached"."pid" AND NOT "granted" AND ${PostgresWaits.#isLock(keys)}) AS "wants",
         coalesce(${PostgresWaits.#indexing}, false) AS "indexing",
         "pid" IN (SELECT "pid" FROM "first") AS "first",
         EXISTS (SELECT 1 FROM pg_stat_activity WHERE "datname" = current_database() AND ${PostgresWaits.#indexing}) AS "any"
       FROM "reached" LEFT JOIN pg_stat_activity USING ("pid")`,
    );
    const first = rows.filter(({ first }) => first);
    const seen = rows.map((row) => ({
      pid: Number(row.pid),
      by: String(row.by).split(",").filter(Boolean).map(Number),
      application: (row.application as string | null) || null,
      state: row.state as string | null,
      seconds: Number(row.seconds ?? 0),
      wants: !!row.wants,
      under: row.under ? Number(row.under) : null,
      indexing: !!row.indexing,
    }));
    return new PostgresWaits(
      first.map(({ pid }) => Number(pid)),
      seen,
      !!rows[0]?.any,
      bound,
    );
  }

  /** What works under the lock: the holder itself, or behind a pooler another process. */
  #workerOf(holder: number | undefined) {
    const workers = [...this.#seen.values()].filter(({ under }) => under !== null && under === holder);
    return workers.find(({ pid }) => pid !== holder) ?? this.#seen.get(holder ?? 0);
  }

  get isHeldUp() {
    return this.first.some((pid) => !!this.#seen.get(pid)?.by.length);
  }

  /** Whether one that the work waits for waits, in the end, for that work to be over. */
  get isCircle() {
    return this.isWanted || this.isOwnLock || this.first.some((pid) => this.#isWaitedFor(pid));
  }

  /** Whether what the work waits for ends with the transaction of its own lock, which ends with the work. */
  get isOwnLock() {
    return this.#isWaitedFor(this.#bound);
  }

  #isWaitedFor(process: number | null) {
    return [...this.#seen.values()].some(({ by }) => by.some((pid) => pid === process));
  }

  /** Whether another waits for the lock that the work, in the end, waits for. */
  get isWanted() {
    return [...this.#seen.values()].some(({ wants }) => wants);
  }

  /** Those of the first that do nothing at all, not even within a transaction. */
  get idle() {
    return this.first.filter((pid) => this.#seen.get(pid)?.state === "idle");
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
