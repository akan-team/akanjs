import type { DocumentDatabaseOwner, SqlDialect, SqlFrag } from "./types";
import { quoteIdent } from "./values";

interface IdLooksOptions {
  owner: DocumentDatabaseOwner;
  table: string;
  dialect: SqlDialect;
}

interface Conditions {
  /** Reads the matches the shortest way. */
  look: SqlFrag;
  /** The same condition, which no index is chosen for. */
  tested: SqlFrag;
  /** Whether `look` goes through the side table of a list field. */
  isNarrow: boolean;
}

/** Finds the ids of a filter's rows, each once: an update may leave its rows in the filter. */
export class IdLooks {
  //? Without an index each look of a purge passes the whole table, so one look serves many batches.
  static readonly foundRows = 10_000;
  //? Measured on SQLite, which holds the loop meanwhile: 10,000 rows are passed in 11 ms, 50,000 in 70.
  static readonly #passedRows = 10_000;
  readonly #owner: DocumentDatabaseOwner;
  readonly #table: string;
  readonly #isSqlite: boolean;

  constructor({ owner, table, dialect }: IdLooksOptions) {
    this.#owner = owner;
    this.#table = quoteIdent(table);
    this.#isSqlite = dialect.name === "sqlite";
  }

  async *through({ look, tested, isNarrow }: Conditions): AsyncGenerator<string[]> {
    const few = this.#isSqlite ? await this.#fewOf(look, isNarrow) : null;
    if (few) yield few;
    else yield* this.#isSqlite ? this.#alongIds(tested) : this.#inOrder(look);
  }

  /** Every match, where an index narrows the filter and there are not more than one look holds. */
  async #fewOf({ sql, params }: SqlFrag, isNarrow: boolean) {
    const statement = `SELECT "id" FROM ${this.#table} WHERE ${sql} LIMIT ${IdLooks.foundRows}`;
    if (!isNarrow && !(await this.#owner.narrowsByIndex?.(statement))) return null;
    const ids = await this.#idsOf(statement, params);
    return ids.length < IdLooks.foundRows ? ids : null;
  }

  async *#inOrder({ sql, params }: SqlFrag) {
    const statement = `SELECT "id" FROM ${this.#table} WHERE (${sql}) AND "id" > ? ORDER BY "id" LIMIT ${IdLooks.foundRows}`;
    for (let ids = await this.#idsOf(statement, [...params, ""]); ids.length;) {
      yield ids;
      if (ids.length < IdLooks.foundRows) return;
      ids = await this.#idsOf(statement, [...params, ids[ids.length - 1]]);
    }
  }

  //? SQLite's planner sorts every match again for each look `#inOrder` takes: 44 s for 450,000 of a million rows, which
  //? this walk passes in 1.5.
  async *#alongIds({ sql, params }: SqlFrag) {
    const rows = `SELECT "id" FROM ${this.#table} WHERE "id" > ?`;
    for (let from = ""; ;) {
      const [to] = await this.#idsOf(`${rows} ORDER BY "id" LIMIT 1 OFFSET ${IdLooks.#passedRows - 1}`, [from]);
      const until = to === undefined ? { sql: "", params: [] } : { sql: ` AND "id" <= ?`, params: [to] };
      yield await this.#idsOf(`${rows}${until.sql} AND ${sql} ORDER BY "id"`, [from, ...until.params, ...params]);
      if (to === undefined) return;
      from = to;
    }
  }

  async #idsOf(sql: string, params: unknown[]) {
    const rows = await this.#owner
      .getConnection()
      .prepare(sql)
      .all<{ id: string }>(...params);
    return rows.map(({ id }) => id);
  }
}
