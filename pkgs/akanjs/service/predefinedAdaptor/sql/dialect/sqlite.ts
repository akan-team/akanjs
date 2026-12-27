import type { DocumentUpdateOperator } from "akanjs/document";
import { ModelPath, type ModelPathRef } from "../../../../document/modelPath";
import type { CreateIndexProps, IndexedSum, SqlDialect, SqlFrag } from "../types";
import { encodeSqlValue, halvedSql, holdsObject, jsonPath, jsonStr, likePattern, quoteIdent } from "../values";

export class SqliteDialect implements SqlDialect {
  readonly name = "sqlite" as const;
  timestampType() {
    return "INTEGER";
  }
  docColumnType() {
    return "TEXT";
  }
  docColumn() {
    return quoteIdent("_doc");
  }
  docValuePlaceholder() {
    return "?";
  }
  #path(path: ModelPathRef) {
    return `'${jsonPath(path).replaceAll("'", "''")}'`;
  }
  extract(path: ModelPathRef) {
    return `json_extract(${this.docColumn()}, ${this.#path(path)})`;
  }
  sumOf(path: ModelPathRef) {
    return `COALESCE(SUM(${this.numberOf(path)}), 0)`;
  }
  indexedSum(path: ModelPathRef): IndexedSum {
    const value = this.extract(path);
    return {
      sql: `COALESCE(SUM(CASE WHEN typeof(${value}) IN ('integer', 'real') THEN ${value} END), 0)`,
      isOne: `${value} = 1`,
      isTrue: `json_type(${this.docColumn()}, ${this.#path(path)}) = 'true'`,
    };
  }
  numberOf(path: ModelPathRef) {
    const at = `${this.docColumn()}, ${this.#path(path)}`;
    return `CASE WHEN json_type(${at}) IN ('integer', 'real') THEN json_extract(${at}) END`;
  }
  // `json_extract` would unwrap a string holding '{"a":1}' into an object and a boolean into 0/1; `->` keeps the JSON
  // text, which `decodeProjected` parses back exactly.
  projectExpr(path: ModelPathRef) {
    return `${this.docColumn()} -> ${this.#path(path)}`;
  }
  docWithout(fields: readonly string[]) {
    return `json_remove(${this.docColumn()}, ${fields.map((field) => this.#path(field)).join(", ")})`;
  }
  decodeProjected(value: unknown) {
    return typeof value === "string" ? JSON.parse(value) : value;
  }
  // One path alone would answer its bare value, so there are always two.
  packExpr(paths: readonly string[]) {
    const [first = "", ...rest] = paths;
    return `json_extract(${this.docColumn()}, ${[first, ...(rest.length ? rest : [first])].map((path) => this.#path(path)).join(", ")})`;
  }
  // SQLite holds an object as text, in the order its keys were written; every value in it by its path is one text for all.
  static #whole(json: string) {
    const isNumber = `"type" IN ('integer', 'real')`;
    const leaves = `SELECT "fullkey", CASE WHEN ${isNumber} THEN 'number' ELSE "type" END AS "type", CASE WHEN ${isNumber} THEN "atom" + 0.0 ELSE "atom" END AS "atom" FROM json_tree(${json}) ORDER BY "fullkey"`;
    return `(SELECT json_group_array(json_array("fullkey", "type", "atom")) FROM (${leaves}))`;
  }
  #same(path: ModelPathRef, value: unknown, operator: "=" | "!="): SqlFrag {
    const stored = `${this.docColumn()} -> ${this.#path(path)}`;
    //? NULL for a field without a value, as a plain comparison is: `NOT` over a false would bring the row back.
    return {
      sql: `CASE WHEN ${this.extract(path)} IS NOT NULL THEN ${SqliteDialect.#whole(stored)} ${operator} ${SqliteDialect.#whole("?")} END`,
      params: [jsonStr(value)],
    };
  }
  static #isElement(value: unknown): SqlFrag {
    if (!holdsObject(value)) return { sql: "json_each.value = ?", params: [encodeSqlValue(value)] };
    return {
      sql: `(json_each.type IN ('object', 'array') AND ${SqliteDialect.#whole("json_each.value")} = ${SqliteDialect.#whole("?")})`,
      params: [jsonStr(value)],
    };
  }
  eq(path: ModelPathRef, value: unknown): SqlFrag {
    if (holdsObject(value)) return this.#same(path, value, "=");
    return value === null
      ? { sql: `${this.extract(path)} IS NULL`, params: [] }
      : { sql: `${this.extract(path)} = ?`, params: [encodeSqlValue(value)] };
  }
  ne(path: ModelPathRef, value: unknown): SqlFrag {
    if (holdsObject(value)) return this.#same(path, value, "!=");
    return value === null
      ? { sql: `${this.extract(path)} IS NOT NULL`, params: [] }
      : { sql: `${this.extract(path)} != ?`, params: [encodeSqlValue(value)] };
  }
  compare(path: ModelPathRef, op: "gt" | "gte" | "lt" | "lte", value: unknown): SqlFrag {
    const operators = { gt: ">", gte: ">=", lt: "<", lte: "<=" } as const;
    return { sql: `${this.extract(path)} ${operators[op]} ?`, params: [encodeSqlValue(value)] };
  }
  between(path: ModelPathRef, from: unknown, to: unknown): SqlFrag {
    return {
      sql: `(${this.extract(path)} >= ? AND ${this.extract(path)} <= ?)`,
      params: [encodeSqlValue(from), encodeSqlValue(to)],
    };
  }
  inList(path: ModelPathRef, values: unknown[]): SqlFrag {
    if (values.some(holdsObject))
      return halvedSql(
        values.map((value) => this.eq(path, value)),
        "OR",
      );
    return {
      sql: `${this.extract(path)} IN (${values.map(() => "?").join(", ")})`,
      params: values.map(encodeSqlValue),
    };
  }
  notInList(path: ModelPathRef, values: unknown[]): SqlFrag {
    if (values.some(holdsObject))
      return halvedSql(
        values.map((value) => this.ne(path, value)),
        "AND",
      );
    return {
      sql: `${this.extract(path)} NOT IN (${values.map(() => "?").join(", ")})`,
      params: values.map(encodeSqlValue),
    };
  }
  exists(path: ModelPathRef): SqlFrag {
    return { sql: `json_type(${this.docColumn()}, ${this.#path(path)}) IS NOT NULL`, params: [] };
  }
  missing(path: ModelPathRef): SqlFrag {
    return { sql: `json_type(${this.docColumn()}, ${this.#path(path)}) IS NULL`, params: [] };
  }
  empty(path: ModelPathRef): SqlFrag {
    return this.eq(path, null);
  }
  // A list is held when each of its values is, as Postgres's `@>` answers it.
  arrayHas(path: ModelPathRef, value: unknown): SqlFrag {
    if (Array.isArray(value)) {
      const isList = { sql: `json_type(${this.docColumn()}, ${this.#path(path)}) IS 'array'`, params: [] };
      return halvedSql([isList, ...value.map((item) => this.arrayHas(path, item))], "AND");
    }
    const { sql, params } = SqliteDialect.#isElement(value);
    return { sql: `EXISTS (SELECT 1 FROM json_each(${this.extract(path)}) WHERE ${sql})`, params };
  }
  arrayHasAny(path: ModelPathRef, values: unknown[]): SqlFrag | null {
    if (values.some(holdsObject)) return null;
    return {
      sql: `EXISTS (SELECT 1 FROM json_each(${this.extract(path)}) WHERE json_each.value IN (${values.map(() => "?").join(", ")}))`,
      params: values.map(encodeSqlValue),
    };
  }
  contains(path: ModelPathRef, value: unknown): SqlFrag {
    return { sql: `${this.extract(path)} LIKE ? ESCAPE '\\'`, params: [likePattern(value)] };
  }
  orderTerm(expr: string, direction: 1 | -1) {
    return `${expr} ${direction === 1 ? "ASC" : "DESC"}`;
  }
  indexName(name: string) {
    return name;
  }
  createIndex({ name, table, unique, columns, where }: CreateIndexProps) {
    return `CREATE ${unique ? "UNIQUE " : ""}INDEX IF NOT EXISTS ${quoteIdent(name)} ON ${quoteIdent(table)} (${columns.map(({ expr, descending }) => `${expr}${descending ? " DESC" : ""}`).join(", ")})${where ? ` WHERE ${where}` : ""}`;
  }
  // An index SQLite makes for a UNIQUE or PRIMARY KEY constraint has no `sql`.
  indexesOf(table: string): SqlFrag {
    return {
      sql: `SELECT "name", 1 AS "valid", "sql" AS "definition", upper(substr("sql", 1, 14)) = 'CREATE UNIQUE ' AS "unique" FROM "sqlite_master" WHERE "type" = 'index' AND "tbl_name" = ? AND "sql" IS NOT NULL`,
      params: [table],
    };
  }
  // `sqlite_master` keeps the statement as it was written, less its `IF NOT EXISTS`.
  indexDefinition(props: CreateIndexProps) {
    return this.createIndex(props).replace(" IF NOT EXISTS", "");
  }
  applyUpdate(acc: string, op: DocumentUpdateOperator, path: ModelPathRef, value: unknown): SqlFrag {
    const p = this.#path(path);
    // Reads target the param-free original `_doc`, so every operator of one update sees the pre-update document.
    const cur = `json_extract(${this.docColumn()}, ${p})`;
    const arr = `COALESCE(${cur}, json('[]'))`;
    // `json_each.value` is 1 or 0 for a boolean.
    const element = `CASE json_each.type WHEN 'true' THEN json('true') WHEN 'false' THEN json('false') ELSE json_each.value END`;
    switch (op) {
      case "set":
        return { sql: `json_set(${acc}, ${p}, json(?))`, params: [jsonStr(value)] };
      case "unset":
        return { sql: `json_remove(${acc}, ${p})`, params: [] };
      case "inc":
        return { sql: `json_set(${acc}, ${p}, COALESCE(${cur}, 0) + ?)`, params: [Number(value)] };
      case "mul":
        return { sql: `json_set(${acc}, ${p}, COALESCE(${cur}, 0) * ?)`, params: [Number(value)] };
      case "min":
        return { sql: `json_set(${acc}, ${p}, MIN(COALESCE(${cur}, ?), ?))`, params: [Number(value), Number(value)] };
      case "max":
        return { sql: `json_set(${acc}, ${p}, MAX(COALESCE(${cur}, ?), ?))`, params: [Number(value), Number(value)] };
      case "push":
        return { sql: `json_set(${acc}, ${p}, json_insert(${arr}, '$[#]', json(?)))`, params: [jsonStr(value)] };
      case "addToSet": {
        const isElement = SqliteDialect.#isElement(value);
        return {
          sql: `json_set(${acc}, ${p}, CASE WHEN EXISTS (SELECT 1 FROM json_each(${arr}) WHERE ${isElement.sql}) THEN ${arr} ELSE json_insert(${arr}, '$[#]', json(?)) END)`,
          params: [...isElement.params, jsonStr(value)],
        };
      }
      case "pull": {
        const isElement = holdsObject(value)
          ? SqliteDialect.#isElement(value)
          : { sql: "json_each.value IS ?", params: [encodeSqlValue(value)] };
        return {
          // `json()` outside the subquery: SQLite 3.54 drops the JSON subtype there, and the array is stored as text.
          sql: `json_set(${acc}, ${this.#openPath(path)}, json((SELECT json_group_array(${element}) FROM json_each(${arr}) WHERE NOT (${isElement.sql}))))`,
          params: isElement.params,
        };
      }
      case "setOnInsert":
        return { sql: acc, params: [] };
    }
  }
  // For what takes something away: `json_set` would make the object above it where there is none.
  #openPath(path: ModelPathRef) {
    const above = ModelPath.stepsOf(path).slice(0, -1);
    if (!above.length) return this.#path(path);
    return `CASE json_type(${this.docColumn()}, ${this.#path(above)}) WHEN 'object' THEN ${this.#path(path)} ELSE '$[0]' END`;
  }
  // `json_set` makes a parent that is missing and does nothing under one that is `null`. No object has a `$[0]`.
  openParents(parents: ModelPathRef[]) {
    const doc = this.docColumn();
    const opened = parents.map((parent) => {
      const p = this.#path(parent);
      return `CASE json_type(${doc}, ${p}) WHEN 'null' THEN ${p} ELSE '$[0]' END, json('{}')`;
    });
    return `json_replace(${doc}, ${opened.join(", ")})`;
  }
  mergeDocument(set: [field: string, json: string][], removed: string[]): SqlFrag {
    let sql = this.docColumn();
    if (set.length) sql = `json_set(${sql}, ${set.map(([field]) => `${this.#path(field)}, json(?)`).join(", ")})`;
    if (removed.length) sql = `json_remove(${sql}, ${removed.map((field) => this.#path(field)).join(", ")})`;
    return { sql, params: set.map(([, json]) => json) };
  }
  //? RETURNING reads the table after the write, so whether the id was taken is counted first, in a CTE the insert's own
  //? SELECT materializes; `WHERE true` keeps SQLite from reading ON CONFLICT as a join constraint.
  upsertRow(table: string, conflict: string) {
    const target = quoteIdent(table);
    return `WITH "incoming" AS MATERIALIZED (SELECT ? AS "id", ? AS "createdAt", ? AS "updatedAt", ? AS "removedAt", ${this.docValuePlaceholder()} AS "_doc"),
      "prior" AS MATERIALIZED (SELECT count(*) AS "taken" FROM ${target} WHERE "id" = (SELECT "id" FROM "incoming"))
      INSERT INTO ${target} ("id", "createdAt", "updatedAt", "removedAt", "_doc") SELECT "incoming".* FROM "incoming", "prior" WHERE true
      ON CONFLICT("id") ${conflict} RETURNING (SELECT "taken" FROM "prior") = 0 AS "inserted"`;
  }
  affectedRows(result: unknown): number {
    return Number((result as { changes?: number | bigint } | null)?.changes ?? 0);
  }
}
