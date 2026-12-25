import type { TransactionSql } from "postgres";
import { PostgresFailure } from "./driver/postgresFailure";
import type { PostgresLine } from "./driver/postgresLine";
import type { PostgresPool, PostgresWork } from "./driver/postgresPool";
import { StatementProbe } from "./statementProbe";
import type { TransactionContext } from "./types";
import { UniqueKeys } from "./UniqueKeys";

/** Sends a statement on a session's own connection, or refuses it once that connection is over. */
export type PostgresSend = (text: string, params?: string[]) => Promise<Record<string, unknown>[]>;

/** Work on one connection, which ends for good when that connection does. */
export class PostgresTransaction {
  static readonly #begin = StatementProbe.fixed("BEGIN");
  static readonly #commit = StatementProbe.fixed("COMMIT");
  static readonly #lockRetryMs = { least: 50, most: 250 };

  static async run<T>(
    pool: PostgresPool,
    context: TransactionContext,
    work: (transaction: TransactionSql) => Promise<T>,
  ): Promise<T> {
    const askedAt = performance.now();
    let committedFrom = 0;
    //? What the work throws is not the pool's to judge: a request it made elsewhere may have been refused.
    const thrown: unknown[] = [];
    const worked = async (transaction: TransactionSql, line: PostgresLine) => {
      try {
        const value = await work(transaction);
        committedFrom = performance.now();
        return value;
      } catch (error) {
        thrown.push(error);
        throw error;
      } finally {
        line.sent();
      }
    };
    const begin: PostgresWork<{ value: T } | { refusal: unknown }> = async (sql, taken, line) => {
      try {
        const value = await sql.begin(async (transaction) => {
          taken();
          line.heard();
          context.line = line;
          StatementProbe.sent(PostgresTransaction.#begin, [], 0, performance.now() - askedAt, 0);
          return await PostgresTransaction.whileOpen(context, async () => await worked(transaction, line));
        });
        return { value: value as T };
      } catch (error) {
        if (thrown.includes(error)) return { refusal: error };
        throw error;
      }
    };
    try {
      const outcome = await pool.run(begin, { alone: true });
      if ("refusal" in outcome) throw outcome.refusal;
      StatementProbe.sent(PostgresTransaction.#commit, [], performance.now() - committedFrom, 0, 0);
      return outcome.value;
    } catch (error) {
      if (thrown.includes(error)) throw error;
      const failure = PostgresFailure.of(error, committedFrom > 0);
      if (PostgresFailure.isCut(error)) context.failure ??= failure;
      context.closed = true;
      //? postgres.js ends work that caught a refusal with the driver's error of it, whose `detail` quotes the value.
      throw await UniqueKeys.told(failure);
    } finally {
      context.closed = true;
    }
  }

  //? postgres.js sends COMMIT or ROLLBACK for a callback that settles after its connection is gone. The write then
  //? throws outside any promise and ends the process, or reaches whoever holds the connection next. `begin` has
  //? rejected by then, so a callback that never settles keeps both from happening.
  static async whileOpen<T>(context: TransactionContext, work: () => Promise<T>): Promise<T> {
    try {
      const value = await work();
      if (!context.closed && !context.failure) return value;
    } catch (error) {
      if (!context.closed && !context.failure) throw error;
    }
    return await new Promise<never>(() => undefined);
  }

  /** Runs `work` on one connection while no other process runs work under `key`. */
  static async underLock(pool: PostgresPool, key: string, work: (send: PostgresSend) => Promise<void>) {
    const lock = `hashtext(current_schema() || '${key.replaceAll("'", "''")}')`;
    const holder = pool.pooled ? pool.lone() : null;
    const { least, most } = PostgresTransaction.#lockRetryMs;
    try {
      //? Asked for again rather than waited for: a statement that waits keeps its snapshot, and the holder's
      //? `CREATE INDEX CONCURRENTLY` waits for that. Postgres ends one of the two as a deadlock, or neither when a
      //? pooled transaction holds the lock, which waits for nothing Postgres knows of.
      for (let wait = least; ; wait = Math.min(wait * 2, most)) {
        const held = holder
          ? await PostgresTransaction.#besideLock(pool, holder, lock, work)
          : await PostgresTransaction.#withLock(pool, lock, work);
        if (held) return;
        await Bun.sleep(wait);
      }
    } finally {
      await holder?.end();
    }
  }

  /** False, with nothing done, when another holds the lock. */
  static async #withLock(pool: PostgresPool, lock: string, work: (send: PostgresSend) => Promise<void>) {
    return await PostgresTransaction.#onOne(pool, async (send, isCut) => {
      const [answer] = await send(`SELECT pg_try_advisory_lock(${lock}) AS "held"`);
      if (!answer?.held) return false;
      try {
        await work(send);
      } finally {
        if (!isCut()) await send(`SELECT pg_advisory_unlock(${lock})`);
      }
      return true;
    });
  }

  //? A pooler gives each statement any connection to Postgres, so a session's lock would stay on one nobody has. A
  //? transaction keeps its own. Sent without parameters, as one with them keeps its snapshot until the next statement
  //? and `CREATE INDEX CONCURRENTLY` waits for it.
  static async #besideLock(
    pool: PostgresPool,
    holder: PostgresPool,
    lock: string,
    work: (send: PostgresSend) => Promise<void>,
  ) {
    return await PostgresTransaction.run(holder, { afterCommit: [] }, async (transaction) => {
      const [answer] = await transaction.unsafe(`SELECT pg_try_advisory_xact_lock(${lock}) AS "held"`);
      if (!answer?.held) return false;
      await PostgresTransaction.#onOne(pool, work);
      return true;
    });
  }

  /** A connection that ends takes its session's locks with it and is not given back. */
  static async #onOne<T>(pool: PostgresPool, work: (send: PostgresSend, isCut: () => boolean) => Promise<T>) {
    const reserving: PostgresWork<T> = async (sql, taken, line) => {
      //? postgres.js never settles a reservation that has to open the connection when `fetch_types` is off.
      await sql.unsafe("SELECT 1");
      const reserved = await sql.reserve();
      taken();
      line.heard();
      let cut: unknown;
      const send: PostgresSend = async (text, params = []) => {
        if (cut) throw cut;
        line.sent();
        try {
          return [...(await reserved.unsafe(text, params))];
        } catch (error) {
          if (PostgresFailure.isCut(error)) cut = error;
          throw error;
        } finally {
          line.heard();
        }
      };
      try {
        return await work(send, () => !!cut);
      } finally {
        if (!cut) reserved.release();
      }
    };
    try {
      return await pool.run(reserving, { alone: true });
    } catch (error) {
      throw PostgresFailure.of(error);
    }
  }
}
