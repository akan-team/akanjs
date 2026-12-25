import type { Database } from "bun:sqlite";
import { quoteIdent } from "./values";

interface SqliteIndex {
  table: string;
  name: string;
  /** Null for the index SQLite makes for a primary key. */
  definition: string | null;
}

interface IndexStatistics extends SqliteIndex {
  stat: string;
}

interface IndexKey {
  columns: string[];
  where: string | null;
}

//? `sqlite_stat1` holds averages: one NULL shared by every live row and a removal time of its own on each removed one
//? come out as a handful of rows for `"removedAt" IS NULL`, or as every row where none was removed. Told a handful,
//? SQLite walks a sort over the whole table sooner than it reads a selective filter; told every row, it reads the
//? table and sorts it for the newest one, since it prices a page as if it were read to the end. So the figure is the
//? one a page costs: past sqrt(page * live) matches, walking the sort reads fewer rows than sorting the matches does.
export class SqliteStatistics {
  static readonly #pageRows = 20;
  //? What SQLite prices a sorted row at, in read ones, which is where a filter and a walk come out even.
  static readonly #sortedRowCost = 2.6;
  static readonly #sampledRows = 5000;
  //? SQLite skips an argument it does not know after the numbers, so the mark travels with the row it describes.
  static readonly #mark = /^(.*) live=(\d+)$/;
  static readonly #assumed = / assumed$/;
  //? What is told of an empty table: enough rows that a walk over all of them looks as dear as it becomes when it fills.
  static readonly #assumedRows = 10_000;
  //? What SQLite itself expects of a value it knows nothing about.
  static readonly #assumedMatches = 10;
  //? Sorting fewer for one page costs about two milliseconds at most, whatever index was taken.
  static readonly #filledRows = 1000;
  readonly #liveShares = new Map<string, number>();

  /** The part of `table`'s rows that is live, or undefined before it was counted. */
  liveShareOf(table: string) {
    return this.#liveShares.get(table);
  }

  refresh(db: Database) {
    db.run(SqliteStatistics.#optimizeOf(db));
    this.#correct(db);
    this.assume(db, this.untoldOf(db));
  }

  /** The indexes of a filled `table` with none, a new one among them: SQLite expects ten rows of each, whatever is asked. */
  missingOf(db: Database, table: string): string[] {
    const known = new Set(
      SqliteStatistics.#read(db, table).flatMap(({ name, stat }) =>
        SqliteStatistics.#assumed.test(stat) ? [] : [name],
      ),
    );
    return SqliteStatistics.#all<{ name: string }>(
      db,
      `SELECT "name" FROM "sqlite_master" WHERE "type" = 'index' AND "tbl_name" = ? AND EXISTS (SELECT 1 FROM ${quoteIdent(table)})`,
      table,
    ).flatMap(({ name }) => (known.has(name) ? [] : [name]));
  }

  /** The indexes of the tables told of while they were empty that hold rows by now. */
  filledOf(db: Database): string[] {
    const assumed = SqliteStatistics.#read(db).filter(({ stat }) => SqliteStatistics.#assumed.test(stat));
    return [...new Set(assumed.map(({ table }) => table))].flatMap((table) => {
      const reached = `SELECT 1 FROM ${quoteIdent(table)} LIMIT 1 OFFSET ${SqliteStatistics.#filledRows - 1}`;
      return SqliteStatistics.#all(db, reached).length ? this.missingOf(db, table) : [];
    });
  }

  gather(db: Database, indexes: string[]) {
    for (const name of indexes) db.run(`ANALYZE ${quoteIdent(name)}`);
    this.#correct(db);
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
        const { columns } = SqliteStatistics.#keyOf(table, definition ?? "");
        const matches = columns.slice(1).map(() => SqliteStatistics.#assumedMatches);
        const stat = `${rows} ${[SqliteStatistics.#pageCost(rows), ...matches].join(" ")} assumed`;
        db.run(`INSERT INTO "sqlite_stat1" ("tbl", "idx", "stat") VALUES (?, ?, ?)`, [table, name, stat]);
      }
      db.run("ANALYZE sqlite_schema");
    })();
  }

  //? 0x10000 weighs every table; no `analysis_limit`, as a sample sees only null `removedAt` and rates it selective.
  //? Bun on macOS runs the system's SQLite: before 3.46 (macOS 15 has 3.43) the flag means nothing, so all is analyzed.
  static #optimizeOf(db: Database) {
    const [{ version }] = SqliteStatistics.#all<{ version: string }>(db, "SELECT sqlite_version() AS version");
    return Bun.semver.order(version, "3.46.0") < 0 ? "ANALYZE" : "PRAGMA optimize = 0x10002";
  }

  #correct(db: Database) {
    const all = SqliteStatistics.#read(db);
    const raw = Map.groupBy(
      all.filter(
        (index) =>
          SqliteStatistics.#leadsWithRemoval(index) &&
          !SqliteStatistics.#mark.test(index.stat) &&
          !SqliteStatistics.#assumed.test(index.stat),
      ),
      ({ table }) => table,
    );
    if (raw.size)
      db.transaction(() => {
        for (const [table, indexes] of raw) SqliteStatistics.#correctTable(db, table, indexes);
        db.run("ANALYZE sqlite_schema");
      })();
    this.#liveShares.clear();
    for (const { table, stat } of raw.size ? SqliteStatistics.#read(db) : all) {
      const share = SqliteStatistics.#mark.exec(stat)?.[2];
      if (share !== undefined) this.#liveShares.set(table, Number(share) / 100);
    }
  }

  static #correctTable(db: Database, table: string, indexes: IndexStatistics[]) {
    const rows = Math.max(...indexes.map(({ stat }) => Number.parseInt(stat, 10)));
    const [{ live }] = SqliteStatistics.#all<{ live: number }>(
      db,
      `SELECT count(*) AS "live" FROM ${quoteIdent(table)} WHERE "removedAt" IS NULL`,
    );
    const share = Math.round((100 * live) / rows);
    const page = SqliteStatistics.#pageCost(live);
    for (const index of indexes) {
      const matches = SqliteStatistics.#liveMatches(db, index).map((shared) => Math.min(page, shared));
      const stat = `${Number.parseInt(index.stat, 10)} ${[page, ...matches].join(" ")} live=${share}`;
      db.run(`UPDATE "sqlite_stat1" SET "stat" = ? WHERE "tbl" = ? AND "idx" = ?`, [stat, table, index.name]);
    }
  }

  static #pageCost(live: number) {
    const even = Math.ceil(SqliteStatistics.#sortedRowCost * Math.sqrt(SqliteStatistics.#pageRows * live));
    return Math.max(1, Math.min(live, even));
  }

  static #leadsWithRemoval({ table, definition }: SqliteIndex) {
    return !!definition?.includes(` ON ${quoteIdent(table)} ("removedAt"`);
  }

  /** How many live rows share a value of the second column, of the second and third, and so on. */
  static #liveMatches(db: Database, { table, name, definition }: IndexStatistics): number[] {
    const { columns, where } = SqliteStatistics.#keyOf(table, definition ?? "");
    const values = columns.slice(1).map((column, idx) => ({ column, as: `"c${idx}"` }));
    if (!values.length) return [];
    const sample = `SELECT ${values.map(({ column, as }) => `${column} AS ${as}`).join(", ")} FROM ${quoteIdent(table)} INDEXED BY ${quoteIdent(name)} WHERE "removedAt" IS NULL${where ? ` AND (${where})` : ""} LIMIT ${SqliteStatistics.#sampledRows}`;
    const distinct = values.map(
      (_, idx) =>
        `(SELECT count(*) FROM (SELECT DISTINCT ${values
          .slice(0, idx + 1)
          .map(({ as }) => as)
          .join(", ")} FROM "live")) AS "d${idx}"`,
    );
    const [counted] = SqliteStatistics.#all<Record<string, number>>(
      db,
      `WITH "live" AS MATERIALIZED (${sample}) SELECT count(*) AS "rows", ${distinct.join(", ")} FROM "live"`,
    );
    return values.map((_, idx) => Math.ceil(counted.rows / Math.max(1, counted[`d${idx}`])) || 1);
  }

  /** What the index holds, from the statement `SqliteDialect.createIndex` wrote and SQLite keeps as it was written. */
  static #keyOf(table: string, definition: string): IndexKey {
    const from = definition.indexOf(` ON ${quoteIdent(table)} (`) + quoteIdent(table).length + 6;
    const columns = [""];
    let depth = 0;
    let quote = "";
    for (let at = from; at < definition.length; at++) {
      const char = definition[at];
      if (quote) quote = char === quote ? "" : quote;
      else if (char === "'" || char === '"') quote = char;
      else if (char === "(") depth++;
      else if (char === ")" && !depth--) {
        const rest = definition.slice(at + 1);
        return { columns, where: rest.startsWith(" WHERE ") ? rest.slice(7) : null };
      } else if (char === "," && !depth) {
        columns.push("");
        continue;
      }
      columns[columns.length - 1] += char;
    }
    return { columns, where: null };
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
       FROM "sqlite_stat1" s JOIN "sqlite_master" m ON m."type" = 'index' AND m."name" = s."idx"`,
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
