import type { TransactionSql } from "postgres";
import { PostgresFailure } from "./driver/postgresFailure";
import type { PostgresLine } from "./driver/postgresLine";
import type { PostgresPool, PostgresWork } from "./driver/postgresPool";
import { PostgresWaves } from "./driver/postgresWaves";
import { StatementProbe } from "./statementProbe";
import type { TransactionContext } from "./types";
import { UniqueKeys } from "./UniqueKeys";

/** Sends a statement on a session's own connection, or refuses it once that connection is over. */
export type PostgresSend = (text: string, params?: string[]) => Promise<Record<string, unknown>[]>;

/** `letGo`: whoever worked over it waits no longer for what it was sent, so the pool takes it for lost. */
export interface OwnConnection {
  isCut: () => boolean;
  letGo: () => void;
}

/** Work on one connection, which ends for good when that connection does. */
export class PostgresTransaction {
  static readonly #begin = StatementProbe.fixed("BEGIN");
  static readonly #commit = StatementProbe.fixed("COMMIT");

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
        //? A write nobody awaited goes with the COMMIT, and behind it would be stored alone.
        await context.waves?.allSent();
        committedFrom = performance.now();
        return value;
      } catch (error) {
        thrown.push(error);
        //? Before the ROLLBACK is sent: a statement behind it on the connection would be stored alone.
        context.undone = { error };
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
          context.waves = new PostgresWaves();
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
      context.undone ??= { error: failure };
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

  /** A connection that ends takes its session's locks with it and is not given back. */
  static async onOne<T>(pool: PostgresPool, work: (send: PostgresSend, connection: OwnConnection) => Promise<T>) {
    let ended: { value: T } | { refusal: unknown } | undefined;
    const reserving: PostgresWork<void> = async (sql, taken, line) => {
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
      const connection: OwnConnection = { isCut: () => !!cut, letGo: () => void (cut ??= PostgresFailure.lost()) };
      try {
        ended = { value: await work(send, connection) };
      } catch (refusal) {
        ended = { refusal };
      }
      //? Work may end without the connection it lost. The pool throws that one away only if it hears of it.
      if (cut) throw cut;
      reserved.release();
      if ("refusal" in ended) throw ended.refusal;
    };
    const failure = await pool.run(reserving, { alone: true }).then(
      () => null,
      (error: unknown) => error,
    );
    if (ended && "value" in ended) return ended.value;
    throw PostgresFailure.of(ended ? ended.refusal : failure);
  }
}
