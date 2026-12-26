import { type AkanSqlClient, MigrationTables, RawDocumentTable, type SqlDialect } from "akanjs/service";
import type { MigrationRun } from "./migrationLedger";

export interface MigrationAddedRows {
  table: string;
  rows: number;
  /** Epoch ms the migration began at: the rows are those with a `createdAt` from then on. */
  since: number;
}

/** What a rollback leaves: rows the app stored once a migration had begun, which neither it nor a rollback of it wrote. */
export class RowsAddedSince {
  static async of(
    connection: () => AkanSqlClient,
    dialect: SqlDialect,
    applies: MigrationRun[],
  ): Promise<MigrationAddedRows[]> {
    if (!applies.length) return [];
    const since = Math.min(...applies.map(({ startedAt }) => startedAt));
    const runIds = applies.map(({ id }) => id);
    const added: MigrationAddedRows[] = [];
    for (const table of await RowsAddedSince.#reshaped(connection(), runIds)) {
      if (!(await new RawDocumentTable(table, connection, dialect).exists())) continue;
      const rows = await RowsAddedSince.#count(connection(), table, runIds, since);
      if (rows) added.push({ table, rows, since });
    }
    return added;
  }

  /** The tables whose documents the runs changed; a run that only copied rows, or removed some, gave none a new shape. */
  static async #reshaped(connection: AkanSqlClient, runIds: string[]) {
    const tables = await connection
      .prepare(
        `SELECT DISTINCT "tableName" FROM "${MigrationTables.change}" WHERE "runId" IN (${runIds.map(() => "?").join(", ")}) AND "op" = 'update' AND "after" NOT LIKE ? ORDER BY "tableName"`,
      )
      .all<{ tableName: string }>(...runIds, `{"$removedAt"%`);
    return tables.map(({ tableName }) => tableName);
  }

  //? The upper bound leaves out a date SQLite kept as text, which sorts after every number. `EXCEPT` reads the log
  //? once, where a subquery for each row would read it once a row.
  static async #count(connection: AkanSqlClient, table: string, runIds: string[], since: number) {
    const those = `IN (${runIds.map(() => "?").join(", ")})`;
    const row = await connection
      .prepare(
        `SELECT COUNT(*) AS "count" FROM (SELECT "id" FROM "${table}" WHERE "createdAt" BETWEEN ? AND ? EXCEPT SELECT "docId" FROM "${MigrationTables.change}" WHERE "runId" IN (SELECT "id" FROM "${MigrationTables.run}" WHERE "id" ${those} OR "target" ${those}) AND "tableName" = ?) AS "added"`,
      )
      .get<{ count: number | string }>(since, Number.MAX_SAFE_INTEGER, ...runIds, ...runIds, table);
    return Number(row?.count ?? 0);
  }
}
