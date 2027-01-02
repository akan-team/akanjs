import type { Database } from "bun:sqlite";
import { LargeValues } from "./LargeValues";
import { SqliteIndexKey } from "./SqliteIndexKey";
import { type ReadInTurn, type SqliteIndex, SqliteSampler, type TableFigures } from "./SqliteSampler";
import { quoteIdent } from "./values";

interface IndexStatistics extends SqliteIndex {
  stat: string;
}

export interface ToldIndex {
  /** How many rows the index holds, and how many share a value of its first column, of its first two, and so on. */
  numbers: readonly number[];
  /** Null where nothing was written of them. */
  large: LargeValues | null;
}

/** An index with a condition that was counted while most rows of a large table were in it. */
export interface FullIndex extends IndexStatistics {
  where: string;
  tableRows: number;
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
  static readonly #assumed = / assumed$/;
  //? What is told of an empty table: enough rows that a walk over all of them looks as dear as it becomes when it fills.
  static readonly #assumedRows = 10_000;
  //? What SQLite itself expects of a value it knows nothing about.
  static readonly #assumedMatches = 10;
  //? Sorting fewer for one page costs about two milliseconds at most, whatever index was taken.
  static readonly #filledRows = 1000;
  //? Measured: told that a table holds eight rows or fewer, SQLite reads all of it again for each match of a search, and
  //? goes on so for up to a minute after an import filled it. So one of a few rows is told of as an empty one is.
  static readonly #fewRows = 10;
  static readonly #countedEntries = 1000;
  static readonly #grownTimes = 10;
  //? Measured: a count through an index gets dearer than one through the table at 14 % of its rows or later. So an index
  //? is full again at a tenth. It has emptied at a quarter of that, lest one that goes up and down is told of each minute.
  static readonly #emptiedPart = 40;
  static readonly #refilledTimes = 4;
  //? Measured: a page through an index with a condition is quicker with 30 % of the rows in it, and with half of them
  //? as often slower, when they are all sorted where a walk along the sort's own index would soon have met enough.
  static readonly #crowdedShare = 0.4;
  //? A glance errs by a tenth, and one that takes 40 % for more has the whole table counted for nothing.
  static readonly #crowdedAtAGlance = 0.6;
  //? What was counted, beside what is told until the index fills again. SQLite skips it like the mark.
  static readonly #emptied = /^[\d ]+ counted=([\d,]+)/;
  static readonly #numbers = /^\d+(?: \d+)*/;
  static readonly #sign = quoteIdent("_akan_counted");
  readonly #liveShares = new Map<string, number>();
  readonly #told = new Map<string, Map<string, ToldIndex>>();
  readonly #crowded = new Map<string, Set<string>>();
  readonly #lastRows = new Map<string, number>();
  #recalledAt = -1;

  /** The part of `table`'s rows that is live, or undefined before it was counted. */
  liveShareOf(table: string) {
    return this.#liveShares.get(table);
  }

  /** What was told of each of `table`'s indexes, by what follows the name in its statement. */
  toldOf(table: string): ReadonlyMap<string, ToldIndex> | undefined {
    return this.#told.get(table);
  }

  /** The conditions of `table`'s indexes that more than two fifths of its rows met when they were counted. */
  crowdedOf(table: string): ReadonlySet<string> | undefined {
    return this.#crowded.get(table);
  }

  /** The conditions of a large table's indexes that no more than two fifths of its rows met when they were counted. */
  scarceOf(db: Database): Map<string, string[]> {
    const told = SqliteStatistics.#read(db).filter(({ stat }) => SqliteStatistics.#isCounted(stat));
    const tables = SqliteStatistics.#rowsOf(told);
    const scarce = new Map<string, string[]>();
    for (const { table, stat, definition } of told) {
      const rows = tables.get(table) ?? 0;
      const where = SqliteIndexKey.of(table, definition ?? "")?.where;
      if (!where || rows < SqliteStatistics.#filledRows * SqliteStatistics.#grownTimes) continue;
      if (Number.parseInt(stat, 10) > SqliteStatistics.#crowdedShare * rows) continue;
      scarce.set(table, [...(scarce.get(table) ?? []), where]);
    }
    return scarce;
  }

  static isCrowdedAtAGlance(share: number) {
    return share > SqliteStatistics.#crowdedAtAGlance;
  }

  static #isCounted(stat: string) {
    return !SqliteStatistics.#emptied.test(stat) && !SqliteStatistics.#assumed.test(stat);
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
    const keyed = new Set(SqliteStatistics.#keyedOf(db));
    const counted = new Set([...indexed, ...keyed]);
    if (Bun.semver.order(version, "3.46.0") < 0) return [...counted];
    const told = SqliteStatistics.#read(db);
    const unmarked = told.filter(
      (index) => SqliteStatistics.#leadsWithRemoval(index) && !SqliteStatistics.#isMarked(index),
    );
    const sizes = SqliteStatistics.#rowsOf(told.filter(({ stat }) => !SqliteStatistics.#assumed.test(stat)));
    const scant = [...sizes].flatMap(([table, rows]) =>
      rows < SqliteStatistics.#fewRows && !keyed.has(table) ? [table] : [],
    );
    const due = SqliteStatistics.#all<{ optimize: string }>(db, "PRAGMA optimize = 0x10003").map(({ optimize }) =>
      optimize.replace(/^ANALYZE "main"\."(.*)"$/, "$1").replaceAll('""', '"'),
    );
    return [...new Set([...unmarked.map(({ table }) => table), ...scant, ...due])].filter(
      (name) => counted.has(name) && (sizes.has(name) || keyed.has(name) || !SqliteStatistics.#holdsFew(db, name)),
    );
  }

  /** Counts `tables` in short reads, between which `read` lets others go first; `write` takes what comes of it. */
  async gather(tables: string[], read: ReadInTurn): Promise<GatheredStatistics> {
    const keyed = await read((db) => new Set(SqliteStatistics.#keyedOf(db)));
    const sampler = new SqliteSampler(read);
    const figures: TableFigures[] = [];
    for (const table of tables) if (!keyed.has(table)) figures.push(await sampler.figuresOf(table));
    const unread = figures.flatMap((table) =>
      table.rows >= SqliteStatistics.#fewRows
        ? table.unread.flatMap((index) => (SqliteStatistics.#leadsWithRemoval(index) ? [] : [index.name]))
        : [],
    );
    return { tables: figures, counted: [...tables.filter((table) => keyed.has(table)), ...unread] };
  }

  write(db: Database, { tables, counted }: GatheredStatistics) {
    this.#publish(db, () => {
      if (!SqliteStatistics.#exists(db)) db.run("ANALYZE sqlite_schema");
      const names = SqliteStatistics.#all<{ name: string }>(db, `SELECT "name" FROM "sqlite_master"`);
      const kept = new Set(names.map(({ name }) => name));
      for (const figures of tables) SqliteStatistics.#tell(db, figures, kept);
      //? With this limit it reads the pages of one narrow index and a few of its entries.
      db.run(`PRAGMA analysis_limit = ${SqliteStatistics.#countedEntries}`);
      for (const name of counted) if (kept.has(name)) db.run(`ANALYZE ${quoteIdent(name)}`);
    });
  }

  #publish(db: Database, tell: () => void) {
    db.transaction(() => {
      tell();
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

  /** Reads back what is known of the rows of each table, as an earlier start may have counted them. */
  recall(db: Database) {
    this.#recalledAt = SqliteStatistics.#versionOf(db);
    this.#liveShares.clear();
    this.#crowded.clear();
    this.#told.clear();
    const told = SqliteStatistics.#read(db);
    const tables = SqliteStatistics.#rowsOf(told);
    for (const { table, stat, definition } of told) {
      const share = SqliteStatistics.#mark.exec(stat)?.[2];
      if (share !== undefined) this.#liveShares.set(table, Number(share) / 100);
      const numbers = SqliteStatistics.#numbers.exec(stat)?.[0].split(" ").map(Number);
      if (definition && numbers)
        this.#told.set(
          table,
          (this.#told.get(table) ?? new Map()).set(SqliteIndexKey.writtenOf(table, definition), {
            numbers,
            large: LargeValues.ofRecord(stat),
          }),
        );
      const least = SqliteStatistics.#crowdedShare * (tables.get(table) ?? 0);
      const where = SqliteIndexKey.of(table, definition ?? "")?.where;
      if (!where || !SqliteStatistics.#isCounted(stat) || Number.parseInt(stat, 10) <= least) continue;
      this.#crowded.set(table, (this.#crowded.get(table) ?? new Set()).add(where));
    }
  }

  //? Another process may drop an index while its table is counted. SQLite would take what is told of it for the table.
  static #tell(db: Database, { table, rows, live, indexes, unread }: TableFigures, kept: ReadonlySet<string>) {
    db.run(`DELETE FROM "sqlite_stat1" WHERE "tbl" = ?`, [table]);
    if (rows < SqliteStatistics.#fewRows) {
      for (const index of [...indexes, ...unread])
        if (kept.has(index.name) && SqliteStatistics.#leadsWithRemoval(index)) SqliteStatistics.#assumeOf(db, index);
      return;
    }
    const page = SqliteStatistics.#pageCost(live ?? rows);
    //? Of the columns it is told nothing of, SQLite expects what it does without statistics.
    const removals = unread.flatMap((index) =>
      SqliteStatistics.#leadsWithRemoval(index) ? [{ ...index, entries: rows, matches: [], large: undefined }] : [],
    );
    for (const index of [...indexes, ...removals]) {
      const { name, entries, matches, large } = index;
      if (!kept.has(name)) continue;
      const stat = SqliteStatistics.#leadsWithRemoval(index)
        ? `${entries} ${[page, ...matches.map((shared) => Math.min(page, shared))].join(" ")} share=${Math.round((100 * (live ?? 0)) / rows)}`
        : [entries, ...matches, ...(large ? [large.record] : [])].join(" ");
      db.run(`INSERT INTO "sqlite_stat1" ("tbl", "idx", "stat") VALUES (?, ?, ?)`, [table, name, stat]);
    }
  }

  /** The sampled tables whose large values no one wrote down, as an earlier release counted them. */
  unrecordedOf(db: Database): string[] {
    const told = SqliteStatistics.#read(db).filter(({ stat }) => SqliteStatistics.#isCounted(stat));
    const tables = SqliteStatistics.#rowsOf(told);
    const keyed = new Set(SqliteStatistics.#keyedOf(db));
    const unrecorded = told.filter((index) => {
      const { table, stat, definition } = index;
      if (keyed.has(table) || (tables.get(table) ?? 0) <= SqliteSampler.countedRows) return false;
      if (SqliteStatistics.#leadsWithRemoval(index) || LargeValues.ofRecord(stat)) return false;
      return SqliteIndexKey.of(table, definition ?? "")?.where === null;
    });
    return [...new Set(unrecorded.map(({ table }) => table))];
  }

  /** Whether a `table` of many rows has an index with none, a new one: SQLite expects ten rows of it, whatever is asked. */
  isMissing(db: Database, table: string): boolean {
    const known = new Set(
      SqliteStatistics.#read(db, table).flatMap(({ name, stat }) =>
        SqliteStatistics.#assumed.test(stat) ? [] : [name],
      ),
    );
    if (SqliteStatistics.#holdsFew(db, table)) return false;
    return SqliteStatistics.#all<{ name: string }>(
      db,
      `SELECT "name" FROM "sqlite_master" WHERE "type" = 'index' AND "tbl_name" = ?`,
      table,
    ).some(({ name }) => !known.has(name));
  }

  /** The tables told of while they held few rows or none that are filled by now. */
  filledOf(db: Database): string[] {
    const assumed = SqliteStatistics.#read(db).filter(({ stat }) => SqliteStatistics.#assumed.test(stat));
    return [...new Set(assumed.map(({ table }) => table))].filter((table) =>
      SqliteStatistics.#holds(db, table, SqliteStatistics.#filledRows),
    );
  }

  static #holds(db: Database, table: string, rows: number) {
    return SqliteStatistics.#all(db, `SELECT 1 FROM ${quoteIdent(table)} LIMIT 1 OFFSET ${rows - 1}`).length > 0;
  }

  static #holdsFew(db: Database, table: string) {
    return !SqliteStatistics.#holds(db, table, SqliteStatistics.#fewRows);
  }

  fullOf(db: Database): FullIndex[] {
    const told = SqliteStatistics.#read(db).filter(({ stat }) => !SqliteStatistics.#assumed.test(stat));
    const tables = SqliteStatistics.#rowsOf(told);
    return told.flatMap((index) => {
      const tableRows = tables.get(index.table) ?? 0;
      const [counted = ""] = SqliteStatistics.#emptied.exec(index.stat)?.slice(1) ?? [index.stat];
      if (tableRows < SqliteStatistics.#filledRows * SqliteStatistics.#grownTimes) return [];
      if (Number.parseInt(counted, 10) * 2 <= tableRows) return [];
      const where = SqliteIndexKey.of(index.table, index.definition ?? "")?.where;
      return where ? [{ ...index, where, tableRows }] : [];
    });
  }

  /** Whether few rows are left in an index, as in that of a queue once it is worked off, or many are again. */
  hasTurned(db: Database, { table, name, stat, where, tableRows }: FullIndex): boolean {
    const isEmptied = SqliteStatistics.#emptied.test(stat);
    const few = Math.max(SqliteStatistics.#filledRows, Math.round(tableRows / SqliteStatistics.#emptiedPart));
    const least = few * (isEmptied ? SqliteStatistics.#refilledTimes : 1);
    const entries = `SELECT 1 FROM ${quoteIdent(table)} INDEXED BY ${quoteIdent(name)} WHERE ${where}`;
    const isReached = SqliteStatistics.#all(db, `${entries} LIMIT 1 OFFSET ${least - 1}`).length > 0;
    return isReached === isEmptied;
  }

  //? SQLite passes an index of nearly the whole table over and counts in the table. Told how few rows are left, it takes
  //? every search through another index for no dearer than passing those few, and may walk one of the whole table for a
  //? row a third index leads to. Half the table is what it takes an index with a condition for by itself: it then counts
  //? in that index, and goes on with everything else as before.
  retell(db: Database, turned: FullIndex[]) {
    this.#publish(db, () => {
      for (const { table, name, stat, tableRows } of turned) {
        const [emptied, counted] = SqliteStatistics.#emptied.exec(stat) ?? [];
        const [numbers = ""] = SqliteStatistics.#numbers.exec(stat) ?? [];
        const halved = numbers.split(" ").map((shared) => Math.min(Math.round(tableRows / 2), Number(shared)));
        const now = counted
          ? stat.replace(emptied ?? "", counted.replaceAll(",", " "))
          : stat.replace(numbers, `${halved.join(" ")} counted=${numbers.replaceAll(" ", ",")}`);
        db.run(`UPDATE "sqlite_stat1" SET "stat" = ? WHERE "tbl" = ? AND "idx" = ? AND "stat" = ?`, [
          now,
          table,
          name,
          stat,
        ]);
      }
    });
  }

  static #rowsOf(told: IndexStatistics[]) {
    const tables = new Map<string, number>();
    for (const { table, stat } of told)
      tables.set(table, Math.max(tables.get(table) ?? 0, Number.parseInt(stat, 10) || 0));
    return tables;
  }

  /**
   * The tables that hold ten times the rows they were counted with, where SQLite itself would count again. The place of
   * the last row stands for their number: it is found without reading the others, and only rows deleted for good part
   * the two, so a table that lost many is counted once for nothing.
   */
  grownOf(db: Database): string[] {
    const keyed = new Set(SqliteStatistics.#keyedOf(db));
    const counted = SqliteStatistics.#rowsOf(
      SqliteStatistics.#read(db).filter(
        ({ table, stat }) => !keyed.has(table) && !SqliteStatistics.#assumed.test(stat),
      ),
    );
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
   * The indexes that lead with `removedAt` on the tables of few rows, or on `table` alone, which nothing was told of. One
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
    const scant = new Set(
      [...new Set(indexes.map((index) => index.table))].filter((name) => SqliteStatistics.#holdsFew(db, name)),
    );
    return indexes.filter((index) => scant.has(index.table));
  }

  assume(db: Database, indexes: SqliteIndex[]) {
    if (!indexes.length) return;
    db.transaction(() => {
      if (!SqliteStatistics.#exists(db)) db.run("ANALYZE sqlite_schema");
      for (const index of indexes) SqliteStatistics.#assumeOf(db, index);
      db.run("ANALYZE sqlite_schema");
    })();
  }

  static #assumeOf(db: Database, { table, name, definition }: SqliteIndex) {
    const rows = SqliteStatistics.#assumedRows;
    const columns = SqliteIndexKey.of(table, definition ?? "")?.columns ?? [];
    const matches = columns.slice(1).map(() => SqliteStatistics.#assumedMatches);
    const stat = `${rows} ${[SqliteStatistics.#pageCost(rows), ...matches].join(" ")} assumed`;
    db.run(`INSERT INTO "sqlite_stat1" ("tbl", "idx", "stat") VALUES (?, ?, ?)`, [table, name, stat]);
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
