import type { RawDocumentTable } from "./RawDocumentTable";
import type { AkanSqlClient, SqlDialect } from "./types";
import { arrayLiteral, quoteIdent, storableDoc } from "./values";

/** A stored row as it is to be, or one to delete. */
export type RawRowWrite =
  | { id: string; _doc: Record<string, unknown>; removedAt: number | null }
  | { id: string; _doc: null };

type StoredWrite = Exclude<RawRowWrite, { _doc: null }>;

/** Many rows of one table written at once, where the database answers a statement a row slower than one for them all. */
export class RawRowWrites {
  //* Postgres takes no value past 1 GB, and rows of a few megabytes each would come near it.
  static readonly maxChars = 8_000_000;
  readonly #raw: RawDocumentTable;
  readonly #connection: () => AkanSqlClient;
  readonly #dialect: SqlDialect;

  constructor(raw: RawDocumentTable, connection: () => AkanSqlClient, dialect: SqlDialect) {
    this.#raw = raw;
    this.#connection = connection;
    this.#dialect = dialect;
  }

  /** `fields`: what the writes change, as roots of `_doc` or `removedAt`. A row written twice ends as its last write. */
  async write(writes: RawRowWrite[], fields: ReadonlySet<string>) {
    if (this.#dialect.name !== "postgres" || writes.length < 2 || (await this.#dependsOnOrder(fields)))
      return await this.#oneByOne(writes);
    const last = [...new Map(writes.map((write) => [write.id, write])).values()];
    await this.#delete(last.filter((write) => write._doc === null).map(({ id }) => id));
    let docs: string[] = [];
    let rows: StoredWrite[] = [];
    let chars = 0;
    for (const row of last) {
      if (row._doc === null) continue;
      const doc = storableDoc(row._doc, this.#raw.name);
      if (rows.length && chars + doc.length > RawRowWrites.maxChars) {
        await this.#update(rows, docs);
        [docs, rows, chars] = [[], [], 0];
      }
      rows.push(row);
      docs.push(doc);
      chars += doc.length;
    }
    if (rows.length) await this.#update(rows, docs);
  }

  async #oneByOne(writes: RawRowWrite[]) {
    for (const row of writes) {
      if (row._doc === null) await this.#raw.delete(row.id);
      else await this.#raw.write(row.id, row);
    }
  }

  async #update(rows: StoredWrite[], docs: string[]) {
    await this.#connection()
      .prepare(
        `UPDATE ${quoteIdent(this.#raw.name)} AS "stored" SET "_doc" = "next"."_doc"::jsonb, "removedAt" = "next"."removedAt" FROM unnest(?::text[], ?::text[], ?::bigint[]) AS "next"("id", "_doc", "removedAt") WHERE "stored"."id" = "next"."id"`,
      )
      .run(
        arrayLiteral(rows.map(({ id }) => id)),
        arrayLiteral(docs),
        arrayLiteral(rows.map(({ removedAt }) => (removedAt === null ? null : String(removedAt)))),
      );
  }

  async #delete(ids: string[]) {
    if (!ids.length) return;
    await this.#connection()
      .prepare(`DELETE FROM ${quoteIdent(this.#raw.name)} WHERE "id" = ANY(?::text[])`)
      .run(arrayLiteral(ids));
  }

  //? A unique index is checked row by row in an order Postgres chooses: a row given the value the next one gives up is
  //? refused in one order and stored in the other.
  async #dependsOnOrder(fields: ReadonlySet<string>) {
    const { sql, params } = this.#dialect.indexesOf(this.#raw.name);
    const indexes = await this.#connection()
      .prepare(sql)
      .all<{ definition: string; unique: unknown }>(...params);
    return indexes.some(({ unique, definition }) => unique && [...fields].some((field) => definition.includes(field)));
  }
}
