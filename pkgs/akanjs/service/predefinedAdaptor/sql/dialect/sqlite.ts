import type { DocumentUpdateOperator } from "akanjs/document";
import { ModelPath, type ModelPathRef } from "../../../../document/modelPath";
import type { AskedList, CreateIndexProps, DocumentChange, IndexedSum, SqlDialect, SqlFrag } from "../types";
import {
  encodeSqlValue,
  halvedSql,
  holdsObject,
  isSpelled,
  jsonAt,
  jsonPathSql,
  jsonStr,
  likePattern,
  quoteIdent,
  respelledJson,
  spelledJson,
  spellEscapes,
} from "../values";

export class SqliteDialect implements SqlDialect {
  readonly name = "sqlite" as const;
  static readonly #mostNested = 16;
  static readonly #mostTexts = 8;
  //? `json_each` goes through an object as through a list, by its keys.
  static readonly #isInList = "typeof(json_each.key) <> 'text'";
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
  #at(path: ModelPathRef) {
    return jsonAt(this.docColumn(), path);
  }
  extract(path: ModelPathRef) {
    return `json_extract(${this.#at(path)})`;
  }
  sumOf(path: ModelPathRef) {
    return `COALESCE(SUM(${this.numberOf(path)}), 0)`;
  }
  indexedSum(path: ModelPathRef): IndexedSum {
    const value = this.extract(path);
    return {
      sql: `COALESCE(SUM(CASE WHEN typeof(${value}) IN ('integer', 'real') THEN ${value} END), 0)`,
      isOne: `${value} = 1`,
      isTrue: `json_type(${this.#at(path)}) = 'true'`,
    };
  }
  numberOf(path: ModelPathRef) {
    return `CASE WHEN json_type(${this.#at(path)}) IN ('integer', 'real') THEN ${this.extract(path)} END`;
  }
  // `json_extract` would unwrap a string holding '{"a":1}' into an object and a boolean into 0/1; `->` keeps the JSON
  // text, which `decodeProjected` parses back exactly.
  projectExpr(path: ModelPathRef) {
    return `${isSpelled(path) ? spelledJson(this.docColumn()) : this.docColumn()} -> ${jsonPathSql(path)}`;
  }
  docWithout(fields: readonly string[]) {
    return `json_remove(${this.docColumn()}, ${fields.map(jsonPathSql).join(", ")})`;
  }
  decodeProjected(value: unknown) {
    return typeof value === "string" ? JSON.parse(value) : value;
  }
  // One path alone would answer its bare value, so there are always two.
  packExpr(paths: readonly string[]) {
    const [first = "", ...rest] = paths;
    return `json_extract(${this.docColumn()}, ${[first, ...(rest.length ? rest : [first])].map(jsonPathSql).join(", ")})`;
  }
  // SQLite holds an object as text, in the order its keys were written; every value in it by its path is one text for all.
  static #whole(json: string) {
    const isNumber = `"type" IN ('integer', 'real')`;
    const leaves = `SELECT "fullkey", CASE WHEN ${isNumber} THEN 'number' ELSE "type" END AS "type", CASE WHEN ${isNumber} THEN "atom" + 0.0 ELSE "atom" END AS "atom" FROM json_tree(${json}) ORDER BY "fullkey"`;
    return `(SELECT json_group_array(json_array("fullkey", "type", "atom")) FROM (${leaves}))`;
  }
  #same(path: ModelPathRef, value: unknown, operator: "=" | "!="): SqlFrag {
    const stored = this.projectExpr(path);
    //? NULL for a field without a value, as a plain comparison is: `NOT` over a false would bring the row back.
    return {
      sql: `CASE WHEN ${this.extract(path)} IS NOT NULL THEN ${SqliteDialect.#whole(stored)} ${operator} ${SqliteDialect.#whole("?")} END`,
      params: [jsonStr(value)],
    };
  }
  static #isElement(value: unknown): SqlFrag {
    if (!holdsObject(value)) return { sql: "json_each.value = ?", params: [encodeSqlValue(value)] };
    //? Of an `AND` that is not a whole condition SQLite reads both sides, and a text is no JSON.
    return {
      sql: `CASE WHEN json_each.type IN ('object', 'array') THEN ${SqliteDialect.#whole("json_each.value")} = ${SqliteDialect.#whole("?")} ELSE 0 END`,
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
    return { sql: `json_type(${this.#at(path)}) IS NOT NULL`, params: [] };
  }
  missing(path: ModelPathRef): SqlFrag {
    return { sql: `json_type(${this.#at(path)}) IS NULL`, params: [] };
  }
  empty(path: ModelPathRef): SqlFrag {
    return this.eq(path, null);
  }
  // A list is held when each of its values is, as Postgres's `@>` answers it.
  arrayHas(path: ModelPathRef, value: unknown, asked: AskedList = {}): SqlFrag {
    if (Array.isArray(value)) {
      const each = value.map((item) => this.arrayHas(path, item, asked));
      if (!asked.isList) each.unshift({ sql: `json_type(${this.#at(path)}) IS 'array'`, params: [] });
      return each.length ? halvedSql(each, "AND") : this.ne(path, null);
    }
    if (!holdsObject(value)) return this.#holdsAny(path, [value], asked);
    const isElement = SqliteDialect.#isElement(value);
    const at = this.#at(path);
    if (!asked.isList)
      return { sql: `EXISTS (SELECT 1 FROM json_each(${at}) WHERE ${isElement.sql})`, params: isElement.params };
    //? A key is a text where one object stands in the place of the list, which is then compared itself.
    const isAlone = `${SqliteDialect.#whole(this.projectExpr(path))} = ${SqliteDialect.#whole("?")}`;
    return {
      sql: `EXISTS (SELECT 1 FROM json_each(${at}) WHERE CASE typeof(json_each.key) WHEN 'text' THEN ${isAlone} ELSE ${isElement.sql} END)`,
      params: [jsonStr(value), ...isElement.params],
    };
  }
  arrayHasAny(path: ModelPathRef, values: unknown[], asked: AskedList = {}): SqlFrag | null {
    return values.some(holdsObject) ? null : this.#holdsAny(path, values, asked);
  }
  // The elements are read out of the document: `json_extract` hands a text over bare, which is no JSON or another value.
  #holdsAny(path: ModelPathRef, values: unknown[], { isList, isIndexed }: AskedList): SqlFrag {
    const params = values.map(encodeSqlValue);
    const isOne = values.length > 1 ? `IN (${values.map(() => "?").join(", ")})` : "= ?";
    if (isList && isIndexed) return this.#holdsAnyInIndex(path, isOne, params);
    const isElement = `json_each.value ${isOne}${isList ? ` AND ${SqliteDialect.#isInList}` : ""}`;
    return { sql: `EXISTS (SELECT 1 FROM json_each(${this.#at(path)}) WHERE ${isElement})`, params };
  }
  //? An index holds what `json_extract` gives, and what is asked of that alone is answered without opening the row. The
  //? JSON of a list spells a text one way where it has no backslash: looking for that costs half of reading the list.
  #holdsAnyInIndex(path: ModelPathRef, isOne: string, params: unknown[]): SqlFrag {
    const held = this.extract(path);
    const element = `CASE typeof(json_each.key) WHEN 'integer' THEN json_each.value WHEN 'null' THEN ${held} END`;
    const isRead = `EXISTS (SELECT 1 FROM json_each(CASE WHEN json_valid(${held}) THEN ${held} ELSE '0' END) WHERE ${element} ${isOne})`;
    if (params.length > SqliteDialect.#mostTexts || !params.every(SqliteDialect.#isSpelledOneWay))
      return { sql: isRead, params };
    const isSpelled = params.map(() => `instr(${held}, ?)`).join(" OR ");
    //? A text found in a list that holds objects or lists may be of one of those.
    const isNested = `instr(${held}, '{') OR instr(substr(${held}, 2), '[')`;
    return {
      sql: `COALESCE(CASE WHEN instr(${held}, '\\') THEN ${isRead} WHEN ${held} ${isOne} THEN 1 WHEN substr(${held}, 1, 1) = '[' AND (${isSpelled}) THEN CASE WHEN ${isNested} THEN ${isRead} ELSE 1 END END, 0)`,
      params: [...params, ...params, ...params.map((text) => `"${text}"`), ...params],
    };
  }
  /** False too for a text that may stand between two others in the JSON of a list, as a comma does. */
  static #isSpelledOneWay(value: unknown) {
    return typeof value === "string" && !/^[\s,:[\]{}]/.test(value) && JSON.stringify(value) === `"${value}"`;
  }
  /** The list at `path` where the model declares one: a value in its place is the one element of it. */
  #listAt(path: ModelPathRef) {
    return `CASE COALESCE(json_type(${this.#at(path)}), 'null') WHEN 'null' THEN json('[]') WHEN 'array' THEN ${this.extract(path)} ELSE json_array(json(${this.projectExpr(path)})) END`;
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
  //? The SQLite of a Mac reads some 25 calls inside each other and no more, so many changes go one after the other.
  applyUpdates(start: string, changes: DocumentChange[]): SqlFrag | null {
    if (changes.length <= SqliteDialect.#mostNested && !changes.some(({ at }) => isSpelled(at))) return null;
    const written = changes.flatMap(({ op, at, value, isList }) => [
      ...(isSpelled(at) && op !== "unset" ? [{ sql: this.#withKey(op, at), params: [] }] : []),
      this.applyUpdate('"doc"', op, at, value, isList),
    ]);
    const steps = [{ sql: spelledJson(start), params: [] }, ...written].map(({ sql, params }, idx) => ({
      sql: `"step${idx}"("doc") AS MATERIALIZED (SELECT ${sql}${idx ? ` FROM "step${idx - 1}"` : ""})`,
      params,
    }));
    return {
      sql: `(WITH ${steps.map(({ sql }) => sql).join(", ")} SELECT ${respelledJson('"doc"')} FROM "step${written.length}")`,
      params: steps.flatMap(({ params }) => params),
    };
  }
  //? SQLite 3.43 adds a key as the path spells it, escapes and all, but finds one that is there. `json_patch` adds it right.
  #withKey(op: DocumentUpdateOperator, path: ModelPathRef) {
    const steps = ModelPath.stepsOf(path);
    const last = steps.findLastIndex((step) => isSpelled([step]));
    const isLast = last === steps.length - 1;
    if (op === "pull" && !isLast) return '"doc"';
    const patch = steps.slice(0, last + 1).reduceRight<unknown>((held, step) => ({ [step]: held }), isLast ? 0 : {});
    const text = spellEscapes(JSON.stringify(patch)).replaceAll("'", "''");
    const above = steps
      .slice(0, isLast ? last : last + 1)
      .map((_, idx) => `COALESCE(json_type("doc", ${jsonPathSql(steps.slice(0, idx + 1))}), 'object') = 'object'`);
    if (op === "pull") above.push(`json_type(${this.#at(steps.slice(0, last))}) = 'object'`);
    return `json_patch("doc", CASE WHEN ${above.join(" AND ")} THEN '${text}' ELSE '{}' END)`;
  }
  applyUpdate(acc: string, op: DocumentUpdateOperator, path: ModelPathRef, value: unknown, isList = false): SqlFrag {
    const p = jsonPathSql(path);
    // Reads target the param-free original `_doc`, so every operator of one update sees the pre-update document.
    const cur = this.extract(path);
    const arr = isList ? this.#listAt(path) : `COALESCE(${cur}, json('[]'))`;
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
    if (!above.length) return jsonPathSql(path);
    return `CASE json_type(${this.#at(above)}) WHEN 'object' THEN ${jsonPathSql(path)} ELSE '$[0]' END`;
  }
  // `json_set` makes a parent that is missing and does nothing under one that is `null`. No object has a `$[0]`.
  openParents(parents: ModelPathRef[]) {
    const doc = this.docColumn();
    const opened = parents.map(
      (parent) =>
        `CASE json_type(${this.#at(parent)}) WHEN 'null' THEN ${jsonPathSql(parent)} ELSE '$[0]' END, json('{}')`,
    );
    return `json_replace(${parents.some(isSpelled) ? spelledJson(doc) : doc}, ${opened.join(", ")})`;
  }
  mergeDocument(
    set: [field: string, json: string][],
    removed: string[],
    missing: [field: string, json: string][] = [],
    filled: { read: string; fields: [field: string, json: string][] } = { read: "{}", fields: [] },
  ): SqlFrag {
    const pairs = (fields: [string, string][]) => fields.map(([field]) => `${jsonPathSql(field)}, json(?)`).join(", ");
    let sql = this.docColumn();
    if (missing.length) sql = `json_insert(${sql}, ${pairs(missing)})`;
    if (set.length) sql = `json_set(${sql}, ${pairs(set)})`;
    if (filled.fields.length) {
      const asRead = filled.fields.map(([field]) => {
        const path = jsonPathSql(field);
        const isAsRead = `json_extract(${this.docColumn()}, ${path}) IS json_extract(?, ${path})`;
        return `CASE WHEN ${isAsRead} THEN ${path} ELSE '$[0]' END, json(?)`;
      });
      sql = `json_set(${sql}, ${asRead.join(", ")})`;
    }
    if (removed.length) sql = `json_remove(${sql}, ${removed.map(jsonPathSql).join(", ")})`;
    const given = [...missing, ...set].map(([, json]) => json);
    return { sql, params: [...given, ...filled.fields.flatMap(([, json]) => [filled.read, json])] };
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
