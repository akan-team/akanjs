import type { AkanSqlClient, SqlDialect } from "./types";
import { quoteIdent } from "./values";

type LedgerColumnType = "text" | "integer" | "timestamp";

interface LedgerColumn {
  type: LedgerColumnType;
  nullable?: true;
}

export interface MigrationLedgerTable<Column extends string = string> {
  name: string;
  key: readonly Column[];
  columns: readonly Column[];
  definition: Readonly<Record<Column, LedgerColumn>>;
  indexes: readonly (readonly Column[])[];
}

const text: LedgerColumn = { type: "text" };
const optionalText: LedgerColumn = { type: "text", nullable: true };

const ledgerTable = <Column extends string>(
  name: string,
  key: readonly NoInfer<Column>[],
  definition: Record<Column, LedgerColumn>,
  indexes: readonly (readonly NoInfer<Column>[])[] = [],
): MigrationLedgerTable<Column> => ({
  name,
  key,
  columns: Object.keys(definition) as Column[],
  definition,
  indexes,
});

/** The data-migration ledger, kept beside the rows it describes so each environment records what was applied to it. */
export class MigrationTables {
  static readonly run = "_akan_migration_run";
  static readonly change = "_akan_migration_change";
  static readonly runTable = ledgerTable(
    MigrationTables.run,
    ["id"],
    {
      id: text,
      migrationId: text,
      kind: text,
      status: text,
      target: optionalText,
      checksum: text,
      buildId: optionalText,
      params: optionalText,
      planHash: optionalText,
      summary: optionalText,
      actor: optionalText,
      checkpoint: optionalText,
      startedAt: { type: "timestamp" },
      finishedAt: { type: "timestamp", nullable: true },
      error: optionalText,
    },
    [["migrationId", "startedAt"]],
  );
  static readonly changeTable = ledgerTable(MigrationTables.change, ["runId", "seq"], {
    runId: text,
    seq: { type: "integer" },
    tableName: text,
    docId: text,
    op: text,
    before: text,
    after: text,
  });
  static readonly ledger: readonly MigrationLedgerTable[] = [MigrationTables.runTable, MigrationTables.changeTable];

  static schema(dialect: Pick<SqlDialect, "timestampType">) {
    return MigrationTables.ledger.flatMap((table) => MigrationTables.#tableSchema(table, dialect.timestampType()));
  }

  static #tableSchema(table: MigrationLedgerTable, timestampType: string) {
    const name = quoteIdent(table.name);
    const sqlType = { text: "TEXT", integer: "INTEGER", timestamp: timestampType };
    const columns = Object.entries(table.definition).map(
      ([column, { type, nullable }]) => `${quoteIdent(column)} ${sqlType[type]}${nullable ? "" : " NOT NULL"}`,
    );
    return [
      `CREATE TABLE IF NOT EXISTS ${name} (${columns.join(", ")}, PRIMARY KEY (${table.key.map(quoteIdent).join(", ")}))`,
      ...table.indexes.map(
        (index) =>
          `CREATE INDEX IF NOT EXISTS ${quoteIdent(`${table.name}_${index[0]}`)} ON ${name} (${index.map(quoteIdent).join(", ")})`,
      ),
    ];
  }

  /** Up to `limit` rows after the key of `after`, in key order. */
  static async exportRows(
    client: AkanSqlClient,
    table: MigrationLedgerTable,
    after: Record<string, unknown> | null,
    limit: number,
  ) {
    const keyset = MigrationTables.#after(table, after);
    return await client
      .prepare(
        `SELECT ${table.columns.map(quoteIdent).join(", ")} FROM ${quoteIdent(table.name)} WHERE ${keyset.sql} ORDER BY ${table.key.map(quoteIdent).join(", ")} LIMIT ${Math.trunc(limit)}`,
      )
      .all<Record<string, unknown>>(...keyset.params);
  }

  static async importRows(client: AkanSqlClient, table: MigrationLedgerTable, rows: Record<string, unknown>[]) {
    const columns = table.columns.map(quoteIdent);
    const updates = table.columns
      .filter((column) => !table.key.includes(column))
      .map((column) => `${quoteIdent(column)} = excluded.${quoteIdent(column)}`);
    const statement = client.prepare(
      `INSERT INTO ${quoteIdent(table.name)} (${columns.join(", ")}) VALUES (${columns.map(() => "?").join(", ")}) ON CONFLICT (${table.key.map(quoteIdent).join(", ")}) DO UPDATE SET ${updates.join(", ")}`,
    );
    for (const row of rows) await statement.run(...table.columns.map((column) => row[column] ?? null));
  }

  static #after(table: MigrationLedgerTable, after: Record<string, unknown> | null) {
    if (!after) return { sql: "1 = 1", params: [] as unknown[] };
    const terms = table.key.map((column, idx) => {
      const equal = table.key.slice(0, idx);
      return {
        sql: `(${[...equal.map((prefix) => `${quoteIdent(prefix)} = ?`), `${quoteIdent(column)} > ?`].join(" AND ")})`,
        params: [...equal.map((prefix) => after[prefix]), after[column]],
      };
    });
    return { sql: `(${terms.map((term) => term.sql).join(" OR ")})`, params: terms.flatMap((term) => term.params) };
  }
}
