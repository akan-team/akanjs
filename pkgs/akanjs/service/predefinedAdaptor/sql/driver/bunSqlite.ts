import type { Changes, Database, Statement } from "bun:sqlite";
import { LoopTurn } from "../../../loopTurn";
import { StatementFingerprint, type StatementShape } from "../statementFingerprint";
import { type SentStatement, type StatementPlanner, StatementProbe } from "../statementProbe";
import { TransactionScope } from "../TransactionScope";
import type { AkanSqlClient, AkanSqlStatement, PrepareOptions, TransactionContext } from "../types";
import { SchemaStatements } from "./schemaStatements";
import { SqliteFailure } from "./sqliteFailure";
import { SqliteWriteLine } from "./sqliteWriteLine";

/** The open transaction the calling context runs in, which holds the write line. */
export type SqliteWriter = () =>
  | (Pick<TransactionContext, "failure"> & Partial<Pick<TransactionContext, "closed" | "undone">>)
  | undefined;

/** The connection a read from the calling context runs on; `null` for the one the statement was prepared on. */
export type SqliteReader = () => Database | null;

const noTransaction: SqliteWriter = () => undefined;

const ownConnection: SqliteReader = () => null;

const changedRows = (changes: Changes) => changes.changes;
const foundRow = (row: unknown) => (row ? 1 : 0);
const listedRows = (rows: unknown[]) => rows.length;

//? SQLite refuses a statement before it runs where another process changes the schema again while it reads the last one.
const sentAgain = <T>(send: () => T): T => {
  try {
    return send();
  } catch (error) {
    if ((error as { code?: unknown } | null)?.code !== "SQLITE_SCHEMA") throw error;
    return send();
  }
};

class BunSqliteStatement implements AkanSqlStatement, SentStatement {
  readonly #reads: boolean;
  readonly #takesValues: boolean;
  readonly shape: StatementShape;
  heldMs = 0;
  #onReader: { reader: Database; statement: Statement } | null = null;
  constructor(
    readonly sql: string,
    private readonly db: Database,
    private readonly statement: Statement,
    private readonly line: SqliteWriteLine,
    private readonly writerOf: SqliteWriter = noTransaction,
    private readonly readerOf: SqliteReader = ownConnection,
    private readonly readerLasts = true,
    readonly planner: StatementPlanner | null = null,
    private readonly isForWrite = false,
  ) {
    // SQLite reports `BEGIN`, `COMMIT` and `ATTACH` read-only too, so a read must also return rows to skip its turn.
    this.#reads = statement.readonly && statement.reader;
    this.#takesValues = statement.paramsCount > 0;
    this.shape = StatementFingerprint.of(sql);
  }
  async run(...params: unknown[]) {
    return await this.#execute(params, (statement) => statement.run(...params), changedRows);
  }
  async get<Row = Record<string, unknown>>(...params: unknown[]): Promise<Row | null> {
    return await this.#execute(params, (statement) => (statement.get(...params) as Row | null) ?? null, foundRow);
  }
  async all<Row = Record<string, unknown>>(...params: unknown[]): Promise<Row[]> {
    return await this.#execute(params, (statement) => statement.all(...params) as Row[], listedRows);
  }

  readonly #isInTransaction = () => {
    const writer = this.writerOf();
    return !!writer && !writer.closed;
  };

  // Checked in the step that runs the write: a transaction begun after an earlier check would take the write in.
  async #execute<T>(params: unknown[], use: (statement: Statement) => T, rowsOf: (result: T) => number) {
    const turn = LoopTurn.before(this.#reads && !this.isForWrite ? "read" : "write", this.#isInTransaction);
    if (turn) await turn;
    const askedAt = performance.now();
    const owner = this.#reads ? undefined : this.writerOf();
    TransactionScope.assertStands(owner);
    let waited = false;
    for (let turn = this.#reads ? null : this.line.turn(owner); turn; turn = this.line.turn(owner)) {
      waited = true;
      await turn;
    }
    let startedAt = askedAt;
    let ms = 0;
    let rows = 0;
    const attempt = () => {
      startedAt = performance.now();
      try {
        const result = sentAgain(() => (this.#reads ? this.#read(use) : use(this.#heldTo(this.db) ?? this.statement)));
        rows = rowsOf(result);
        if (!this.#reads) this.line.wrote();
        return result;
      } finally {
        ms = performance.now() - startedAt;
      }
    };
    try {
      return attempt();
    } catch (error) {
      if (!SqliteWriteLine.isLocked(error)) throw this.#failed(error);
      waited = true;
      if (this.#reads) return await this.line.outwaitRead(attempt, askedAt);
      return await this.line.outwait(attempt, { owner, askedAt }).catch((late: unknown) => {
        throw this.#failed(late);
      });
    } finally {
      this.heldMs = ms;
      StatementProbe.sent(this, params, ms, waited ? this.line.reportedMs(startedAt - askedAt) : 0, rows);
    }
  }

  //? On a full or failing disk SQLite may take the whole transaction back, and each write after it would be stored alone.
  #failed(error: unknown) {
    const failure = SqliteFailure.of(error);
    const writer = this.writerOf();
    if (writer && failure !== error && !this.db.inTransaction) writer.failure ??= failure;
    return failure;
  }

  #heldTo(db: Database): Statement | null {
    return this.#takesValues ? (SchemaStatements.on(db)?.of(this.sql) ?? null) : null;
  }

  #read<T>(use: (statement: Statement) => T) {
    const reader = this.readerOf();
    if (!reader) return use(this.#heldTo(this.db) ?? this.statement);
    if (this.readerLasts) {
      const held = this.#heldTo(reader);
      if (held) return use(held);
      if (this.#onReader?.reader !== reader) this.#onReader = { reader, statement: reader.query(this.sql) };
      return use(this.#onReader.statement);
    }
    // SQLite keeps a closed connection, and here every page of its copy, allocated until its last statement is gone.
    const statement = reader.prepare(this.sql);
    try {
      return use(statement);
    } finally {
      statement.finalize();
    }
  }
}

export class BunSqliteClient implements AkanSqlClient {
  constructor(
    readonly db: Database,
    private readonly line = new SqliteWriteLine({ patienceMs: 0 }),
    private readonly writerOf: SqliteWriter = noTransaction,
    private readonly readerOf: SqliteReader = ownConnection,
    private readonly readerLasts = true,
    private readonly planner: StatementPlanner | null = null,
  ) {}
  async execute(sql: string, params: unknown[] | Record<string, unknown> = []) {
    const values = Array.isArray(params) ? params : Object.values(params);
    return await this.prepare(sql).run(...values);
  }
  prepare(sql: string, { isForWrite }: PrepareOptions = {}): AkanSqlStatement {
    return new BunSqliteStatement(
      sql,
      this.db,
      sentAgain(() => this.db.query(sql)),
      this.line,
      this.writerOf,
      this.readerOf,
      this.readerLasts,
      this.planner,
      isForWrite,
    );
  }
  async close() {
    this.db.close();
  }
}
