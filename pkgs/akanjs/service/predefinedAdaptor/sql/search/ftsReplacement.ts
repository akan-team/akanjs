import { quoteIdent } from "../values";
import { FTS_COLUMNS, FtsTable } from "./ftsTable";
import { DOC_TABLE, type IndexReplacement, type LackedRow, type SearchIndexOwner } from "./types";

const REPLACEMENT_META_KEY = "search:next";

interface FtsReplacementOptions {
  columns: readonly string[];
  tokenizer: string;
  /** The SQL function that tells the length of a text. */
  lengthOf: () => string;
}

/**
 * An index filled beside the one that searches read, under a name of its own. That one stays whole meanwhile, for this
 * server and for one of the earlier release that runs on, which is all there is if the update is taken back.
 */
export class FtsReplacement implements IndexReplacement {
  static readonly #window = 5_000;
  readonly table: FtsTable;
  readonly #owner: SearchIndexOwner;
  readonly #current: FtsTable;
  readonly #options: FtsReplacementOptions;

  constructor(owner: SearchIndexOwner, current: FtsTable, options: FtsReplacementOptions) {
    this.#owner = owner;
    this.#current = current;
    this.#options = options;
    this.table = new FtsTable(owner, `${current.name}_next`, `${DOC_TABLE}_next`);
  }

  /** How long the text of a row of the mirror is. */
  get rowSize() {
    return FTS_COLUMNS.map((column) => `${this.#options.lengthOf()}(${quoteIdent(column)})`).join(" + ");
  }

  async isOpen() {
    return (await this.table.columns()).length > 0;
  }

  /** Goes on with the one an earlier start left for the same `hash`, or begins it; returns whether it began. */
  async open(hash: string) {
    const isBegun = (await this.#owner.getMeta(REPLACEMENT_META_KEY)) === hash && (await this.isOpen());
    if (!isBegun) {
      await this.drop();
      await this.table.create(this.#options.columns, this.#options.tokenizer);
      await this.#owner.setMeta(REPLACEMENT_META_KEY, hash);
    }
    await this.table.createTriggers({ isFilling: true });
    //? The fill writes every row for its scope, which the index in place does not hold: it would write each one anew.
    const columns = await this.#current.columns();
    await this.#current.dropTriggers();
    await this.#current.createTriggers({ columns, isFilling: true, isNarrow: true });
    return !isBegun;
  }

  async drop() {
    if (!(await this.isOpen())) return;
    await this.table.drop();
    await this.#forget();
  }

  async lacking(after: number, limit: number) {
    const conn = this.#owner.getConnection();
    const last = await conn.prepare(`SELECT max("fid") AS "fid" FROM ${quoteIdent(DOC_TABLE)}`).get<{ fid: number }>();
    if (after >= Number(last?.fid ?? 0)) return null;
    const upTo = after + FtsReplacement.#window;
    const rows = await conn
      .prepare(
        `SELECT "fid", ${this.rowSize} AS "size" FROM ${quoteIdent(DOC_TABLE)}
         WHERE "fid" > ? AND "fid" <= ? AND NOT ${this.table.isIndexed(quoteIdent(DOC_TABLE))} ORDER BY "fid" LIMIT ${limit}`,
      )
      .all<LackedRow>(after, upTo);
    return { rows, upTo: rows.length < limit ? upTo : rows[rows.length - 1].fid };
  }

  async copy(from: number, to: number) {
    await this.table.index(`"fid" BETWEEN ? AND ?`, [from, to]);
  }

  async takePlace() {
    await this.table.dropTriggers();
    await this.#current.drop();
    await this.#owner
      .getConnection()
      .execute(`ALTER TABLE ${quoteIdent(this.table.name)} RENAME TO ${quoteIdent(this.#current.name)}`);
    await this.#current.createTriggers();
    await this.#current.noteTriggers();
    await this.#forget();
  }

  async #forget() {
    await this.#owner.getConnection().execute(`DELETE FROM "_akan_meta" WHERE "key" = ?`, [REPLACEMENT_META_KEY]);
  }
}
