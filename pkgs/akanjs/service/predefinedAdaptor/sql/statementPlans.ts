import { Database, type SQLQueryBindings } from "bun:sqlite";
import type { ConstantModel } from "akanjs/constant";
import { type DatabaseModel, type DocumentSchema, getFilterMeta } from "akanjs/document";
import type { Sql } from "postgres";
import { DatabaseUnavailableError } from "../../databaseUnavailableError";
import type { PostgresPool } from "./driver/postgresPool";
import { SqliteIndexKey } from "./SqliteIndexKey";
import type { StatementPlanner } from "./statementProbe";
import { quoteIdent, toPostgresSql } from "./values";

interface PlannedModel {
  compiler?: { declaresPath(path: string): boolean; listsValues(path: string): boolean };
  schema?: DocumentSchema;
  constant?: ConstantModel;
  database?: DatabaseModel;
}
type PlannedModels = ReadonlyMap<string, PlannedModel>;

const leadsIndex = (models: PlannedModels, table: string, path: string) =>
  !!models
    .get(table)
    ?.schema?.indexes.some(
      ({ fields, where }) => !where && Object.keys(fields).find((field) => field !== "removedAt") === path,
    );

const rowsUpToSql = (table: string, limit: number) =>
  `SELECT count(*) AS "n" FROM (SELECT 1 FROM ${quoteIdent(table)} LIMIT ${Math.max(1, Math.trunc(limit))}) AS "rows"`;

//? Never on the writing connection: bun:sqlite leaves an EXPLAIN open there, and a transaction or the checkpoint at
//? shutdown then fails with "database table is locked". A `:memory:` database has no second reader, so its schema is
//? copied into an empty one.
export class SqlitePlans implements StatementPlanner {
  static readonly #limit = 256;
  static readonly #together = new Set(["COMPOUND QUERY", "LEFT-MOST SUBQUERY", "UNION ALL"]);
  static readonly #narrowed = /^SEARCH .+ USING (?:COVERING )?INDEX \S+ \((?!removedAt=\?\)$)(.+)\)$/;
  readonly #judged = new Map<string, boolean>();
  readonly #source: string | Database;
  readonly #models: PlannedModels;
  #db: Database | null = null;
  #copiedVersion = -1;
  #isClosed = false;

  constructor(source: string | Database, models: PlannedModels) {
    this.#source = source;
    this.#models = models;
  }

  async explain(sql: string): Promise<string[]> {
    const db = this.#planned();
    return SqlitePlans.#all<{ detail: string }>(db, `EXPLAIN QUERY PLAN ${sql}`).map(({ detail }) => detail);
  }

  async rowsUpTo(table: string, limit: number): Promise<number> {
    const db = typeof this.#source === "string" ? this.#planned() : this.#source;
    return Number(SqlitePlans.#all<{ n: number }>(db, rowsUpToSql(table, limit)).at(0)?.n ?? 0);
  }

  async rowsOf(sql: string, params: readonly unknown[]): Promise<number> {
    const counted = `SELECT count(*) AS "n" FROM (${sql}) AS "rows"`;
    return Number(SqlitePlans.#all<{ n: number }>(this.#planned(), counted, params).at(0)?.n ?? 0);
  }

  async indexLeads(table: string): Promise<ReadonlyMap<string, string>> {
    const indexes = SqlitePlans.#all<{ name: string; definition: string }>(
      this.#planned(),
      `SELECT "name", "sql" AS "definition" FROM "sqlite_master" WHERE "type" = 'index' AND "tbl_name" = ? AND "sql" IS NOT NULL`,
      [table],
    );
    return new Map(
      indexes.flatMap(({ name, definition }) => {
        const key = SqliteIndexKey.of(table, definition);
        const lead = key?.columns.find((column) => column !== quoteIdent("removedAt"));
        return lead && key?.where === null ? [[name, lead] as const] : [];
      }),
    );
  }

  //? What `modelSchemaOf` adds to the indexes an app declares.
  keepsIndex(table: string, path: string) {
    const { constant, database } = this.#models.get(table) ?? {};
    const sorts = Object.values((database && getFilterMeta(database.filter, { allowEmpty: true })?.sort) ?? {});
    const owners = [...(constant?.full.cascade.removeWith.values() ?? [])];
    return (
      sorts.some((sort) => !!sort && typeof sort === "object" && Object.keys(sort)[0] === path) ||
      owners.some(({ typeKey, key }) => (typeKey ?? key) === path)
    );
  }

  isModelTable(table: string) {
    return this.#models.has(table);
  }

  holdsFields(table: string, paths: readonly string[]) {
    const indexes = this.#models.get(table)?.schema?.indexes ?? [];
    return indexes.some(({ fields, where }) => !where && paths.every((path) => path in fields));
  }

  async readsIndexOnly(sql: string): Promise<boolean> {
    return await this.#judge(
      "reads",
      sql,
      (step) => step.includes("USING COVERING INDEX") || (step.includes("USING INDEX") && !this.#readsRows(sql)),
    );
  }

  //? SQLite 3.43 names no index of an expression covering, though it reads nothing else. The program shows what it reads:
  //? an index is opened with its key, a table with the number of its columns.
  #readsRows(sql: string) {
    const steps = SqlitePlans.#all<{ opcode: string; p1: number; p4: string }>(this.#planned(), `EXPLAIN ${sql}`);
    const tables = steps.filter(({ opcode, p4 }) => opcode === "OpenRead" && !String(p4).startsWith("k("));
    return steps.some(({ opcode, p1 }) => opcode === "Column" && tables.some((table) => table.p1 === p1));
  }

  async narrowsByIndex(sql: string, terms = 1): Promise<boolean> {
    const compared = (step: string) => SqlitePlans.#narrowed.exec(step)?.[1].split(" AND ").length ?? 0;
    return await this.#judge(
      `narrows ${terms}`,
      sql,
      (step) => SqlitePlans.#together.has(step) || compared(step) >= terms,
    );
  }

  async #judge(question: string, sql: string, holds: (step: string) => boolean): Promise<boolean> {
    const key = `${question} ${sql}`;
    const known = this.#judged.get(key);
    if (known !== undefined) return known;
    const steps = await this.explain(sql);
    const isHeld = steps.length > 0 && steps.every(holds);
    if (this.#judged.size >= SqlitePlans.#limit) this.#judged.clear();
    this.#judged.set(key, isHeld);
    return isHeld;
  }

  declaresPath(table: string, path: string) {
    return !!this.#models.get(table)?.compiler?.declaresPath(path);
  }

  listsValues(table: string, path: string) {
    return !!this.#models.get(table)?.compiler?.listsValues(path);
  }

  leadsIndex(table: string, path: string) {
    return leadsIndex(this.#models, table, path);
  }

  async partialIndexes(table: string): Promise<ReadonlySet<string>> {
    const indexes = SqlitePlans.#all<{ name: string; partial: number }>(
      this.#planned(),
      `PRAGMA index_list(${quoteIdent(table)})`,
    );
    return new Set(indexes.flatMap(({ name, partial }) => (partial ? [name] : [])));
  }

  /** Called once statistics are gathered anew, which every plan read before them may differ from. */
  forget() {
    this.#judged.clear();
    this.#db?.close();
    this.#db = null;
  }

  close() {
    this.forget();
    this.#isClosed = true;
  }

  //? The dev check of a plan goes on after its statement, and past the close it would open the file again for good:
  //? Windows then refuses to remove the folder.
  #planned() {
    if (this.#isClosed) throw new DatabaseUnavailableError("databaseUnreachable", "The database is closed");
    const source = this.#source;
    if (typeof source === "string") {
      this.#db ??= new Database(source, { readonly: true });
      return this.#db;
    }
    const version = SqlitePlans.#all<{ schema_version: number }>(source, "PRAGMA schema_version")[0].schema_version;
    if (this.#db && version === this.#copiedVersion) return this.#db;
    this.#db?.close();
    this.#db = new Database(":memory:");
    this.#copiedVersion = version;
    const schema = SqlitePlans.#all<{ sql: string }>(
      source,
      `SELECT "sql" FROM "sqlite_master" WHERE "type" IN ('table', 'index') AND "sql" IS NOT NULL ORDER BY "type" DESC`,
    );
    for (const { sql } of schema) {
      try {
        this.#db.run(sql);
      } catch {
        // A search table's shadow tables already exist once its virtual table is created.
      }
    }
    return this.#db;
  }

  static #all<Row>(db: Database, sql: string, params?: readonly unknown[]): Row[] {
    const statement = db.prepare(sql);
    try {
      const values = params ?? new Array<null>(statement.paramsCount).fill(null);
      return statement.all(...(values as SQLQueryBindings[])) as Row[];
    } finally {
      statement.finalize();
    }
  }
}

export class PostgresPlans implements StatementPlanner {
  readonly #pool: () => PostgresPool;
  readonly #models: PlannedModels;

  constructor(pool: () => PostgresPool, models: PlannedModels) {
    this.#pool = pool;
    this.#models = models;
  }

  async explain(sql: string, params: readonly unknown[]): Promise<string[]> {
    const { sql: text, params: values } = toPostgresSql(sql, [...params]);
    const bindings = values as NonNullable<Parameters<Sql["unsafe"]>[1]>;
    const rows = await this.#pool().run(
      async (client) => await client.unsafe(`EXPLAIN (COSTS OFF) ${text}`, bindings, { prepare: false }),
    );
    return rows.map((row) => String(row["QUERY PLAN"]));
  }

  async rowsUpTo(table: string, limit: number): Promise<number> {
    const rows = await this.#pool().run(
      async (client) => await client.unsafe(rowsUpToSql(table, limit), [], { prepare: false }),
    );
    return Number(rows.at(0)?.n ?? 0);
  }

  isModelTable(table: string) {
    return this.#models.has(table);
  }

  declaresPath(table: string, path: string) {
    return !!this.#models.get(table)?.compiler?.declaresPath(path);
  }

  listsValues(table: string, path: string) {
    return !!this.#models.get(table)?.compiler?.listsValues(path);
  }

  leadsIndex(table: string, path: string) {
    return leadsIndex(this.#models, table, path);
  }

  async partialIndexes(table: string): Promise<ReadonlySet<string>> {
    const rows = await this.#pool().run(
      async (client) =>
        await client.unsafe(
          `SELECT "indexrelid"::regclass::text AS "name" FROM "pg_index" WHERE "indpred" IS NOT NULL AND "indrelid" = to_regclass($1)`,
          [quoteIdent(table)],
          { prepare: false },
        ),
    );
    return new Set(rows.map((row) => String(row.name).replaceAll('"', "")));
  }
}
