import { quoteIdent } from "../values";
import { FtsReadAhead } from "./ftsReadAhead";
import { FTS_COLUMNS, FtsTable } from "./ftsTable";
import { DOC_TABLE, type IndexReplacement, type IndexRoom, type LackedRow, type SearchIndexOwner } from "./types";

const REPLACEMENT_META_KEY = "search:next";
const WHOLE = ":whole";

interface FtsReplacementOptions {
  columns: readonly string[];
  tokenizer: string;
  /** How much of an index a byte of text makes at most. */
  bytesPerByte: number;
  /** The SQL function that tells the length of a text. */
  lengthOf: () => string;
}

/**
 * An index filled beside the one that searches read, under a name of its own. That one stays whole meanwhile, for this
 * server and for one of the earlier release that runs on, which is all there is if the update is taken back.
 */
export class FtsReplacement implements IndexReplacement {
  static readonly #window = 5_000;
  static readonly #sampled = 200;
  //* What an index holds of a row beside its text.
  static readonly #rowBytes = 64;
  //* For all else that is written to the disk: a share of the database, half of which has to stay once it is begun.
  static readonly #reserve = { least: 32 * 1024 * 1024, share: 0.05 };
  readonly table: FtsTable;
  readonly #owner: SearchIndexOwner;
  readonly #current: FtsTable;
  readonly #options: FtsReplacementOptions;
  readonly #ahead: FtsReadAhead;

  constructor(owner: SearchIndexOwner, current: FtsTable, options: FtsReplacementOptions) {
    this.#owner = owner;
    this.#current = current;
    this.#options = options;
    this.#ahead = new FtsReadAhead(owner, current.name);
    this.table = new FtsTable(owner, `${current.name}_next`, `${DOC_TABLE}_next`);
  }

  /** How long the text of a row of the mirror is. */
  get rowSize() {
    return FTS_COLUMNS.map((column) => `${this.#options.lengthOf()}(${quoteIdent(column)})`).join(" + ");
  }

  async isOpen() {
    return (await this.table.columns()).length > 0;
  }

  async begunFor(hash: string) {
    const mark = await this.#owner.getMeta(REPLACEMENT_META_KEY);
    return mark?.startsWith(hash) && (await this.isOpen()) ? mark.replace(WHOLE, "") : null;
  }

  async noteWhole(begun: string) {
    //? Not over the mark of one that a start with another setting began meanwhile.
    await this.#owner
      .getConnection()
      .execute(`UPDATE "_akan_meta" SET "value" = ? WHERE "key" = ? AND "value" = ?`, [
        `${begun}${WHOLE}`,
        REPLACEMENT_META_KEY,
        begun,
      ]);
  }

  async wholeFor(hash: string) {
    const mark = await this.#owner.getMeta(REPLACEMENT_META_KEY);
    const begun = mark?.endsWith(WHOLE) ? await this.begunFor(hash) : null;
    for (let after = 0; begun;) {
      const rest = await this.lacking(after, 1);
      if (!rest) return begun;
      if (rest.rows.length) return null;
      after = rest.upTo;
    }
    return null;
  }

  async oversize() {
    const [size, most] = [await this.#ahead.size(), FtsReadAhead.mostBytes];
    return size > most ? { table: this.#current.name, size, most } : null;
  }

  async readAhead(onStep: (ms: number) => Promise<boolean>) {
    await this.#ahead.run(onStep);
  }

  /** Goes on with the one an earlier start left for the same `hash`, or begins it where there is room. */
  async open(hash: string): Promise<IndexRoom> {
    //? The fill writes every row for its scope, which the index in place does not hold: it would write each one anew.
    const columns = await this.#current.columns();
    await this.#current.dropTriggers();
    await this.#current.createTriggers({ columns, isFilling: true, isNarrow: true });
    const isBegun = !!(await this.begunFor(hash));
    if (!isBegun) await this.drop();
    const room = { needed: isBegun ? 0 : await this.#neededBytes(), ...(await this.#disk()) };
    if (!isBegun && !FtsReplacement.isEnough(room)) return room;
    if (!isBegun) {
      await this.table.create(this.#options.columns, this.#options.tokenizer);
      await this.#owner.setMeta(REPLACEMENT_META_KEY, `${hash}:${crypto.randomUUID()}`);
    }
    await this.table.createTriggers({ isFilling: true });
    return room;
  }

  static isEnough({ needed, reserved, free, spare }: IndexRoom) {
    return Math.max(0, needed - spare) + reserved <= free;
  }

  async isCramped() {
    const { reserved, free } = await this.#disk();
    return free < reserved / 2;
  }

  //? A disk that does not tell stops nothing: a write it refuses as full is what gives the room back then.
  async #disk() {
    const told = await this.#owner.disk?.();
    const { free, held, spare } = told ?? { free: Number.POSITIVE_INFINITY, held: 0, spare: 0 };
    const { least, share } = FtsReplacement.#reserve;
    return { free, spare, reserved: Math.max(least, held * share) };
  }

  /** Told by rows spread over the whole mirror; adding all of them up reads the file from end to end. */
  async #neededBytes() {
    const last = await this.#lastRow();
    const count = Math.min(last, FtsReplacement.#sampled);
    //* Steps of the golden ratio: even ones would meet every row of a kind that comes back at the same pace.
    const spread = Array.from({ length: count }, (_, idx) => 1 + Math.floor((((idx + 1) * 0.618034) % 1) * last));
    const bytes = FTS_COLUMNS.map((column) => `length(CAST(${quoteIdent(column)} AS BLOB))`).join(" + ");
    const sample = await this.#owner
      .getConnection()
      .prepare(
        `SELECT total(${bytes} + ${FtsReplacement.#rowBytes}) AS "size" FROM ${quoteIdent(DOC_TABLE)}
         WHERE "fid" IN (SELECT "value" FROM json_each(?))`,
      )
      .get<{ size: number }>(JSON.stringify(spread));
    return ((Number(sample?.size) * last) / Math.max(1, count)) * this.#options.bytesPerByte;
  }

  async #lastRow() {
    const conn = this.#owner.getConnection();
    const last = await conn.prepare(`SELECT max("fid") AS "fid" FROM ${quoteIdent(DOC_TABLE)}`).get<{ fid: number }>();
    return Number(last?.fid ?? 0);
  }

  async drop() {
    if (!(await this.isOpen())) return;
    await this.table.drop();
    await this.#forget();
  }

  async lacking(after: number, limit: number) {
    const conn = this.#owner.getConnection();
    if (after >= (await this.#lastRow())) return null;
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
    await this.table.rename(this.#current.name);
    await this.#current.createTriggers();
    await this.#current.noteTriggers();
    await this.#forget();
  }

  async #forget() {
    await this.#owner.getConnection().execute(`DELETE FROM "_akan_meta" WHERE "key" = ?`, [REPLACEMENT_META_KEY]);
  }
}
