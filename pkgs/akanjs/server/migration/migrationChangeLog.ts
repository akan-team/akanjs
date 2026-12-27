import { type AkanSqlClient, MigrationTables } from "akanjs/service";
import { RawRowWrites } from "../../service/predefinedAdaptor/sql/RawRowWrites";
import { arrayLiteral } from "../../service/predefinedAdaptor/sql/values";
import type { DocSlot } from "./docPath";

/** `delete` is written by a rollback alone, removing a row an apply inserted. */
export type MigrationChangeOp = "update" | "insert" | "delete";

/**
 * One row write. `before` and `after` map each changed `_doc` path to its slot; `$removedAt` is the row's removal time
 * and `$doc` a whole `_doc` an insert or delete wrote or took away.
 */
export interface MigrationChange {
  runId: string;
  seq: number;
  table: string;
  id: string;
  op: MigrationChangeOp;
  before: Record<string, DocSlot>;
  after: Record<string, DocSlot>;
}

interface MigrationChangeRow {
  runId: string;
  seq: number | string;
  tableName: string;
  docId: string;
  op: MigrationChangeOp;
  before: string;
  after: string;
}

interface HeldLines {
  rows: MigrationChangeRow[];
  chars: number;
}

export interface MigrationChangeLogOption {
  keepBefore?: boolean;
  /** A rollback's log: the line of an undone change has that change's seq, negated, so a later run finds it. */
  namesUndone?: boolean;
  /** The Postgres transaction the caller runs in, whose lines are sent many at a time; `undefined` for one by one. */
  transactionKey?: () => object | undefined;
}

export class MigrationChangeLog {
  static readonly #heldLines = 500;
  static readonly #columns: readonly (keyof MigrationChangeRow)[] = MigrationTables.changeTable.columns;
  static readonly #columnList = MigrationChangeLog.#columns.map((column) => `"${column}"`).join(", ");
  readonly runId: string;
  readonly written = new Map<string, number>();
  readonly #connection: () => AkanSqlClient;
  readonly #keepBefore: boolean;
  readonly #namesUndone: boolean;
  readonly #onConflict: string;
  readonly #transactionKey: () => object | undefined;
  readonly #held = new WeakMap<object, HeldLines>();
  #seq = 0;

  constructor(
    runId: string,
    connection: () => AkanSqlClient,
    { keepBefore = true, namesUndone = false, transactionKey = () => undefined }: MigrationChangeLogOption = {},
  ) {
    this.runId = runId;
    this.#connection = connection;
    this.#keepBefore = keepBefore;
    this.#namesUndone = namesUndone;
    //? A script may write a row again and undo the same change twice, which one line says.
    this.#onConflict = namesUndone ? " ON CONFLICT DO NOTHING" : "";
    this.#transactionKey = transactionKey;
  }

  /**
   * Written on the caller's connection, so inside its transaction the entry commits or rolls back with the row. Within
   * `together` it may be sent with later ones, before the transaction is over. `undoes`: the seq of the change undone.
   */
  async append(change: Omit<MigrationChange, "runId" | "seq">, undoes?: number) {
    //? Taken before the line is sent: two writes at once would get the same, and one of them stay without its line.
    const seq = this.#namesUndone && undoes ? -undoes : ++this.#seq;
    const row: MigrationChangeRow = {
      runId: this.runId,
      seq,
      tableName: change.table,
      docId: change.id,
      op: change.op,
      before: JSON.stringify(this.#keepBefore ? change.before : {}),
      after: JSON.stringify(change.after),
    };
    this.written.set(change.table, (this.written.get(change.table) ?? 0) + 1);
    const held = this.#lines();
    if (held) {
      held.rows.push(row);
      held.chars += row.before.length + row.after.length;
      if (held.rows.length >= MigrationChangeLog.#heldLines || held.chars >= RawRowWrites.maxChars)
        await this.#send(held);
      return;
    }
    await this.#connection()
      .prepare(
        `INSERT INTO "${MigrationTables.change}" (${MigrationChangeLog.#columnList}) VALUES (${MigrationChangeLog.#columns.map(() => "?").join(", ")})${this.#onConflict}`,
      )
      .run(...MigrationChangeLog.#columns.map((column) => row[column]));
  }

  /** Runs `fn` inside its transaction, and has every line it appended sent by the time it returns or throws. */
  async together<T>(fn: () => Promise<T>): Promise<T> {
    const key = this.#transactionKey();
    if (!key || this.#held.has(key)) return await fn();
    const held: HeldLines = { rows: [], chars: 0 };
    this.#held.set(key, held);
    try {
      const value = await fn();
      await this.#send(held);
      return value;
    } catch (error) {
      //? A script may catch what its own code threw, and then keeps the rows written before it.
      await this.#send(held).catch(() => undefined);
      throw error;
    } finally {
      this.#held.delete(key);
    }
  }

  #lines() {
    const key = this.#transactionKey();
    return key && this.#held.get(key);
  }

  async #send(held: HeldLines) {
    const columns = MigrationChangeLog.#columns;
    while (held.rows.length) {
      const rows = held.rows.splice(0);
      held.chars = 0;
      await this.#connection()
        .prepare(
          `INSERT INTO "${MigrationTables.change}" (${MigrationChangeLog.#columnList}) SELECT * FROM unnest(${columns.map((column) => (column === "seq" ? "?::int[]" : "?::text[]")).join(", ")})${this.#onConflict}`,
        )
        .run(...columns.map((column) => arrayLiteral(rows.map((row) => String(row[column])))));
    }
  }

  static async count(connection: AkanSqlClient, runId: string) {
    const row = await connection
      .prepare(`SELECT COUNT(*) AS "count" FROM "${MigrationTables.change}" WHERE "runId" = ?`)
      .get<{ count: number | string }>(runId);
    return Number(row?.count ?? 0);
  }

  /** Newest first, the order a rollback undoes them in: up to `limit` changes, from the newest or under seq `below`. */
  static async page(connection: AkanSqlClient, runId: string, below: number | null, limit: number) {
    const rows = await connection
      .prepare(
        `SELECT ${MigrationChangeLog.#columnList} FROM "${MigrationTables.change}" WHERE "runId" = ?${below === null ? "" : ` AND "seq" < ?`} ORDER BY "seq" DESC LIMIT ${Math.trunc(limit)}`,
      )
      .all<MigrationChangeRow>(...(below === null ? [runId] : [runId, below]));
    return rows.map((row): MigrationChange => ({
      runId: row.runId,
      seq: Number(row.seq),
      table: row.tableName,
      id: row.docId,
      op: row.op,
      before: JSON.parse(row.before) as Record<string, DocSlot>,
      after: JSON.parse(row.after) as Record<string, DocSlot>,
    }));
  }
}
