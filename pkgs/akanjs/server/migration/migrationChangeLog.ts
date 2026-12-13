import { type AkanSqlClient, MigrationTables } from "akanjs/service";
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

export class MigrationChangeLog {
  static readonly #columns: readonly (keyof MigrationChangeRow)[] = MigrationTables.changeTable.columns;
  static readonly #columnList = MigrationChangeLog.#columns.map((column) => `"${column}"`).join(", ");
  readonly runId: string;
  readonly #connection: () => AkanSqlClient;
  readonly #keepBefore: boolean;
  #seq = 0;

  constructor(runId: string, connection: () => AkanSqlClient, { keepBefore = true }: { keepBefore?: boolean } = {}) {
    this.runId = runId;
    this.#connection = connection;
    this.#keepBefore = keepBefore;
  }

  /** Written on the caller's connection, so inside its transaction the entry commits or rolls back with the row. */
  async append(change: Omit<MigrationChange, "runId" | "seq">) {
    const seq = this.#seq + 1;
    const row: MigrationChangeRow = {
      runId: this.runId,
      seq,
      tableName: change.table,
      docId: change.id,
      op: change.op,
      before: JSON.stringify(this.#keepBefore ? change.before : {}),
      after: JSON.stringify(change.after),
    };
    await this.#connection()
      .prepare(
        `INSERT INTO "${MigrationTables.change}" (${MigrationChangeLog.#columnList}) VALUES (${MigrationChangeLog.#columns.map(() => "?").join(", ")})`,
      )
      .run(...MigrationChangeLog.#columns.map((column) => row[column]));
    this.#seq = seq;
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
    return rows.map(
      (row): MigrationChange => ({
        runId: row.runId,
        seq: Number(row.seq),
        table: row.tableName,
        id: row.docId,
        op: row.op,
        before: JSON.parse(row.before) as Record<string, DocSlot>,
        after: JSON.parse(row.after) as Record<string, DocSlot>,
      }),
    );
  }
}
