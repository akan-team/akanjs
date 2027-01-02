import { createHash } from "node:crypto";
import { type DocumentUpdateOperator } from "akanjs/document";
import { ModelPath, type ModelPathRef } from "../../../../document/modelPath";
import type { AskedList, CreateIndexProps, PathKind, SqlDialect, SqlFrag } from "../types";
import { arrayLiteral, holdsObject, jsonStr, likePattern, quoteIdent } from "../values";

export class PostgresDialect implements SqlDialect {
  readonly name = "postgres" as const;
  static readonly #setFunction = "akan_jsonb_set";
  // Postgres cuts an identifier at 63 bytes, and two index names cut to one prefix make `IF NOT EXISTS` skip the second.
  static readonly #identifierBytes = 63;
  static readonly #mostPaths = 10;

  /**
   * `jsonb_set` drops a nested write whose parent is missing, where SQLite's `json_set` creates it. A function, since
   * inline SQL would re-read the folded document per level and repeat every earlier operation's parameters.
   */
  static schemaSetup() {
    return `CREATE OR REPLACE FUNCTION ${PostgresDialect.#setFunction}(target jsonb, path text[], value jsonb) RETURNS jsonb
      LANGUAGE plpgsql IMMUTABLE PARALLEL SAFE AS $akan$
      DECLARE
        child jsonb;
      BEGIN
        IF jsonb_typeof(target) IS DISTINCT FROM 'object' THEN
          RETURN target;
        END IF;
        IF cardinality(path) = 1 THEN
          RETURN target || jsonb_build_object(path[1], value);
        END IF;
        child := COALESCE(target -> path[1], '{}'::jsonb);
        IF jsonb_typeof(child) <> 'object' THEN
          RETURN target;
        END IF;
        RETURN target || jsonb_build_object(path[1], ${PostgresDialect.#setFunction}(child, path[2:], value));
      END
      $akan$`;
  }

  timestampType() {
    return "BIGINT";
  }
  docColumnType() {
    return "jsonb";
  }
  docColumn() {
    return quoteIdent("_doc");
  }
  // postgres.js would serialize a jsonb-bound value again, storing the JSON text as a string; bound as text it parses.
  docValuePlaceholder() {
    return "?::text::jsonb";
  }
  // A text[] element ends at `,` or `}`, so such keys are quoted; a plain key stays bare so index hashes hold.
  static #element(part: string) {
    if (part && part === part.trim() && part.toUpperCase() !== "NULL" && !/[{}",\\]/.test(part)) return part;
    return `"${part.replaceAll("\\", "\\\\").replaceAll('"', '\\"')}"`;
  }
  #path(path: ModelPathRef) {
    return `'{${ModelPath.namesOf(path)
      .map((part) => PostgresDialect.#element(part).replaceAll("'", "''"))
      .join(",")}}'`;
  }
  #jsonb(path: ModelPathRef) {
    return `(${this.docColumn()} #> ${this.#path(path)})`;
  }
  #text(path: ModelPathRef) {
    return `(${this.docColumn()} #>> ${this.#path(path)})`;
  }
  // SQLite's answers are the contract (live sync's evaluator is pinned to them): a declared string compares as text in
  // byte order, as jsonb follows the collation ("a" before "B"); the rest stays jsonb with JSON null read as SQL NULL,
  // so a null leaves `<>`, `<` and `NOT IN`, sorts first, and never collides in a unique index.
  #value(path: ModelPathRef, kind: PathKind) {
    return kind === "text" ? `(${this.#text(path)} COLLATE "C")` : `NULLIF(${this.#jsonb(path)}, 'null'::jsonb)`;
  }
  // Against a non-string operand a declared string compares as jsonb, where "5" and 5 differ — as they do in SQLite.
  #operandKind(kind: PathKind, operands: unknown[]): PathKind {
    return kind === "text" && operands.every((operand) => typeof operand === "string") ? "text" : "json";
  }
  #operand(kind: PathKind) {
    return kind === "text" ? "?" : "?::text::jsonb";
  }
  #bind(value: unknown, kind: PathKind) {
    if (kind === "text") return value;
    //? JSON has no infinity and would bind a null, below every number: one past the largest double stands for it.
    return value === Number.POSITIVE_INFINITY
      ? "1e999"
      : value === Number.NEGATIVE_INFINITY
        ? "-1e999"
        : jsonStr(value);
  }
  #binary(path: ModelPathRef, operator: string, value: unknown, kind: PathKind): SqlFrag {
    const operandKind = this.#operandKind(kind, [value]);
    return {
      sql: `${this.#value(path, operandKind)} ${operator} ${this.#operand(operandKind)}`,
      params: [this.#bind(value, operandKind)],
    };
  }
  #list(path: ModelPathRef, operator: "IN" | "NOT IN", values: unknown[], kind: PathKind): SqlFrag {
    const operandKind = this.#operandKind(kind, values);
    return {
      sql: `${this.#value(path, operandKind)} ${operator} (${values.map(() => this.#operand(operandKind)).join(", ")})`,
      params: values.map((value) => this.#bind(value, operandKind)),
    };
  }
  extract(path: ModelPathRef, kind: PathKind = "json") {
    return this.#value(path, kind);
  }
  sumOf(path: ModelPathRef) {
    return `COALESCE(SUM(${this.numberOf(path)}), 0)`;
  }
  numberOf(path: ModelPathRef) {
    return `CASE WHEN jsonb_typeof(${this.#jsonb(path)}) = 'number' THEN ${this.#text(path)}::numeric END`;
  }
  projectExpr(path: ModelPathRef) {
    return this.#jsonb(path);
  }
  docWithout(fields: readonly string[]) {
    return `(${this.docColumn()} - ARRAY[${fields.map((field) => `'${field.replaceAll("'", "''")}'`).join(", ")}]::text[])`;
  }
  // jsonb arrives as its text (`PostgresDatabase` parses it no further), so a stored string stays a string.
  decodeProjected(value: unknown) {
    return typeof value === "string" ? JSON.parse(value) : value;
  }
  eq(path: ModelPathRef, value: unknown, kind: PathKind = "json"): SqlFrag {
    return value === null
      ? { sql: `${this.#value(path, kind)} IS NULL`, params: [] }
      : this.#binary(path, "=", value, kind);
  }
  ne(path: ModelPathRef, value: unknown, kind: PathKind = "json"): SqlFrag {
    return value === null
      ? { sql: `${this.#value(path, kind)} IS NOT NULL`, params: [] }
      : this.#binary(path, "<>", value, kind);
  }
  compare(path: ModelPathRef, op: "gt" | "gte" | "lt" | "lte", value: unknown, kind: PathKind = "json"): SqlFrag {
    const operators = { gt: ">", gte: ">=", lt: "<", lte: "<=" } as const;
    return this.#binary(path, operators[op], value, kind);
  }
  between(path: ModelPathRef, from: unknown, to: unknown, kind: PathKind = "json"): SqlFrag {
    const operandKind = this.#operandKind(kind, [from, to]);
    const value = this.#value(path, operandKind);
    const operand = this.#operand(operandKind);
    return {
      sql: `(${value} >= ${operand} AND ${value} <= ${operand})`,
      params: [this.#bind(from, operandKind), this.#bind(to, operandKind)],
    };
  }
  inList(path: ModelPathRef, values: unknown[], kind: PathKind = "json"): SqlFrag {
    return this.#list(path, "IN", values, kind);
  }
  notInList(path: ModelPathRef, values: unknown[], kind: PathKind = "json"): SqlFrag {
    return this.#list(path, "NOT IN", values, kind);
  }
  exists(path: ModelPathRef): SqlFrag {
    return { sql: `${this.#jsonb(path)} IS NOT NULL`, params: [] };
  }
  missing(path: ModelPathRef): SqlFrag {
    return { sql: `${this.#jsonb(path)} IS NULL`, params: [] };
  }
  empty(path: ModelPathRef, kind: PathKind = "json"): SqlFrag {
    return this.eq(path, null, kind);
  }
  // `@>` on a missing value is NULL where SQLite's `EXISTS` says false; the `AND` fixes that and keeps the GIN index.
  arrayHas(path: ModelPathRef, value: unknown, asked: AskedList = {}): SqlFrag {
    const { isList = false } = asked;
    const list = this.#jsonb(path);
    const items = Array.isArray(value) ? value : [value];
    if (isList && !items.length)
      return { sql: `(${list} IS NOT NULL AND jsonb_typeof(${list}) <> 'null')`, params: [] };
    //? jsonb takes a list, and a single value too, to contain one of its values, but no single value to contain a list.
    const [only = "", ...others] = new Set(items.map(jsonStr));
    const isAlone = isList && !others.length && !Array.isArray(items[0]);
    if (!items.some(holdsObject))
      return {
        sql: `(${list} @> ?::text::jsonb AND ${list} IS NOT NULL)`,
        params: [isAlone ? only : jsonStr(value)],
      };
    const contains = isAlone
      ? PostgresDialect.#containsAny(list, [items[0]], asked)
      : { sql: `${list} @> ?::text::jsonb`, params: [jsonStr(items)] };
    return {
      sql: `(${[contains.sql, `${list} IS NOT NULL`, ...items.map(() => PostgresDialect.#isElementOf(list, { isList }))].join(" AND ")})`,
      params: [...contains.params, ...items.map(jsonStr)],
    };
  }
  //? A jsonpath reads one value as the list of it, in one lookup of a GIN index where `@>` takes two. To test a row by it
  //? takes half as long again, which counts without an index and for many values. It is asked by `@@`, as the `?` of `@?`
  //? would be taken for a parameter.
  static #containsAny(list: string, values: unknown[], { isList, isIndexed }: AskedList): SqlFrag {
    const isPath = isList && isIndexed && values.length <= PostgresDialect.#mostPaths;
    const paths = isPath ? values.map((value) => PostgresDialect.#jsonPathTo(value)) : [null];
    if (paths.every((path) => path !== null))
      return paths.length === 1
        ? { sql: `${list} @@ ?::text::jsonpath`, params: paths }
        : { sql: `${list} @@ ANY(?::jsonpath[])`, params: [arrayLiteral(paths)] };
    const asked = values.flatMap((value) => (isList ? [jsonStr([value]), jsonStr(value)] : [jsonStr([value])]));
    return { sql: `${list} @> ANY(?::jsonb[])`, params: [arrayLiteral(asked)] };
  }
  /** Finds an object by the plain values in it, and maybe others as well; null where it holds none. */
  static #jsonPathTo(object: unknown): string | null {
    const equalsAt = (place: string, value: unknown): string[] => {
      if (Array.isArray(value)) return [];
      if (!value || typeof value !== "object") return [`${place} == ${JSON.stringify(value)}`];
      return Object.entries(value).flatMap(([key, held]) => equalsAt(`${place}.${JSON.stringify(key)}`, held));
    };
    const equals = equalsAt("@", JSON.parse(jsonStr(object)));
    return equals.length ? `exists($[*] ? (${equals.join(" && ")}))` : null;
  }
  //? One subquery for all objects: with one for each, 1,200 of them took Postgres 18 over ten seconds for six rows. The
  //? `@>` of each stays beside it, as only that reads a GIN index.
  arrayHasAny(path: ModelPathRef, values: unknown[], asked: AskedList = {}): SqlFrag | null {
    if (!values.every(holdsObject)) return null;
    const list = this.#jsonb(path);
    const contains = PostgresDialect.#containsAny(list, values, asked);
    const isElement = PostgresDialect.#isElementOf(list, { isList: asked.isList, compared: "= ANY(?::jsonb[])" });
    return {
      sql: `(${contains.sql} AND ${list} IS NOT NULL AND ${isElement})`,
      params: [...contains.params, arrayLiteral(values.map(jsonStr))],
    };
  }
  // `@>` alone takes `{ a: 1 }` for a part of `{ a: 1, b: 2 }`.
  static #isElementOf(list: string, { isList = false, compared = "= ?::text::jsonb" } = {}) {
    const single = isList ? `jsonb_build_array(${list})` : `'[]'::jsonb`;
    return `EXISTS (SELECT 1 FROM jsonb_array_elements(CASE WHEN jsonb_typeof(${list}) = 'array' THEN ${list} ELSE ${single} END) "held" WHERE "held" ${compared})`;
  }
  // SQLite's LIKE folds ASCII letters only. ILIKE and lower() follow the locale and would also fold "É" into "é".
  contains(path: ModelPathRef, value: unknown): SqlFrag {
    return {
      sql: `translate(${this.#text(path)}, 'ABCDEFGHIJKLMNOPQRSTUVWXYZ', 'abcdefghijklmnopqrstuvwxyz') LIKE ? ESCAPE '\\'`,
      params: [likePattern(String(value).replace(/[A-Z]/g, (char) => char.toLowerCase()))],
    };
  }
  // SQLite sorts NULL below every value; Postgres puts it last in an ascending sort.
  orderTerm(expr: string, direction: 1 | -1) {
    return `${expr} ${direction === 1 ? "ASC NULLS FIRST" : "DESC NULLS LAST"}`;
  }
  indexName(name: string) {
    if (Buffer.byteLength(name) <= PostgresDialect.#identifierBytes) return name;
    const hash = createHash("sha256").update(name).digest("hex").slice(0, 8);
    return `${name.slice(0, PostgresDialect.#identifierBytes - hash.length - 1)}_${hash}`;
  }
  createIndex({ name, table, unique, columns, concurrently = false, where }: CreateIndexProps) {
    const create = `CREATE ${unique ? "UNIQUE " : ""}INDEX ${concurrently ? "CONCURRENTLY " : ""}IF NOT EXISTS ${quoteIdent(name)} ON ${quoteIdent(table)}`;
    const predicate = where ? ` WHERE ${where}` : "";
    const [column] = columns;
    // An array field is matched with `@>`, which a btree cannot serve.
    if (!unique && columns.length === 1 && column.isArray)
      return `${create} USING GIN (${this.#jsonb(column.path)} jsonb_path_ops)${predicate}`;
    // The NULLs as `orderTerm` sorts them: an ascending sort scans the index forward, a descending one backward.
    const keys = columns.map(({ expr, descending }) => `${expr} ${descending ? "DESC NULLS LAST" : "NULLS FIRST"}`);
    return `${create} (${keys.join(", ")})${predicate}`;
  }
  // A concurrent build that failed leaves its index behind, marked invalid. Postgres keeps no statement, so `definition`
  // is the catalog's form without the index and table names, a column by name: a copy of the table numbers them afresh.
  indexesOf(table: string): SqlFrag {
    const keys = `(SELECT array_agg(a.attname ORDER BY k.n) FROM unnest(i.indkey) WITH ORDINALITY k(attnum, n) LEFT JOIN pg_attribute a ON a.attrelid = i.indrelid AND a.attnum = k.attnum)`;
    const definition = `json_build_array(i.indisunique, am.amname, ${keys}, i.indcollation::text, i.indclass::text, i.indoption::text, pg_get_expr(i.indexprs, i.indrelid), pg_get_expr(i.indpred, i.indrelid))::text`;
    return {
      sql: `SELECT c.relname AS "name", i.indisvalid AS "valid", ${definition} AS "definition", i.indisunique AS "unique" FROM pg_index i JOIN pg_class c ON c.oid = i.indexrelid JOIN pg_am am ON am.oid = c.relam WHERE i.indrelid = to_regclass(?) AND NOT i.indisprimary`,
      params: [quoteIdent(table)],
    };
  }
  applyUpdate(acc: string, op: DocumentUpdateOperator, path: ModelPathRef, value: unknown, isList = false): SqlFrag {
    const p = this.#path(path);
    // Reads target the param-free original `_doc`, so folding never duplicates placeholders; `acc` is only written.
    const jsonbAt = `(${this.docColumn()}) #> ${p}`;
    const textAt = `(${this.docColumn()}) #>> ${p}`;
    const held = `COALESCE(NULLIF(${jsonbAt}, 'null'::jsonb), '[]'::jsonb)`;
    const arr = isList
      ? `CASE jsonb_typeof(${held}) WHEN 'array' THEN ${held} ELSE jsonb_build_array(${held}) END`
      : held;
    const set = (next: string) => `${PostgresDialect.#setFunction}(${acc}, ${p}, ${next})`;
    switch (op) {
      case "set":
        return { sql: set("?::text::jsonb"), params: [jsonStr(value)] };
      case "unset":
        return { sql: `(${acc}) #- ${p}`, params: [] };
      case "inc":
        return { sql: set(`to_jsonb(COALESCE((${textAt})::numeric, 0) + ?)`), params: [Number(value)] };
      case "mul":
        return { sql: set(`to_jsonb(COALESCE((${textAt})::numeric, 0) * ?)`), params: [Number(value)] };
      case "min":
        return {
          sql: set(`to_jsonb(LEAST(COALESCE((${textAt})::numeric, ?), ?))`),
          params: [Number(value), Number(value)],
        };
      case "max":
        return {
          sql: set(`to_jsonb(GREATEST(COALESCE((${textAt})::numeric, ?), ?))`),
          params: [Number(value), Number(value)],
        };
      case "push":
        return { sql: set(`${arr} || jsonb_build_array(?::text::jsonb)`), params: [jsonStr(value)] };
      case "addToSet":
        return {
          sql: set(
            `CASE WHEN ${holdsObject(value) ? PostgresDialect.#isElementOf(arr) : `${arr} @> jsonb_build_array(?::text::jsonb)`} THEN ${arr} ELSE ${arr} || jsonb_build_array(?::text::jsonb) END`,
          ),
          params: [jsonStr(value), jsonStr(value)],
        };
      case "pull":
        return {
          sql: `jsonb_set(${acc}, ${this.#openPath(path)}, COALESCE((SELECT jsonb_agg(elem) FROM jsonb_array_elements(${arr}) elem WHERE elem <> ?::text::jsonb), '[]'::jsonb))`,
          params: [jsonStr(value)],
        };
      case "setOnInsert":
        return { sql: acc, params: [] };
    }
  }
  // For what takes something away: the set function would make the object above it where there is none.
  #openPath(path: ModelPathRef) {
    const above = ModelPath.stepsOf(path).slice(0, -1);
    if (!above.length) return `${this.#path(path)}::text[]`;
    return `CASE jsonb_typeof(${this.#jsonb(above)}) WHEN 'object' THEN ${this.#path(path)}::text[] ELSE '{}'::text[] END`;
  }
  // The set function makes a parent that is missing and does nothing under one that is `null`. With an empty path
  // `jsonb_set` hands the document back.
  openParents(parents: ModelPathRef[]) {
    return parents.reduce<string>((acc, parent) => {
      const p = `${this.#path(parent)}::text[]`;
      return `jsonb_set(${acc}, CASE jsonb_typeof(${this.#jsonb(parent)}) WHEN 'null' THEN ${p} ELSE '{}'::text[] END, '{}'::jsonb, false)`;
    }, this.docColumn());
  }
  // `||` replaces a top-level key whole, the way a full rewrite did, where a nested `set` would merge into it.
  mergeDocument(
    set: [field: string, json: string][],
    removed: string[],
    missing: [field: string, json: string][] = [],
    filled: { read: string; fields: [field: string, json: string][] } = { read: "{}", fields: [] },
  ): SqlFrag {
    const objectOf = (fields: [string, string][]) =>
      `{${fields.map(([field, json]) => `${JSON.stringify(field)}:${json}`).join(",")}}`;
    let sql = this.docColumn();
    const params: unknown[] = [];
    if (missing.length) {
      sql = `(?::text::jsonb || ${sql})`;
      params.push(objectOf(missing));
    }
    if (set.length) {
      sql = `(${sql} || ?::text::jsonb)`;
      params.push(objectOf(set));
    }
    for (const [field, json] of filled.fields) {
      const isAsRead = `(${this.docColumn()} -> ?::text) = (?::text::jsonb -> ?::text)`;
      sql = `(${sql} || CASE WHEN ${isAsRead} THEN ?::text::jsonb ELSE '{}'::jsonb END)`;
      params.push(field, filled.read, field, objectOf([[field, json]]));
    }
    for (const field of removed) {
      sql = `(${sql} - ?::text)`;
      params.push(field);
    }
    return { sql, params };
  }
  //? `xmax` is 0 only on a row version the statement inserted: ON CONFLICT locks the row it updates, which sets it.
  upsertRow(table: string, conflict: string) {
    return `INSERT INTO ${quoteIdent(table)} ("id", "createdAt", "updatedAt", "removedAt", "_doc") VALUES (?, ?, ?, ?, ${this.docValuePlaceholder()})
      ON CONFLICT("id") ${conflict} RETURNING ("xmax" = 0) AS "inserted"`;
  }
  affectedRows(result: unknown): number {
    const row = result as { count?: number } | Array<unknown> | null;
    if (Array.isArray(row)) return (row as { count?: number }).count ?? row.length;
    return Number(row?.count ?? 0);
  }
  lockInTransaction(key: string): SqlFrag {
    return { sql: `SELECT pg_advisory_xact_lock(hashtext(current_schema() || ?))`, params: [key] };
  }
  lockRows(table: string, ids: string[]): SqlFrag {
    //? By one collation in every database, and with the lock an UPDATE takes, as `QueryWriter` locks what it updates.
    return {
      sql: `SELECT 1 FROM ${quoteIdent(table)} WHERE "id" = ANY(?::text[]) ORDER BY "id" COLLATE "C" FOR NO KEY UPDATE`,
      params: [arrayLiteral(ids)],
    };
  }
}
