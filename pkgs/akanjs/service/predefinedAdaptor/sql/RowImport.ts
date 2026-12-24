import type { AkanSqlClient } from "./types";
import { quoteIdent } from "./values";

interface ImportedTable {
  name: string;
  columns: readonly string[];
  key: readonly string[];
}

/** Rows moved from another database: written as they are, over whatever the table holds under the same key. */
export class RowImport {
  static readonly #batchRows = 500;

  static async write(
    client: AkanSqlClient,
    { name, columns, key }: ImportedTable,
    rows: Record<string, unknown>[],
    placeholders: Record<string, string> = {},
  ) {
    const values = `(${columns.map((column) => placeholders[column] ?? "?").join(", ")})`;
    const updates = columns
      .filter((column) => !key.includes(column))
      .map((column) => `${quoteIdent(column)} = excluded.${quoteIdent(column)}`);
    //? Postgres refuses a statement that writes one key twice, so of rows sharing one only the last is sent.
    const written = [...new Map(rows.map((row) => [JSON.stringify(key.map((column) => row[column])), row])).values()];
    for (let start = 0; start < written.length; start += RowImport.#batchRows) {
      const batch = written.slice(start, start + RowImport.#batchRows);
      await client
        .prepare(
          `INSERT INTO ${quoteIdent(name)} (${columns.map(quoteIdent).join(", ")}) VALUES ${batch.map(() => values).join(", ")} ON CONFLICT (${key.map(quoteIdent).join(", ")}) DO UPDATE SET ${updates.join(", ")}`,
        )
        .run(...batch.flatMap((row) => columns.map((column) => row[column] ?? null)));
    }
  }
}
