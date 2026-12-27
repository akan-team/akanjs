import { type Database, SQLiteError, type SQLQueryBindings } from "bun:sqlite";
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
  /** How many of the live entries have no value in the first of those columns, null where nothing tells. */
  empty: number | null;
}

interface KeyedIndex {
  index: SqliteIndex;
  key: SqliteIndexKey;
}

interface TableCount {
  rows: number;
  live: number | null;
  /** By the `WHERE` of an index that holds only some rows. */
  held: Map<string, number>;
  /** By the condition for an empty first column, of a table counted by a sample. */
  empty: Map<string, number>;
  /** Where in the table the probes found rows. */
  places: number[];
}

/**
 * Counts a table by a sample. SQLite's own `ANALYZE` reads every index from end to end in one statement, on the thread
 * every request runs on, and with an `analysis_limit` it still reads all of an index's pages to count its entries.
 */
export class SqliteSampler {
  /** A table of no more rows is counted whole. */
  static readonly #countedRows = 20_000;
  /** Of the entries with an empty first column, no more are passed to tell their number: about a millisecond. */
  static readonly emptiesPassed = 20_000;
  static readonly #probesAtLeast = 512;
  static readonly #probesAtMost = 4096;
  static readonly #hitsEnough = 256;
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
      new Map(keyed.flatMap(({ index, key }) => (key.where ? [[key.where, index.name] as const] : []))),
      [...new Set(keyed.flatMap(({ index, key }) => SqliteSampler.#emptyOf(index, key) ?? []))],
    );
    const indexes: IndexFigures[] = [];
    if (count.rows) for (const { index, key } of keyed) indexes.push(await this.#figuresOfIndex(index, key, count));
    return { table, rows: count.rows, live: count.live, indexes, unread };
  }

  /** `holders` names an index that holds only some rows by its `WHERE`. */
  async #countOf(table: string, isSoft: boolean, holders: Map<string, string>, empties: string[]): Promise<TableCount> {
    const name = quoteIdent(table);
    const wheres = [...holders.keys()];
    const tests = [...(isSoft ? [`"removedAt" IS NULL`] : []), ...wheres];
    const { isLarge, first, last } = await this.#read((db) => ({
      isLarge: !!SqliteSampler.#values(db, `SELECT 1 FROM ${name} LIMIT 1 OFFSET ${SqliteSampler.#countedRows}`).length,
      first: Number(SqliteSampler.#values(db, `SELECT min(rowid) FROM ${name}`)[0]?.[0]),
      last: Number(SqliteSampler.#values(db, `SELECT max(rowid) FROM ${name}`)[0]?.[0]),
    }));
    const { rows, passed, places } = isLarge
      ? await this.#probe(name, [...tests, ...empties], first, last - first + 1)
      : { ...(await this.#countWhole(name, tests, holders)), places: [] };
    const live = isSoft ? (passed[0] ?? 0) : null;
    const held = passed.slice(isSoft ? 1 : 0);
    const empty = passed.slice(tests.length);
    return {
      rows,
      live,
      held: new Map(wheres.map((where, idx) => [where, held[idx] ?? 0])),
      empty: new Map(empty.map((hits, idx) => [empties[idx] ?? "", hits])),
      places,
    };
  }

  //? SQLite left to choose may take another index and read every row of the table to test it.
  async #countWhole(name: string, tests: string[], holders: Map<string, string>) {
    const counts: number[] = [];
    for (const test of [null, ...tests]) {
      const holder = test === null ? undefined : holders.get(test);
      const rows = `${name}${holder ? ` INDEXED BY ${quoteIdent(holder)}` : ""}${test ? ` WHERE ${test}` : ""}`;
      counts.push(await this.#read((db) => Number(SqliteSampler.#values(db, `SELECT count(*) FROM ${rows}`)[0]?.[0])));
    }
    const [rows = 0, ...passed] = counts;
    return { rows, passed };
  }

  //? By rowid, which SQLite gives out in a row, a probe is one lookup. The golden ratio spreads them evenly and in step
  //? with no pattern the rows were written in. Rows deleted since leave gaps, which take more probes to find enough rows.
  async #probe(name: string, tests: string[], first: number, span: number) {
    const sql = `SELECT rowid${tests.map((test) => `, (${test}) IS TRUE`).join("")} FROM ${name} WHERE rowid IN (SELECT "value" FROM json_each(?))`;
    const passed = tests.map(() => 0);
    const places: number[] = [];
    let probes = 0;
    while (
      probes < SqliteSampler.#probesAtLeast ||
      (places.length < SqliteSampler.#hitsEnough && probes < SqliteSampler.#probesAtMost)
    ) {
      const asked = Array.from(
        { length: SqliteSampler.#probesAtOnce },
        (_, idx) => first + Math.floor((((probes + idx) * 0.618_033_988_75) % 1) * span),
      );
      const hits = await this.#read((db) => SqliteSampler.#values(db, sql, JSON.stringify(asked)));
      for (const [place, ...results] of hits) {
        places.push(Number(place));
        for (const [idx, result] of results.entries()) if (result) passed[idx] = (passed[idx] ?? 0) + 1;
      }
      probes += asked.length;
    }
    const rows = Math.max(SqliteSampler.#countedRows, Math.round((places.length / probes) * span));
    const share = rows / Math.max(1, places.length);
    return { rows, passed: passed.map((hits) => Math.round(hits * share)), places };
  }

  async #figuresOfIndex(index: SqliteIndex, key: SqliteIndexKey, count: TableCount): Promise<IndexFigures> {
    const held = key.where === null ? count.rows : (count.held.get(key.where) ?? 0);
    const isLed = SqliteIndexKey.leadsWithRemoval(index.table, index.definition);
    const live = isLed ? Math.round((held * (count.live ?? 0)) / count.rows) : held;
    const columns = key.columns.slice(isLed ? 1 : 0);
    const order = key.order.slice(isLed ? 1 : 0);
    const runs = new SqliteRunLengths(columns.length);
    const { read, isWhole, led } = await this.#readPieces(index, key, { columns, order }, isLed, runs, count.places);
    //? Few rows of an index that holds only some are hit by a probe, and none of a rare one.
    const entries = isWhole && !isLed ? read : Math.max(held, read);
    const matches = runs.matchesOf(isWhole ? read : Math.max(live, read));
    return { ...index, entries, matches, empty: led ?? (await this.#emptyIn(index, key, count)) };
  }

  /** How many entries begin with an empty column, where those go on past the first piece. */
  async #emptyIn(index: SqliteIndex, key: SqliteIndexKey, { empty, places }: TableCount): Promise<number | null> {
    const condition = SqliteSampler.#emptyOf(index, key);
    if (!condition) return null;
    const entries = `SELECT 1 FROM ${quoteIdent(index.table)} INDEXED BY ${quoteIdent(index.name)} WHERE ${condition}`;
    const sql = `SELECT count(*) FROM (${entries} LIMIT ${SqliteSampler.emptiesPassed})`;
    const passed = Number((await this.#read((db) => SqliteSampler.#values(db, sql)))[0]?.[0]);
    if (passed < SqliteSampler.emptiesPassed || !places.length) return passed;
    return Math.max(passed, empty.get(condition) ?? 0);
  }

  static #emptyOf({ table, definition }: SqliteIndex, { columns, where }: SqliteIndexKey): string | null {
    const isLed = SqliteIndexKey.leadsWithRemoval(table, definition);
    return SqliteSampler.emptyOf({ columns: columns.slice(isLed ? 1 : 0), isLed, where });
  }

  /** What the entries of an index with an empty first column have in common, `columns` without a leading `removedAt`. */
  static emptyOf({
    columns: [lead],
    isLed,
    where,
  }: Pick<SqliteIndexKey, "columns" | "where"> & { isLed: boolean }): string | null {
    if (!lead) return null;
    return [...(isLed ? [`"removedAt" IS NULL`] : []), ...(where ? [`(${where})`] : []), `${lead} IS NULL`].join(
      " AND ",
    );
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
    if (!lead) return { read: 0, isWhole: false, led: 0 };
    const starts = await this.#valuesAt(table, lead, places.slice(0, SqliteSampler.#piecesAtMost));
    const held = [...(isLed ? [`"removedAt" IS NULL`] : []), ...(where ? [`(${where})`] : [])];
    const list = columns.join(", ");
    let read = 0;
    let led: number | null = null;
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
      if (isFirst) {
        const valued = piece.findIndex(([value]) => value !== null);
        led = valued < 0 ? (isLast ? piece.length : null) : valued;
        if (isLast) return { read: piece.length, isWhole: true, led };
      }
      read = Math.max(read, piece.length);
      if (start !== undefined) continue;
      if (isLast) break;
      passed = piece.at(-1)?.[0];
    }
    return { read, isWhole: false, led };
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
      if (key && SqliteSampler.#isReadable(db, index, key)) keyed.push({ index, key });
      else unread.push(index);
    }
    const soft = SqliteSampler.#values(db, `SELECT 1 FROM pragma_table_info(?) WHERE "name" = 'removedAt'`, table);
    return { keyed, unread, isSoft: soft.length > 0 };
  }

  //? SQLite leaves out a condition that always holds, as `IS NOT NULL` of a column that is never empty, and then finds
  //? nothing in the statement that would allow the index.
  static #isReadable(db: Database, { table, name }: SqliteIndex, { where }: SqliteIndexKey) {
    if (where === null) return true;
    try {
      db.prepare(`SELECT 1 FROM ${quoteIdent(table)} INDEXED BY ${quoteIdent(name)} WHERE ${where}`).finalize();
      return true;
    } catch (error) {
      if (error instanceof SQLiteError) return false;
      throw error;
    }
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
