import { PostgresFailure } from "./driver/postgresFailure";
import type { PostgresPool } from "./driver/postgresPool";
import { type PostgresSend, PostgresTransaction } from "./PostgresTransaction";
import { PostgresWaits } from "./PostgresWaits";

type IndexWork = (send: PostgresSend) => Promise<void>;

/** `gaveWay`: Postgres ended the work, or this did, for one that waited for it. `starved`: it had no connection. */
type Outcome = "done" | "held" | "gaveWay" | "starved";

export interface PostgresIndexLockProps {
  pool: () => PostgresPool;
  warn: (text: string) => void;
}

/** What is waited for: since when, when that was last told, and since when the lock's holder does nothing. */
interface Wait {
  name: string;
  locks: string[];
  since: number;
  lookedAt: number;
  toldAt: number;
  idleSince: number;
}

/** Lets one process at a time work on an index. No wait is without an end or without a word. */
export class PostgresIndexLock {
  static readonly #retryMs = { least: 50, most: 250, starved: 1_000 };
  static readonly #deadlocksAtMost = 5;
  static readonly times = { look: 500, tell: 10_000, tellAgain: 60_000, starved: 5_000, abandoned: 30_000 };
  readonly #props: PostgresIndexLockProps;
  //? Behind a pooler the work takes two of the connections all servers share, 20 as PgBouncer comes.
  #abreast = 2;
  #working = 0;
  readonly #turns: (() => void)[] = [];

  constructor(props: PostgresIndexLockProps) {
    this.#props = props;
  }

  /** Runs `work` for the index `name` on one connection while no other process holds any of `keys`. */
  async hold(name: string, keys: string[], work: IndexWork) {
    const pool = this.#props.pool();
    const holder = pool.pooled ? pool.lone() : null;
    const locks = keys.map((key) => `hashtext(current_schema() || '${key.replaceAll("'", "''")}')`);
    const since = performance.now();
    const wait: Wait = { name, locks, since, lookedAt: since, toldAt: 0, idleSince: 0 };
    const { least, most, starved } = PostgresIndexLock.#retryMs;
    try {
      //? Asked for again rather than waited for: a statement that waits keeps its snapshot, and the holder's
      //? `CREATE INDEX CONCURRENTLY` waits for that. Postgres ends one of the two as a deadlock, or neither when a
      //? pooled transaction holds the lock, which waits for nothing Postgres knows of.
      for (let pause = least, deadlocks = 0; ; pause = Math.min(pause * 2, most)) {
        try {
          const outcome = await (holder ? this.#beside(pool, holder, wait, work) : this.#within(pool, wait, work));
          if (outcome === "done") return;
          await Bun.sleep((outcome === "starved" ? starved : pause) * (0.5 + Math.random()));
        } catch (error) {
          //? A server of 4.0.0 does wait inside Postgres, and gets the lock now that this one has let it go.
          if (!PostgresFailure.isDeadlock(error) || ++deadlocks === PostgresIndexLock.#deadlocksAtMost) throw error;
        }
      }
    } finally {
      await holder?.end();
    }
  }

  static #taking({ locks }: Wait, take: string) {
    return `SELECT ${locks.map((lock) => `${take}(${lock})`).join(" AND ")} AS "held", pg_backend_pid() AS "pid"`;
  }

  async #within(pool: PostgresPool, wait: Wait, work: IndexWork): Promise<Outcome> {
    return await PostgresTransaction.onOne(pool, async (send, isCut) => {
      const [answer] = await send(PostgresIndexLock.#taking(wait, "pg_try_advisory_lock"));
      if (!answer?.held) {
        await send("SELECT pg_advisory_unlock_all()");
        return await this.#lookAtHolder(send, wait);
      }
      let watcher: PostgresPool | undefined;
      const ask: PostgresSend = async (text) => {
        watcher ??= pool.lone();
        return await watcher.run(async (sql) => [...(await sql.unsafe(text))]);
      };
      try {
        return await this.#watched(Number(answer.pid), ask, send, wait, work);
      } finally {
        if (!isCut()) await send("SELECT pg_advisory_unlock_all()");
        await watcher?.end();
      }
    });
  }

  //? A pooler gives each statement any connection to Postgres, so a session's lock would stay on one nobody has. A
  //? transaction keeps its own. Sent without parameters, as one with them keeps its snapshot until the next statement
  //? and `CREATE INDEX CONCURRENTLY` waits for it.
  async #beside(pool: PostgresPool, holder: PostgresPool, wait: Wait, work: IndexWork): Promise<Outcome> {
    return await this.#inTurn(
      async () =>
        await PostgresTransaction.run(holder, { afterCommit: [] }, async (transaction) => {
          const held: PostgresSend = async (text) => [...(await transaction.unsafe(text))];
          //? A statement that fails would end the transaction, and with it the lock.
          const ask: PostgresSend = async (text) => {
            await held("SAVEPOINT look");
            try {
              return await held(text);
            } catch (error) {
              await held("ROLLBACK TO look");
              throw error;
            } finally {
              await held("RELEASE look");
            }
          };
          const [answer] = await held(PostgresIndexLock.#taking(wait, "pg_try_advisory_xact_lock"));
          if (!answer?.held) return await this.#lookAtHolder(ask, wait, true);
          return await this.#unlessStarved(
            wait,
            async (begun) =>
              await PostgresTransaction.onOne(pool, async (send) => {
                if (begun()) return "starved";
                return await this.#watched(Number(answer.pid), ask, send, wait, work);
              }),
          );
        }),
    );
  }

  /** Lets the lock go when the work gets no connection: those it waits for may be held by others that wait as well. */
  async #unlessStarved(wait: Wait, work: (begun: () => boolean) => Promise<Outcome>): Promise<Outcome> {
    let isLate = false;
    const { promise: begun, resolve } = Promise.withResolvers<"begun">();
    const working = work(() => {
      if (!isLate) resolve("begun");
      return isLate;
    });
    const late = Bun.sleep(PostgresIndexLock.times.starved).then(() => "late" as const);
    if ((await Promise.race([begun, working, late])) !== "late") return await working;
    isLate = true;
    void working.catch(() => undefined);
    if (this.#abreast > 1)
      this.#props.warn(
        `No connection was free for index ${wait.name} in ${PostgresIndexLock.times.starved / 1000} s. This server builds one after the other from here on; more connections for the pooler (default_pool_size of PgBouncer) shorten the start`,
      );
    this.#abreast = 1;
    return "starved";
  }

  async #inTurn<T>(work: () => Promise<T>): Promise<T> {
    while (this.#working >= this.#abreast) await new Promise<void>((resolve) => this.#turns.push(resolve));
    this.#working++;
    try {
      return await work();
    } finally {
      this.#working--;
      this.#turns.shift()?.();
    }
  }

  async #watched(holder: number, ask: PostgresSend, send: PostgresSend, wait: Wait, work: IndexWork): Promise<Outcome> {
    const { promise: over, resolve: end } = Promise.withResolvers<"over">();
    const watch = { gaveWay: false };
    const watching = this.#watch(holder, ask, wait, watch, over);
    try {
      await work(
        async (text, params = []) => await send(params.length ? text : PostgresWaits.marked(text, holder), params),
      );
      return "done";
    } catch (error) {
      if (watch.gaveWay && PostgresFailure.isCanceled(error)) return "gaveWay";
      throw error;
    } finally {
      end("over");
      await watching;
    }
  }

  async #watch(holder: number, ask: PostgresSend, wait: Wait, watch: { gaveWay: boolean }, over: Promise<"over">) {
    for (let heldUpSince = 0; ;) {
      if ((await Promise.race([over, Bun.sleep(PostgresIndexLock.times.look)])) === "over") return;
      const waits = await PostgresWaits.ofHolder(ask, holder).catch(() => null);
      if (waits?.isCircle) {
        if (!watch.gaveWay)
          this.#props.warn(
            `Index ${wait.name} gives way to a server that waits for its lock and that its build has to wait for; it is built after that one`,
          );
        watch.gaveWay = true;
        await PostgresWaits.cancel(ask, holder).catch(() => undefined);
      }
      if (!waits?.isHeldUp) heldUpSince = 0;
      else if (!waits.isCircle) this.#tell(wait, (heldUpSince ||= performance.now()), waits.told);
    }
  }

  async #lookAtHolder(ask: PostgresSend, wait: Wait, isPooled = false): Promise<Outcome> {
    const now = performance.now();
    if (now - wait.lookedAt < PostgresIndexLock.times.look) return "held";
    wait.lookedAt = now;
    const waits = await PostgresWaits.ofLocks(ask, wait.locks).catch(() => null);
    if (!waits?.holders.length) return "held";
    if (waits.isIndexing) wait.idleSince = 0;
    else if (waits.idle.length) wait.idleSince ||= now;
    this.#tell(wait, wait.since, waits.told);
    if (isPooled && wait.idleSince && now - wait.idleSince >= PostgresIndexLock.times.abandoned)
      for (const holder of waits.idle) await this.#release(ask, wait, holder);
    return "held";
  }

  //? A server of 4.0.0 takes the lock for a session. Behind a pooler it gives it back on whatever connection it gets
  //? then, and the one that has the lock keeps it for as long as the pooler keeps that connection.
  async #release(ask: PostgresSend, wait: Wait, holder: number) {
    if (!(await PostgresWaits.dismiss(ask, holder).catch(() => false))) return;
    wait.idleSince = 0;
    this.#props.warn(
      `Process ${holder} of Postgres held the lock of index ${wait.name} and no process worked on an index: a server of an earlier version left it there. The idle connection was ended`,
    );
  }

  #tell(wait: Wait, since: number, whom: string) {
    const now = performance.now();
    const { tell, tellAgain } = PostgresIndexLock.times;
    if (now - since < tell || (wait.toldAt && now - wait.toldAt < tellAgain)) return;
    wait.toldAt = now;
    this.#props.warn(
      `Index ${wait.name} has waited ${Math.round((now - since) / 1000)} s for ${whom}; the start goes on once that is over`,
    );
  }
}
