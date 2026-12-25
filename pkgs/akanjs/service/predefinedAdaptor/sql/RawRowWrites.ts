import type { AkanSqlClient, SqlDialect } from "./types";
import { arrayLiteral, quoteIdent } from "./values";

/** A stored row as it is to be, `doc` as the JSON to store, or `null` for one to delete. */
export interface RawRowWrite {
  id: string;
  doc: string | null;
  removedAt: number | null;
}

/** Many rows of one table at once, where a statement for each is mostly the way there and back. */
export class RawRowWrites {
  //* Larger rows gain nothing: a megabyte takes far longer than its way there, and twice as long out of an array.
  static readonly maxChars = 1_000_000;
  readonly #table: string;
  readonly #connection: () => AkanSqlClient;
  readonly #dialect: SqlDialect;

  constructor(table: string, connection: () => AkanSqlClient, dialect: SqlDialect) {
    this.#table = table;
    this.#connection = connection;
    this.#dialect = dialect;
  }

  /** How long the stored `_doc` of each row is; a row that is gone is not in it. */
  async sizesOf(ids: string[]) {
    const [size, those, bound] =
      this.#dialect.name === "postgres"
        ? [`octet_length("_doc"::text)`, `= ANY(?::text[])`, arrayLiteral(ids)]
        : [`length("_doc")`, `IN (SELECT "value" FROM json_each(?))`, JSON.stringify(ids)];
    const rows = await this.#connection()
      .prepare(`SELECT "id", ${size} AS "size" FROM ${quoteIdent(this.#table)} WHERE "id" ${those}`)
      .all<{ id: string; size: number | string }>(bound);
    return new Map(rows.map(({ id, size }) => [id, Number(size)]));
  }

  /**
   * Of Postgres alone. `fields`: what the writes change, as roots of `_doc` or `removedAt`. A row written twice ends as
   * its last write.
   */
  async write(writes: RawRowWrite[], fields: ReadonlySet<string>) {
    if (await this.#dependsOnOrder(fields)) {
      for (const row of writes) await this.#send([row]);
      return;
    }
    await this.#send([...new Map(writes.map((row) => [row.id, row])).values()]);
  }

  async #send(writes: RawRowWrite[]) {
    const gone = writes.filter(({ doc }) => doc === null);
    const rows = writes.filter(({ doc }) => doc !== null);
    if (gone.length)
      await this.#connection()
        .prepare(`DELETE FROM ${quoteIdent(this.#table)} WHERE "id" = ANY(?::text[])`)
        .run(arrayLiteral(gone.map(({ id }) => id)));
    if (rows.length)
      await this.#connection()
        .prepare(
          `UPDATE ${quoteIdent(this.#table)} AS "stored" SET "_doc" = "next"."_doc"::jsonb, "removedAt" = "next"."removedAt" FROM unnest(?::text[], ?::text[], ?::bigint[]) AS "next"("id", "_doc", "removedAt") WHERE "stored"."id" = "next"."id"`,
        )
        .run(
          arrayLiteral(rows.map(({ id }) => id)),
          arrayLiteral(rows.map(({ doc }) => doc)),
          arrayLiteral(rows.map(({ removedAt }) => (removedAt === null ? null : String(removedAt)))),
        );
  }

  //? A unique index is checked row by row in an order Postgres chooses: a row given the value the next one gives up is
  //? refused in one order and stored in the other.
  async #dependsOnOrder(fields: ReadonlySet<string>) {
    const { sql, params } = this.#dialect.indexesOf(this.#table);
    const indexes = await this.#connection()
      .prepare(sql)
      .all<{ definition: string; unique: unknown }>(...params);
    return indexes.some(({ unique, definition }) => unique && [...fields].some((field) => definition.includes(field)));
  }
}
