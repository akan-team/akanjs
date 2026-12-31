import type { MaybeRow, PendingQuery, Sql, TransactionSql } from "postgres";

/** `unsafe` takes its own parameter union; everything reaching here was already SQL-encoded upstream. */
const bindings = (params: unknown[] | Record<string, unknown>) => {
  const values = Array.isArray(params) ? params : Object.values(params);
  return values as NonNullable<Parameters<Sql["unsafe"]>[1]>;
};

import { StatementFingerprint, type StatementShape } from "../statementFingerprint";
import { type SentStatement, type StatementPlanner, StatementProbe } from "../statementProbe";
import { TransactionScope } from "../TransactionScope";
import type { AkanSqlClient, AkanSqlStatement, TransactionContext } from "../types";
import { toPostgresSql } from "../values";
import { WriteConflicts } from "../WriteConflicts";
import { PostgresFailure } from "./postgresFailure";
import type { PostgresBackend, PostgresLine } from "./postgresLine";
import type { PostgresPool } from "./postgresPool";

// Unprepared, a parameterized `unsafe` costs two round trips; the URL's `?prepare=false` (PgBouncer) still wins.
const prepared = { prepare: true } as const;
const unprepared = { prepare: false } as const;

/**
 * Written into a statement to have it planned with its values on every run. Postgres plans a prepared one without them
 * after a few runs, and then takes a common word of a text search for a rare one.
 */
export const PLANNED_PER_RUN = "/* planned per run */";
const preparedFor = (sql: string) => (sql.includes(PLANNED_PER_RUN) ? unprepared : prepared);

export interface PostgresSessionLink {
  session: TransactionSql;
  transaction: TransactionContext;
  /** Of the client the transaction's held writes are sent with, which wait for none. */
  isAhead?: boolean;
}

/** What a client's statements run in: the pool, or one transaction. */
export type PostgresLink = { pool: PostgresPool } | PostgresSessionLink;

//? postgres.js sets a query's `state` when a connection takes it, so the time before that is the pool wait.
const sentOnce = async <T extends readonly MaybeRow[]>(
  link: PostgresLink,
  statement: SentStatement,
  params: readonly unknown[],
  send: (sql: Sql | TransactionSql) => PendingQuery<T>,
) => {
  const sentAt = performance.now();
  let takenAt = 0;
  let rows = 0;
  const writes = statement.shape.verb !== "select";
  const answered = async (sql: Sql | TransactionSql, taken?: () => void, line?: PostgresLine) => {
    const query = send(sql);
    let state: PostgresBackend | null = null;
    Object.defineProperty(query, "state", {
      configurable: true,
      enumerable: true,
      get: () => state,
      set: (backend: PostgresBackend) => {
        state = backend;
        line?.on(backend);
        takenAt = performance.now();
        taken?.();
      },
    });
    return await query;
  };
  const inSession = async ({ session, transaction, isAhead }: PostgresSessionLink) => {
    const { line, held, waves } = transaction;
    if (held && !isAhead) await held.send();
    const turn = waves?.enter();
    if (turn) await turn;
    try {
      TransactionScope.assertStands(transaction);
      line?.sent();
      try {
        return await answered(session, undefined, line);
      } catch (error) {
        //? Before the wave is left: postgres.js writes the next one to a socket that is gone, which throws in no promise.
        if (PostgresFailure.isCut(error)) transaction.failure = PostgresFailure.of(error);
        throw error;
      } finally {
        line?.heard();
      }
    } finally {
      waves?.leave();
    }
  };
  try {
    const result = await ("pool" in link ? link.pool.run(answered, { writes }) : inSession(link));
    rows = result.count ?? result.length;
    return result;
  } catch (error) {
    throw PostgresFailure.of(error, "pool" in link && !!takenAt && writes);
  } finally {
    const from = takenAt || sentAt;
    StatementProbe.sent(statement, params, performance.now() - from, from - sentAt, rows);
  }
};

const timed: typeof sentOnce = async (link, statement, params, send) => {
  const run = async () => await sentOnce(link, statement, params, send);
  const { verb, table } = statement.shape;
  //? `CREATE INDEX CONCURRENTLY` and a procedure commit on their way, so Postgres does not undo them whole.
  if (!("pool" in link) || verb === "other") return await run();
  return await WriteConflicts.retried(() => `${verb} of ${table}`, run);
};

interface SentQuery {
  sql: string;
  params: readonly unknown[];
}

class PostgresStatement implements AkanSqlStatement, SentStatement {
  readonly shape: StatementShape;
  constructor(
    private readonly link: PostgresLink,
    readonly sql: string,
    readonly planner: StatementPlanner | null = null,
  ) {
    this.shape = StatementFingerprint.of(sql);
  }
  async run(...params: unknown[]) {
    const { sql, params: positionalParams } = toPostgresSql(this.sql, params);
    return await timed(this.link, this, params, (client) =>
      client.unsafe(sql, bindings(positionalParams), preparedFor(sql)),
    );
  }
  async get<Row = Record<string, unknown>>(...params: unknown[]): Promise<Row | null> {
    const rows = await this.all<Row>(...params);
    return rows[0] ?? null;
  }
  async all<Row = Record<string, unknown>>(...params: unknown[]): Promise<Row[]> {
    const { sql, params: positionalParams } = toPostgresSql(this.sql, params);
    return (await timed(this.link, this, params, (client) =>
      client.unsafe(sql, bindings(positionalParams), preparedFor(sql)),
    )) as Row[];
  }
}

export class PostgresAkanClient implements AkanSqlClient {
  constructor(
    readonly link: PostgresLink,
    readonly planner: StatementPlanner | null = null,
  ) {}
  // Without parameters the text goes as written: DDL may hold a `?` inside a literal, which renumbering would break.
  async execute(sql: string, params: unknown[] | Record<string, unknown> = []) {
    const positional = Array.isArray(params) ? params : [params];
    const statement = StatementProbe.fixed(sql);
    if (!positional.length)
      return await timed(this.link, statement, positional, (client) => client.unsafe(sql, [], prepared));
    const { sql: text, params: values } = toPostgresSql(sql, positional);
    return await timed(this.link, statement, positional, (client) => client.unsafe(text, bindings(values), prepared));
  }
  prepare(sql: string): AkanSqlStatement {
    return new PostgresStatement(this.link, sql, this.planner);
  }
  /** Sends `text`, and is measured and explained as the statement it answers for. */
  async askFor<Row>({ sql, params }: SentQuery, text: string, bound: unknown[]): Promise<Row[]> {
    const statement = new PostgresStatement(this.link, sql, this.planner);
    const { sql: positional, params: values } = toPostgresSql(text, bound);
    return (await timed(this.link, statement, params, (client) =>
      client.unsafe(positional, bindings(values), preparedFor(positional)),
    )) as Row[];
  }
  async close() {
    if ("pool" in this.link) await this.link.pool.end();
  }
}
