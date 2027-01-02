import type { Database, SQLQueryBindings } from "bun:sqlite";
import { IndexRead } from "./IndexRead";
import { LargeValues } from "./LargeValues";
import { SqliteIndexKey } from "./SqliteIndexKey";
import { SqliteRunLengths } from "./SqliteRunLengths";
import { quoteIdent } from "./values";

/** Runs one short read of the database, once whoever waits for the server's thread has had it. */
export type ReadInTurn = <T>(read: (db: Database) => T) => Promise<T>;

export interface SqliteIndex {
  table: string;
  name: string;
  /** Null for the index SQLite makes for a primary key. */
  definition: string | null;
}

export interface TableFigures {
  table: string;
  rows: number;
  /** Null for a table whose rows are not removed softly. */
  live: number | null;
  indexes: IndexFigures[];
  /** The indexes whose definition `SqliteIndexKey` does not read, and those SQLite does not read by their name. */
  unread: SqliteIndex[];
}

export interface IndexFigures extends SqliteIndex {
  entries: number;
  /** How many entries share a value of the first column, of the first two, and so on; after `removedAt` where that leads. */
  matches: number[];
  /** Of the first column of an index of every row, where the table was sampled. */
  large?: LargeValues;
}

interface KeyedIndex {
  index: SqliteIndex;
  key: SqliteIndexKey;
}

interface Asked {
  /** Conditions, of which the rows that meet them are counted. */
  tests: string[];
  columns: string[];
}

interface TableCount {
  rows: number;
  live: number | null;
  /** By the `WHERE` of an index that holds only some rows. */
  held: Map<string, number>;
  /** Where in the table the probes found rows. */
  places: number[];
  /** What the rows found there have in the first column of each index of every row. */
  leads: Map<string, unknown[]>;
}

/**
 * Counts a table by a sample. SQLite's own `ANALYZE` reads every index from end to end in one statement, on the thread
 * every request runs on, and with an `analysis_limit` it still reads all of an index's pages to count its entries.
 */
export class SqliteSampler {
  /** A table of no more rows is counted whole. */
  static readonly countedRows = 20_000;
  static readonly #probesAtLeast = 512;
  static readonly #probesAtMost = 4096;
  static readonly #hitsEnough = 256;
  static readonly #thorough = { least: SqliteSampler.#probesAtLeast, most: SqliteSampler.#probesAtMost };
  //? Two reads of a table, as it is done every minute.
  static readonly #glance = { least: 64, most: 128 };
  //? Each may be a page of its own to fetch from the disk.
  static readonly #probesAtOnce = 32;
  static readonly #pieceRows = 5000;
  static readonly #piecesAtLeast = 3;
  static readonly #piecesAtMost = 16;
  //? Minus infinity sorts after NULL and before every value. `IS NOT NULL` would read all the empty ones to pass them.
  static readonly #lowest = "-9e999";
  readonly #read: ReadInTurn;

  constructor(read: ReadInTurn) {
    this.#read = read;
  }

  async figuresOf(table: string): Promise<TableFigures> {
    const { keyed, unread, isSoft } = await this.#read((db) => SqliteSampler.#shapeOf(db, table));
    const count = await this.#countOf(
      table,
      isSoft,
      [...new Set(keyed.flatMap(({ key }) => (key.where ? [key.where] : [])))],
      [...new Set(keyed.flatMap((each) => SqliteSampler.#leadOf(each) ?? []))],
    );
    const indexes: IndexFigures[] = [];
    for (const { index, key } of count.rows ? keyed : [])
      try {
        indexes.push({
          ...(await this.#figuresOfIndex(index, key, count)),
          large: SqliteSampler.#largeOf({ index, key }, count),
        });
      } catch (error) {
        if (!IndexRead.isRefused(error)) throw error;
        unread.push(index);
      }
    return { table, rows: count.rows, live: count.live, indexes, unread };
  }

  /** The part of a large table's rows that meets each of `wheres`, by a glance at a few of them. */
  async sharesOf(table: string, wheres: string[]): Promise<number[]> {
    const name = quoteIdent(table);
    const { first, last } = await this.#read((db) => SqliteSampler.#endsOf(db, name));
    const { passed, places } = await this.#probe(
      name,
      { tests: wheres, columns: [] },
      first,
      last - first + 1,
      SqliteSampler.#glance,
    );
    const isTold = places.length * 2 >= SqliteSampler.#glance.least;
    return passed.map((hits) => (isTold ? hits / places.length : 0));
  }

  async #countOf(table: string, isSoft: boolean, wheres: string[], columns: string[]): Promise<TableCount> {
    const name = quoteIdent(table);
    const tests = [...(isSoft ? [`"removedAt" IS NULL`] : []), ...wheres];
    const { isLarge, first, last } = await this.#read((db) => ({
      isLarge: !!SqliteSampler.#values(db, `SELECT 1 FROM ${name} LIMIT 1 OFFSET ${SqliteSampler.countedRows}`).length,
      ...SqliteSampler.#endsOf(db, name),
    }));
    const { rows, passed, places, values } = isLarge
      ? await this.#sample(name, { tests, columns }, first, last - first + 1)
      : { ...(await this.#countWhole(name, tests)), places: [], values: [] };
    const live = isSoft ? (passed[0] ?? 0) : null;
    const held = passed.slice(isSoft ? 1 : 0);
    return {
      rows,
      live,
      held: new Map(wheres.map((where, idx) => [where, held[idx] ?? 0])),
      places,
      leads: new Map(values.map((sampled, idx) => [columns[idx] ?? "", sampled])),
    };
  }

  async #countWhole(name: string, tests: string[]) {
    const counts: number[] = [];
    for (const test of [null, ...tests])
      counts.push(
        await this.#read((db) =>
          Number(SqliteSampler.#values(db, `SELECT count(*) FROM ${name}${test ? ` WHERE ${test}` : ""}`)[0]?.[0]),
        ),
      );
    const [rows = 0, ...passed] = counts;
    return { rows, passed };
  }

  async #sample(name: string, asked: Asked, first: number, span: number) {
    const { passed, places, probes, values } = await this.#probe(name, asked, first, span, SqliteSampler.#thorough);
    const rows = Math.max(SqliteSampler.countedRows, Math.round((places.length / probes) * span));
    const share = rows / Math.max(1, places.length);
    return { rows, passed: passed.map((hits) => Math.round(hits * share)), places, values };
  }

  static #leadOf({ index, key }: KeyedIndex) {
    const isOfEvery = !key.where && !SqliteIndexKey.leadsWithRemoval(index.table, index.definition);
    return isOfEvery && index.definition ? key.columns[0] : undefined;
  }

  static #largeOf(each: KeyedIndex, { leads }: TableCount) {
    const sampled = leads.get(SqliteSampler.#leadOf(each) ?? "");
    return sampled && LargeValues.ofSample(sampled);
  }

  static #endsOf(db: Database, name: string) {
    const [first, last] = ["min", "max"].map((end) =>
      Number(SqliteSampler.#values(db, `SELECT ${end}(rowid) FROM ${name}`)[0]?.[0]),
    );
    return { first, last };
  }

  //? By rowid, which SQLite gives out in a row, a probe is one lookup. The golden ratio spreads them evenly and in step
  //? with no pattern the rows were written in. Rows deleted since leave gaps, which take more probes to find enough rows.
  async #probe(
    name: string,
    { tests, columns }: Asked,
    first: number,
    span: number,
    { least, most }: { least: number; most: number },
  ) {
    const asked = [...tests.map((test) => `(${test}) IS TRUE`), ...columns];
    const sql = `SELECT ${["rowid", ...asked].join(", ")} FROM ${name} WHERE rowid IN (SELECT "value" FROM json_each(?))`;
    const passed = tests.map(() => 0);
    const values = columns.map((): unknown[] => []);
    const places: number[] = [];
    let probes = 0;
    while (probes < least || (places.length < Math.min(least, SqliteSampler.#hitsEnough) && probes < most)) {
      const spread = Array.from(
        { length: SqliteSampler.#probesAtOnce },
        (_, idx) => first + Math.floor((((probes + idx) * 0.618_033_988_75) % 1) * span),
      );
      const hits = await this.#read((db) => SqliteSampler.#values(db, sql, JSON.stringify(spread)));
      for (const [place, ...results] of hits) {
        places.push(Number(place));
        for (const idx of tests.keys()) if (results[idx]) passed[idx] = (passed[idx] ?? 0) + 1;
        for (const [idx, sampled] of values.entries()) sampled.push(results[tests.length + idx]);
      }
      probes += spread.length;
    }
    return { passed, places, probes, values };
  }

  async #figuresOfIndex(index: SqliteIndex, key: SqliteIndexKey, count: TableCount): Promise<IndexFigures> {
    const held = key.where === null ? count.rows : (count.held.get(key.where) ?? 0);
    const isLed = SqliteIndexKey.leadsWithRemoval(index.table, index.definition);
    const live = isLed ? Math.round((held * (count.live ?? 0)) / count.rows) : held;
    const columns = key.columns.slice(isLed ? 1 : 0);
    const order = key.order.slice(isLed ? 1 : 0);
    const runs = new SqliteRunLengths(columns.length);
    const { read, isWhole } = await this.#readPieces(index, key, { columns, order }, isLed, runs, count.places);
    //? Few rows of an index that holds only some are hit by a probe, and none of a rare one.
    const entries = isWhole && !isLed ? read : Math.max(held, read);
    return { ...index, entries, matches: runs.matchesOf(isWhole ? read : Math.max(live, read)) };
  }

  /** Reads pieces of the index from its start on and, in between, from the values some rows of the table have. */
  async #readPieces(
    { table, name }: SqliteIndex,
    { where }: SqliteIndexKey,
    { columns, order }: Pick<SqliteIndexKey, "columns" | "order">,
    isLed: boolean,
    runs: SqliteRunLengths,
    places: number[],
  ) {
    const [lead] = columns;
    if (!lead) return { read: 0, isWhole: false };
    const starts = await this.#valuesAt(table, lead, places.slice(0, SqliteSampler.#piecesAtMost));
    const held = [...(isLed ? [`"removedAt" IS NULL`] : []), ...(where ? [`(${where})`] : [])];
    const list = columns.join(", ");
    let read = 0;
    let passed: unknown;
    for (let pieces = 0; pieces < SqliteSampler.#piecesAtMost; pieces++) {
      if (pieces >= SqliteSampler.#piecesAtLeast && runs.isTold) break;
      const start = pieces % 2 ? starts.pop() : undefined;
      const after = start ?? passed ?? null;
      const isFirst = pieces === 0;
      const wheres = [...held, ...(isFirst ? [] : [`${lead} > ${after === null ? SqliteSampler.#lowest : "?"}`])];
      const piece = await this.#read((db) =>
        SqliteSampler.#values(
          db,
          `SELECT ${list} FROM ${quoteIdent(table)} INDEXED BY ${quoteIdent(name)}${wheres.length ? ` WHERE ${wheres.join(" AND ")}` : ""} ORDER BY ${order.join(", ")} LIMIT ${SqliteSampler.#pieceRows}`,
          ...(isFirst || after === null ? [] : [after as SQLQueryBindings]),
        ),
      );
      const isLast = piece.length < SqliteSampler.#pieceRows;
      runs.add(piece, isLast);
      if (isFirst && isLast) return { read: piece.length, isWhole: true };
      read = Math.max(read, piece.length);
      if (start !== undefined) continue;
      if (isLast) break;
      passed = piece.at(-1)?.[0];
    }
    return { read, isWhole: false };
  }

  async #valuesAt(table: string, column: string, places: number[]): Promise<unknown[]> {
    if (!places.length) return [];
    const rows = await this.#read((db) =>
      SqliteSampler.#values(
        db,
        `SELECT DISTINCT ${column} FROM ${quoteIdent(table)} WHERE rowid IN (SELECT "value" FROM json_each(?))`,
        JSON.stringify(places),
      ),
    );
    return rows.flatMap(([value]) => (value === null || value === undefined ? [] : [value]));
  }

  static #shapeOf(db: Database, table: string) {
    const indexes = SqliteSampler.#values(
      db,
      `SELECT "name", "sql" FROM "sqlite_master" WHERE "type" = 'index' AND "tbl_name" = ?`,
      table,
    ).map(([name, definition]): SqliteIndex => ({
      table,
      name: String(name),
      definition: definition === null ? null : String(definition),
    }));
    const keyed: KeyedIndex[] = [];
    const unread: SqliteIndex[] = [];
    for (const index of indexes) {
      const key = SqliteSampler.#keyOf(db, index);
      if (key) keyed.push({ index, key });
      else unread.push(index);
    }
    const soft = SqliteSampler.#values(db, `SELECT 1 FROM pragma_table_info(?) WHERE "name" = 'removedAt'`, table);
    return { keyed, unread, isSoft: soft.length > 0 };
  }

  static #keyOf(db: Database, { table, name, definition }: SqliteIndex) {
    if (definition) return SqliteIndexKey.of(table, definition);
    const columns = SqliteSampler.#values(db, `SELECT "name" FROM pragma_index_info(?) ORDER BY "seqno"`, name);
    return SqliteIndexKey.ofColumns(columns.map(([column]) => String(column)));
  }

  static #values(db: Database, sql: string, ...params: SQLQueryBindings[]): unknown[][] {
    const statement = db.prepare(sql);
    try {
      return statement.values(...params) as unknown[][];
    } finally {
      statement.finalize();
    }
  }
}
