import type { AkanSqlClient } from "./types";
import { quoteIdent } from "./values";

//? A removed row's `removedAt` is nearly its own, so Postgres expects thousands of groups in a sort led by the column
//? where the live rows are one. It then takes any index led by it for nearly sorted, the smallest first, and sorts
//? every live row for one page. Told one distinct value, it reads the index that holds the rest of the sort.
export class PostgresStatistics {
  static async gather(
    connect: () => AkanSqlClient,
    lockSchema: (alter: () => Promise<void>) => Promise<void>,
    table: string,
  ) {
    const untold = await connect()
      .prepare(
        `SELECT c.reltuples > 0 AS "filled" FROM pg_attribute a JOIN pg_class c ON c.oid = a.attrelid WHERE a.attrelid = to_regclass($1) AND a.attname = 'removedAt' AND NOT COALESCE(a.attoptions @> ARRAY['n_distinct=1'], false)`,
      )
      .get<{ filled: boolean }>(quoteIdent(table));
    if (!untold) return;
    await lockSchema(async () => {
      await connect().execute(`ALTER TABLE ${quoteIdent(table)} ALTER COLUMN "removedAt" SET (n_distinct = 1)`);
    });
    // It takes effect once the column is analyzed, which autovacuum does of a table only after its rows change.
    if (untold.filled) await connect().execute(`ANALYZE ${quoteIdent(table)} ("removedAt")`);
  }
}
