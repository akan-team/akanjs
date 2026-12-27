import type { Database } from "bun:sqlite";
import { SqliteIndexKey } from "./SqliteIndexKey";
import { type ReadInTurn, type SqliteIndex, SqliteSampler, type TableFigures } from "./SqliteSampler";
import { quoteIdent } from "./values";

interface IndexStatistics extends SqliteIndex {
  stat: string;
}

/** What was counted of an index whose rows an equality or an emptiness of its first columns leads to. */
export interface CountedIndex {
  name: string;
  /** Without `removedAt` where that leads, each with its direction in `order`. */
  columns: string[];
  order: string[];
  isLed: boolean;
  where: string | null;
  /** The rows a read of it can come to, live ones alone where it is led by `removedAt`. */
  rows: number;
  /** How many of them have no value in the first column. */
  empty: number;
  /** How many share a value of the first column, of the first two, and so on. */
  matches: number[];
  /** The same as SQLite was told. */
  told: number[];
  /** What SQLite was told that a read of all of it comes to, less than it does. */
  walk: number;
}

export interface GatheredStatistics {
  tables: TableFigures[];
  /**
   * What SQLite counts itself: a table without a rowid, which no probe finds a row in by its place, such as the one that
   * holds a list field's elements, and an index someone wrote by hand.
   */
  counted: string[];
}

//? `sqlite_stat1` holds averages: one NULL shared by every live row and a removal time of its own on each removed one
//? come out as a handful of rows for `"removedAt" IS NULL`, or as every row where none was removed. Told a handful,
//? SQLite walks a sort over the whole table sooner than it reads a selective filter; told every row, it reads the
//? table and sorts it for the newest one, since it prices a page as if it were read to the end. So the figure is the
//? one a page costs: past sqrt(page * live) matches, walking the sort reads fewer rows than sorting the matches does.
export class SqliteStatistics {
  static readonly intervalKey = "sqliteStatistics";
  static readonly intervalMs = 60_000;
  static readonly #pageRows = 20;
  //? What SQLite prices a sorted row at, in read ones, which is where a filter and a walk come out even.
  static readonly #sortedRowCost = 2.6;
  //? SQLite skips an argument it does not know after the numbers, so the mark travels with the row it describes. An
  //? earlier release wrote `live=`: what it told of an uneven index was wrong, so its rows are counted once more.
  static readonly #mark = /^(.*) share=(\d+)$/;
  //? Before the share, which 4.0.3 looks for at the end: it leaves such a row as it is, and one of its own lacks these.
  static readonly #counted = /^([\d ]+) each=(\d+) empty=(\d+)/;
  static readonly #assumed = / assumed$/;
  //? What is told of an empty table: enough rows that a walk over all of them looks as dear as it becomes when it fills.
  static readonly #assumedRows = 10_000;
  //? What SQLite itself expects of a value it knows nothing about.
  static readonly #assumedMatches = 10;
  //? Sorting fewer for one page costs about two milliseconds at most, whatever index was taken.
  static readonly #filledRows = 1000;
  static readonly #countedEntries = 1000;
  static readonly #grownTimes = 10;
  //? `EmptyFields` passes a field over for four times the rows of another read, which are too few by then.
  static readonly #shrunkTimes = 4;
  static readonly #sign = quoteIdent("_akan_counted");
  readonly #liveShares = new Map<string, number>();
  readonly #indexes = new Map<string, CountedIndex[]>();
  readonly #lastRows = new Map<string, number>();
  #recalledAt = -1;

  /** The part of `table`'s rows that is live, or undefined before it was counted. */
  liveShareOf(table: string) {
    return this.#liveShares.get(table);
  }

  /** The indexes of `table` that were counted, none before it was. */
  indexesOf(table: string): readonly CountedIndex[] {
    return this.#indexes.get(table) ?? [];
  }

  /** Every index that was counted, with its table. */
  get counted(): [table: string, index: CountedIndex][] {
    return [...this.#indexes].flatMap(([table, indexes]) =>
      indexes.map((index): [string, CountedIndex] => [table, index]),
    );
  }

  /**
   * The tables whose statistics are missing or of another size than they are by now. SQLite says which without reading
   * them. Bun on macOS runs the system's SQLite, and before 3.46 (macOS 15 has 3.43) that names none: all are due.
   */
  dueOf(db: Database): string[] {
    const [{ version }] = SqliteStatistics.#all<{ version: string }>(db, "SELECT sqlite_version() AS version");
    const indexed = SqliteStatistics.#all<{ name: string }>(
      db,
      `SELECT DISTINCT "tbl_name" AS "name" FROM "sqlite_master" WHERE "type" = 'index'`,
    ).map(({ name }) => name);
    const counted = new Set([...indexed, ...SqliteStatistics.#keyedOf(db)]);
    if (Bun.semver.order(version, "3.46.0") < 0) return [...counted];
    const unmarked = SqliteStatistics.#read(db).filter(
      (index) => SqliteStatistics.#leadsWithRemoval(index) && !SqliteStatistics.#isMarked(index),
    );
    const due = SqliteStatistics.#all<{ optimize: string }>(db, "PRAGMA optimize = 0x10003").map(({ optimize }) =>
      optimize.replace(/^ANALYZE "main"\."(.*)"$/, "$1").replaceAll('""', '"'),
    );
    return [...new Set([...unmarked.map(({ table }) => table), ...due])].filter((name) => counted.has(name));
  }

  /** Counts `tables` in short reads, between which `read` lets others go first; `write` takes what comes of it. */
  async gather(tables: string[], read: ReadInTurn): Promise<GatheredStatistics> {
    const keyed = await read((db) => new Set(SqliteStatistics.#keyedOf(db)));
    const sampler = new SqliteSampler(read);
    const figures: TableFigures[] = [];
    for (const table of tables) if (!keyed.has(table)) figures.push(await sampler.figuresOf(table));
    const unread = figures.flatMap((table) =>
      table.rows
        ? table.unread.flatMap((index) => (SqliteStatistics.#leadsWithRemoval(index) ? [] : [index.name]))
        : [],
    );
    return { tables: figures, counted: [...tables.filter((table) => keyed.has(table)), ...unread] };
  }

  write(db: Database, { tables, counted }: GatheredStatistics) {
    db.transaction(() => {
      if (!SqliteStatistics.#exists(db)) db.run("ANALYZE sqlite_schema");
      for (const figures of tables) SqliteStatistics.#tell(db, figures);
      //? With this limit it reads the pages of one narrow index and a few of its entries.
      db.run(`PRAGMA analysis_limit = ${SqliteStatistics.#countedEntries}`);
      for (const name of counted)
        if (SqliteStatistics.#all(db, `SELECT 1 FROM "sqlite_master" WHERE "name" = ?`, name).length)
          db.run(`ANALYZE ${quoteIdent(name)}`);
      db.run("ANALYZE sqlite_schema");
      //? Every other connection goes on with what it read at its start until the schema changes.
      db.run(`CREATE TABLE ${SqliteStatistics.#sign} ("x")`);
      db.run(`DROP TABLE ${SqliteStatistics.#sign}`);
    })();
    this.recall(db);
  }

  /** Whether another process may have told of a table since `recall`. */
  isBehind(db: Database) {
    return SqliteStatistics.#versionOf(db) !== this.#recalledAt;
  }

  /** Reads back what an earlier start or another process counted. */
  recall(db: Database) {
    this.#recalledAt = SqliteStatistics.#versionOf(db);
    this.#liveShares.clear();
    this.#indexes.clear();
    for (const index of SqliteStatistics.#read(db)) {
      const share = SqliteStatistics.#mark.exec(index.stat)?.[2];
      if (share !== undefined) this.#liveShares.set(index.table, Number(share) / 100);
      const counted = SqliteStatistics.#countedOf(index, Number(share ?? 100) / 100);
      if (counted) this.#indexes.set(index.table, [...(this.#indexes.get(index.table) ?? []), counted]);
    }
  }

  static #countedOf(index: IndexStatistics, share: number): CountedIndex | null {
    const [, numbers = "", each, empty] = SqliteStatistics.#counted.exec(index.stat) ?? [];
    const key = each === undefined ? null : SqliteIndexKey.of(index.table, index.definition ?? "");
    if (!key) return null;
    const isLed = SqliteStatistics.#leadsWithRemoval(index);
    const from = isLed ? 1 : 0;
    const [entries = 0, ...told] = numbers.split(" ").map(Number);
    const most = isLed ? (told[0] ?? 0) : Number.POSITIVE_INFINITY;
    return {
      name: index.name,
      columns: key.columns.slice(from),
      order: key.order.slice(from),
      isLed,
      where: key.where,
      rows: isLed ? Math.round(entries * share) : entries,
      empty: Number(empty),
      matches: told.slice(from).map((shared) => (shared < most ? shared : Number(each))),
      told: told.slice(from),
      walk: isLed ? most : entries,
    };
  }

  static #tell(db: Database, { table, rows, live, indexes, unread }: TableFigures) {
    const held = SqliteStatistics.#all<Pick<SqliteIndex, "name" | "definition">>(
      db,
      `SELECT "name", "sql" AS "definition" FROM "sqlite_master" WHERE "type" = 'index' AND "tbl_name" = ?`,
      table,
    );
    const known = new Map([...indexes, ...unread].map(({ name, definition }) => [name, definition]));
    const counted = new Set(held.flatMap(({ name, definition }) => (known.get(name) === definition ? [name] : [])));
    //? Another server may have filled the table or built an index since the count began, and told of it.
    if (!rows && held.length && SqliteStatistics.#all(db, `SELECT 1 FROM ${quoteIdent(table)} LIMIT 1`).length) return;
    if (!rows) return SqliteStatistics.#keep(db, table);
    const kept = held.flatMap(({ name }) => (counted.has(name) ? [] : [name]));
    db.run(
      `DELETE FROM "sqlite_stat1" WHERE "tbl" = ? AND ("idx" IS NULL OR "idx" NOT IN (SELECT "value" FROM json_each(?)))`,
      [table, JSON.stringify(kept)],
    );
    const page = SqliteStatistics.#pageCost(live ?? rows);
    //? Of the columns it is told nothing of, SQLite expects what it does without statistics.
    const removals = unread.flatMap((index) =>
      SqliteStatistics.#leadsWithRemoval(index) ? [{ ...index, entries: rows, matches: [], empty: 0 }] : [],
    );
    for (const index of [...indexes, ...removals].filter(({ name }) => counted.has(name))) {
      const { name, entries, matches, empty } = index;
      const lead = index.definition && empty !== null ? ` each=${matches[0] ?? 0} empty=${empty}` : "";
      const stat = SqliteStatistics.#leadsWithRemoval(index)
        ? `${entries} ${[page, ...matches.map((shared) => Math.min(page, shared))].join(" ")}${lead} share=${Math.round((100 * (live ?? 0)) / rows)}`
        : `${entries} ${matches.join(" ")}${lead}`;
      db.run(`INSERT INTO "sqlite_stat1" ("tbl", "idx", "stat") VALUES (?, ?, ?)`, [table, name, stat]);
    }
  }

  /** An empty table goes on with its last numbers, as assumed ones, so that it is counted once it is filled again. */
  static #keep(db: Database, table: string) {
    for (const { name, stat } of SqliteStatistics.#read(db, table)) {
      const [numbers] = /^\d+(?: \d+)*/.exec(stat) ?? [];
      if (numbers)
        db.run(`UPDATE "sqlite_stat1" SET "stat" = ? WHERE "tbl" = ? AND "idx" IS ?`, [
          `${numbers} assumed`,
          table,
          name,
        ]);
    }
  }

  /** Whether a filled `table` has an index with none, a new one: SQLite expects ten rows of it, whatever is asked. */
  isMissing(db: Database, table: string): boolean {
    const known = new Set(
      SqliteStatistics.#read(db, table).flatMap(({ name, stat }) =>
        SqliteStatistics.#assumed.test(stat) ? [] : [name],
      ),
    );
    return SqliteStatistics.#all<{ name: string }>(
      db,
      `SELECT "name" FROM "sqlite_master" WHERE "type" = 'index' AND "tbl_name" = ? AND EXISTS (SELECT 1 FROM ${quoteIdent(table)})`,
      table,
    ).some(({ name }) => !known.has(name));
  }

  /** The tables told of while they were empty that hold rows by now. */
  filledOf(db: Database): string[] {
    const assumed = SqliteStatistics.#read(db).filter(({ stat }) => SqliteStatistics.#assumed.test(stat));
    return [...new Set(assumed.map(({ table }) => table))].filter((table) => {
      const reached = `SELECT 1 FROM ${quoteIdent(table)} LIMIT 1 OFFSET ${SqliteStatistics.#filledRows - 1}`;
      return SqliteStatistics.#all(db, reached).length > 0;
    });
  }

  /**
   * Whether an index holds far fewer entries with an empty first column than were counted, as that of a queue does once
   * it is worked off, or far more. The size of the table would not tell.
   */
  hasMoved(db: Database, table: string, index: CountedIndex): boolean {
    const condition = SqliteSampler.emptyOf(index);
    if (!condition) return false;
    const isMany = index.empty >= SqliteStatistics.#filledRows;
    const least = isMany
      ? Math.min(SqliteSampler.emptiesPassed, Math.floor(index.empty / SqliteStatistics.#shrunkTimes))
      : Math.max(SqliteStatistics.#filledRows, index.empty * SqliteStatistics.#grownTimes);
    const reached = `SELECT 1 FROM ${quoteIdent(table)} INDEXED BY ${quoteIdent(index.name)} WHERE ${condition} LIMIT 1 OFFSET ${least - 1}`;
    return isMany !== SqliteStatistics.#all(db, reached).length > 0;
  }

  /** The tables 4.0.3 counted, which never looked at the rows that leave a field empty. */
  halfCountedOf(db: Database): string[] {
    const half = SqliteStatistics.#read(db).filter(
      ({ stat }) => SqliteStatistics.#mark.test(stat) && !SqliteStatistics.#counted.test(stat),
    );
    return [...new Set(half.map(({ table }) => table))];
  }

  /**
   * The tables that hold ten times the rows they were counted with, where SQLite itself would count again. The place of
   * the last row stands for their number: it is found without reading the others, and only rows deleted for good part
   * the two, so a table that lost many is counted once for nothing.
   */
  grownOf(db: Database): string[] {
    const keyed = new Set(SqliteStatistics.#keyedOf(db));
    const counted = new Map<string, number>();
    for (const { table, stat } of SqliteStatistics.#read(db))
      if (!keyed.has(table) && !SqliteStatistics.#assumed.test(stat))
        counted.set(table, Math.max(counted.get(table) ?? 0, Number.parseInt(stat, 10) || 0));
    return [...counted].flatMap(([table, rows]) => {
      const sql = `SELECT max(rowid) AS "last" FROM ${quoteIdent(table)}`;
      const last = SqliteStatistics.#all<{ last: number | null }>(db, sql).at(0)?.last ?? 0;
      const before = Math.max(rows, this.#lastRows.get(table) ?? 0);
      if (last < SqliteStatistics.#filledRows || last < SqliteStatistics.#grownTimes * before) return [];
      this.#lastRows.set(table, last);
      return [table];
    });
  }

  /**
   * The indexes that lead with `removedAt` on the empty tables, or on `table` alone, which nothing was told of. A table
   * filled since the boot has no statistics until the next ones are gathered, and SQLite then takes `"removedAt" IS NULL`
   * for ten rows and reads every tenant's through the index of the sort.
   */
  untoldOf(db: Database, table?: string): SqliteIndex[] {
    const told = new Set(SqliteStatistics.#read(db, table).map(({ name }) => name));
    const indexes = SqliteStatistics.#all<SqliteIndex>(
      db,
      `SELECT "tbl_name" AS "table", "name", "sql" AS "definition" FROM "sqlite_master" WHERE "type" = 'index'${table ? ` AND "tbl_name" = ?` : ""}`,
      ...(table ? [table] : []),
    ).filter((index) => !told.has(index.name) && SqliteStatistics.#leadsWithRemoval(index));
    const empty = new Set(
      [...new Set(indexes.map((index) => index.table))].filter(
        (name) => !SqliteStatistics.#all(db, `SELECT 1 FROM ${quoteIdent(name)} LIMIT 1`).length,
      ),
    );
    return indexes.filter((index) => empty.has(index.table));
  }

  assume(db: Database, indexes: SqliteIndex[]) {
    if (!indexes.length) return;
    const rows = SqliteStatistics.#assumedRows;
    db.transaction(() => {
      if (!SqliteStatistics.#exists(db)) db.run("ANALYZE sqlite_schema");
      for (const { table, name, definition } of indexes) {
        const columns = SqliteIndexKey.of(table, definition ?? "")?.columns ?? [];
        const matches = columns.slice(1).map(() => SqliteStatistics.#assumedMatches);
        const stat = `${rows} ${[SqliteStatistics.#pageCost(rows), ...matches].join(" ")} assumed`;
        db.run(`INSERT INTO "sqlite_stat1" ("tbl", "idx", "stat") VALUES (?, ?, ?)`, [table, name, stat]);
      }
      db.run("ANALYZE sqlite_schema");
    })();
  }

  static #pageCost(live: number) {
    const even = Math.ceil(SqliteStatistics.#sortedRowCost * Math.sqrt(SqliteStatistics.#pageRows * live));
    return Math.max(1, Math.min(live, even));
  }

  static #leadsWithRemoval({ table, definition }: SqliteIndex) {
    return SqliteIndexKey.leadsWithRemoval(table, definition);
  }

  static #isMarked({ stat }: IndexStatistics) {
    return SqliteStatistics.#mark.test(stat) || SqliteStatistics.#assumed.test(stat);
  }

  static #keyedOf(db: Database): string[] {
    return SqliteStatistics.#all<{ name: string }>(
      db,
      `SELECT "name" FROM pragma_table_list WHERE "schema" = 'main' AND "wr" = 1`,
    ).map(({ name }) => name);
  }

  static #versionOf(db: Database) {
    return SqliteStatistics.#all<{ schema_version: number }>(db, "PRAGMA schema_version")[0].schema_version;
  }

  static #exists(db: Database) {
    return SqliteStatistics.#all(db, "SELECT 1 FROM pragma_table_info('sqlite_stat1')").length > 0;
  }

  static #read(db: Database, table?: string): IndexStatistics[] {
    if (!SqliteStatistics.#exists(db)) return [];
    //? Without the definitions, which SQLite finds only by reading those of every table.
    if (table)
      return SqliteStatistics.#all<IndexStatistics>(
        db,
        `SELECT "tbl" AS "table", "idx" AS "name", "stat", NULL AS "definition" FROM "sqlite_stat1" WHERE "tbl" = ?`,
        table,
      );
    return SqliteStatistics.#all<IndexStatistics>(
      db,
      `SELECT s."tbl" AS "table", s."idx" AS "name", s."stat" AS "stat", m."sql" AS "definition"
       FROM "sqlite_stat1" s JOIN "sqlite_master" m ON m."type" = 'index' AND m."name" = s."idx"${table ? ` WHERE s."tbl" = ?` : ""}`,
      ...(table ? [table] : []),
    );
  }

  static #all<Row>(db: Database, sql: string, ...params: string[]): Row[] {
    const statement = db.prepare(sql);
    try {
      return statement.all(...params) as Row[];
    } finally {
      statement.finalize();
    }
  }
}
