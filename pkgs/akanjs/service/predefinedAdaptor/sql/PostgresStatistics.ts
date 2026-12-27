import { BulkWrites } from "./BulkWrites";
import type { DocumentDatabaseOwner } from "./types";
import { quoteIdent } from "./values";

type StatisticsOwner = Pick<DocumentDatabaseOwner, "getConnection" | "afterCommit"> &
  Required<Pick<DocumentDatabaseOwner, "lockSchema" | "transaction">>;

interface PostgresStatisticsOptions {
  owner: StatisticsOwner;
  onFailed: (table: string, error: unknown) => void;
}

interface TableState {
  untold: boolean;
  filled: boolean;
  uncounted: boolean;
}

//? A removed row's `removedAt` is nearly its own, so Postgres expects thousands of groups in a sort led by the column
//? where the live rows are one. It then takes any index led by it for nearly sorted, the smallest first, and sorts
//? every live row for one page. Told one distinct value, it reads the index that holds the rest of the sort.
export class PostgresStatistics {
  //? Autovacuum gives way after a second. A manual `VACUUM` or an index being built does not, and may take hours.
  static readonly #lockWaitMs = 5000;
  readonly #owner: StatisticsOwner;
  readonly #onFailed: PostgresStatisticsOptions["onFailed"];

  constructor({ owner, onFailed }: PostgresStatisticsOptions) {
    this.#owner = owner;
    this.#onFailed = onFailed;
  }

  /**
   * Postgres knows nothing of an indexed expression before an `ANALYZE`, and autovacuum runs none on a table that a new
   * index alone changed: it waits until a tenth of the rows were written.
   */
  async indexesBuilt(table: string) {
    const state = await this.#owner
      .getConnection()
      .prepare(
        `SELECT NOT COALESCE(a.attoptions @> ARRAY['n_distinct=1'], false) AS "untold", c.reltuples > 0 AS "filled",
          EXISTS (
            SELECT 1 FROM pg_index i JOIN pg_class x ON x.oid = i.indexrelid
            WHERE i.indrelid = c.oid AND i.indisvalid AND i.indexprs IS NOT NULL
              AND x.reltuples >= GREATEST(${BulkWrites.rowsAtLeast}, c.reltuples / 1000)
              AND NOT EXISTS (SELECT 1 FROM pg_stats s WHERE s.schemaname = x.relnamespace::regnamespace::name AND s.tablename = x.relname)
          ) AS "uncounted"
        FROM pg_attribute a JOIN pg_class c ON c.oid = a.attrelid WHERE a.attrelid = to_regclass($1) AND a.attname = 'removedAt'`,
      )
      .get<TableState>(quoteIdent(table));
    if (state?.untold)
      await this.#owner.lockSchema(async () => {
        await this.#owner
          .getConnection()
          .execute(`ALTER TABLE ${quoteIdent(table)} ALTER COLUMN "removedAt" SET (n_distinct = 1)`);
      });
    // It takes effect once the column is analyzed.
    if (state?.uncounted) await this.count(table);
    else if (state?.untold && state.filled) await this.count(table, "removedAt");
  }

  async count(table: string, column?: string) {
    const analyze = `ANALYZE ${quoteIdent(table)}${column ? ` (${quoteIdent(column)})` : ""}`;
    await this.patiently(table, async () => {
      await this.#owner.getConnection().execute(analyze);
    });
  }

  /** Runs `analyze` in a transaction of its own: in the caller's, the table would stay locked until that one ends. */
  async patiently(table: string, analyze: () => Promise<void>) {
    await this.#owner.afterCommit(async () => {
      try {
        await this.#owner.transaction(async () => {
          await this.#owner.getConnection().execute(`SET LOCAL lock_timeout = ${PostgresStatistics.#lockWaitMs}`);
          await analyze();
        });
      } catch (error) {
        this.#onFailed(table, error);
      }
    });
  }
}
