import { Any, type Dayjs, dayjs, FIELD_META, Float, ID, Int } from "akanjs/base";
import type { FieldObject, FieldProps } from "akanjs/constant";
import {
  baseDocumentColumns,
  type DocumentQuery,
  type DocumentSchema,
  type GroupDay,
  type GroupOptions,
  isDocumentQueryNode,
  type LatestPerOptions,
  operatorShorthandOf,
} from "akanjs/document";
import { DocumentStoreError } from "../../documentStoreError";
import type { SortedRead } from "./EmptyFields";
import { IndexOrder } from "./IndexOrder";
import type { FoundMatches } from "./members/MemberReads";
import type { QueryCompiler } from "./QueryCompiler";
import { QueryScope } from "./QueryScope";
import type { DocumentRecord, SqlDialect, SqlFrag } from "./types";
import { jsonStr, quoteIdent } from "./values";
import { ZoneOffsets } from "./ZoneOffsets";

interface GroupColumn {
  sql: string;
  into: (row: DocumentRecord, value: unknown) => void;
}

/** An AND position holding `path` to one of `values`, written in the condition object `holder`. */
interface Pin {
  path: string;
  holder: Record<string, unknown>;
  values: unknown[];
}

interface GroupedQueryProps {
  table: string;
  dialect: SqlDialect;
  compiler: QueryCompiler;
  scope: QueryScope;
  schema: DocumentSchema;
  fields: FieldObject;
}

export interface GroupedSql extends SqlFrag {
  rowOf: (row: Record<string, unknown>) => DocumentRecord;
}

export class GroupedQuery {
  static readonly #dayMs = 86_400_000;
  static readonly #farthestOffset = 14 * 60;
  readonly #table: string;
  readonly #dialect: SqlDialect;
  readonly #compiler: QueryCompiler;
  readonly #scope: QueryScope;
  readonly #schema: DocumentSchema;
  readonly #fields: FieldObject;

  constructor({ table, dialect, compiler, scope, schema, fields }: GroupedQueryProps) {
    this.#table = table;
    this.#dialect = dialect;
    this.#compiler = compiler;
    this.#scope = scope;
    this.#schema = schema;
    this.#fields = fields;
  }

  /** Null where no row can match. */
  group(
    query: DocumentQuery | undefined,
    { by = [], day, sum = [], min = [], max = [] }: GroupOptions,
    found: FoundMatches | null = null,
  ): GroupedSql | null {
    if (!by.length && !day) throw this.#refused("group needs a field in `by`, or a `day`");
    const groups: GroupColumn[] = [...(day ? [this.#day(day)] : []), ...by.map((path) => this.#key(path))];
    const totals: GroupColumn[] = [
      { sql: "count(*)", into: (row, value) => Object.assign(row, { count: Number(value) }) },
      ...sum.map((path) => ({ sql: this.#total(path), into: GroupedQuery.#within("sum", path, Number) })),
      ...min.map((path) => this.#bound("min", path)),
      ...max.map((path) => this.#bound("max", path)),
    ];
    const columns = [...groups, ...totals];
    const page = day ? undefined : GroupedQuery.#inOrderOf(by);
    const { where, params, joins, matchesNone } = this.#scope.safeQuery(query, "group", { found, page });
    if (matchesNone) return null;
    //? By place, as a zone's days take 20 KB of SQL, which naming each group again would write three times.
    const places = groups.map((_, idx) => `${idx + 1}`);
    return {
      sql: `SELECT ${columns.map(({ sql }, idx) => `${sql} AS "g${idx}"`).join(", ")} FROM ${quoteIdent(this.#table)}${this.#scope.joinSql(joins)} WHERE ${where} GROUP BY ${places.join(", ")} ORDER BY ${places.map((place) => this.#dialect.orderTerm(place, 1)).join(", ")}`,
      params: [...this.#scope.joinParams(joins), ...params],
      rowOf: (stored) => {
        const row: DocumentRecord = { key: {}, count: 0, sum: {}, min: {}, max: {} };
        columns.forEach(({ into }, idx) => {
          into(row, stored[`g${idx}`]);
        });
        return row;
      },
    };
  }

  /** Null where no row can match. */
  latestPer(
    query: DocumentQuery | undefined,
    { by, at = "createdAt" }: LatestPerOptions,
    columns = "*",
  ): SqlFrag | null {
    this.#assertKey(by);
    if (!this.#isDate(at)) throw this.#refused(`"${String(at)}" is not a date the latest row can be told by`);
    const { where, params, joins, matchesNone } = this.#scope.safeQuery(query, "latestPer", {
      page: GroupedQuery.#inOrderOf([by]),
    });
    if (joins.length) throw this.#refused("q.search() cannot be used in latestPer");
    if (matchesNone) return null;
    const table = quoteIdent(this.#table);
    const value = this.#compiler.fieldExpr(by);
    const newest = this.#compiler.orderBy({ [at]: -1 });
    const pins = GroupedQuery.#pinsIn(query);
    const lead = this.#leadTo(by, at, pins);
    //? A window reads every matching row; where an index holds each value's rows by date, one row is read per value.
    if (!lead)
      return {
        sql: `SELECT ${columns} FROM ${table} WHERE "id" IN (SELECT "id" FROM (SELECT "id", row_number() OVER (PARTITION BY ${value} ORDER BY ${newest}) AS "nth" FROM ${table} WHERE ${where} AND ${value} IS NOT NULL) AS "ranked" WHERE "nth" = 1) ORDER BY ${newest}`,
        params,
      };
    const pin = pins.get(by);
    const listed = pin && this.#valuesFrom(by, pin.values);
    const values = listed ?? { sql: `SELECT DISTINCT ${value} AS "value" FROM ${table} WHERE ${where}`, params };
    //? Left beside the value looked up, the list makes Postgres expect one row and sort them all to find it.
    const rest = this.#scope.safeQuery(listed ? GroupedQuery.#without(query, pin) : query, "latestPer", {
      page: QueryScope.pageOf({ [at]: -1 }, 1),
      valued: [by],
    });
    const order = [...lead.map(([path, way]) => this.#dialect.orderTerm(quoteIdent(path), way)), newest].join(", ");
    const one = (held: string) =>
      `(SELECT ${held} FROM ${table} WHERE ${rest.where} AND ${value} = "each"."value" ORDER BY ${order} LIMIT 1)`;
    return this.#dialect.name === "postgres"
      ? {
          sql: `SELECT ${columns === "*" ? `"newest".*` : columns} FROM (${values.sql}) AS "each" CROSS JOIN LATERAL ${one("*")} AS "newest" ORDER BY ${newest}`,
          params: [...values.params, ...rest.params],
        }
      : {
          sql: `SELECT ${columns} FROM ${table} WHERE "id" IN (SELECT ${one(`"id"`)} FROM (${values.sql}) AS "each") ORDER BY ${newest}`,
          params: [...rest.params, ...values.params],
        };
  }

  /** All the rows, which an index in the order of the groups gives without a sort. */
  static #inOrderOf(by: readonly string[]): SortedRead {
    return { sort: by.map((path) => [path, 1]), rows: 0 };
  }

  #refused(problem: string) {
    return new DocumentStoreError("invalidQuery", `${problem} (on "${this.#table}")`);
  }

  #typeOf(path: string): unknown {
    if (path === "id") return ID;
    if (baseDocumentColumns.has(path)) return Date;
    if (!this.#compiler.declaresPath(path)) return null;
    const [root = "", ...rest] = path.split(".");
    let props: FieldProps | undefined = this.#fields[root]?.getProps();
    for (const segment of rest) props = (props?.modelRef[FIELD_META] as FieldObject | undefined)?.[segment]?.getProps();
    if (!props) return null;
    if (props.isClass) return props.isScalar ? null : ID;
    return props.modelRef;
  }

  #isDate(path: string) {
    return this.#typeOf(path) === Date;
  }

  #assertKey(path: string) {
    const type = this.#typeOf(path);
    if (type === null || type === Date || type === Any)
      throw this.#refused(`"${path}" holds no text, number, boolean or relation to group by`);
  }

  #number(path: string) {
    if (baseDocumentColumns.has(path)) return quoteIdent(path);
    const number = this.#dialect.numberOf?.(this.#compiler.placeOf(path));
    if (!number) throw this.#refused(`${this.#dialect.name} cannot group rows`);
    return number;
  }

  #key(path: string): GroupColumn {
    this.#assertKey(path);
    const isJson = this.#dialect.name === "postgres" && path !== "id" && this.#compiler.pathKind(path) === "json";
    const isBoolean = this.#typeOf(path) === Boolean;
    return {
      sql: this.#compiler.fieldExpr(path),
      into: GroupedQuery.#within("key", path, (value) => {
        const held = isJson ? this.#dialect.decodeProjected(value) : value;
        return isBoolean ? Boolean(held) : held;
      }),
    };
  }

  #day({ of: path, timeZone: named, ...fixed }: GroupDay): GroupColumn {
    if (!this.#isDate(path)) throw this.#refused(`"${path}" is not a date to group into days`);
    const utcOffset = fixed.utcOffset ?? 0;
    if (!Number.isInteger(utcOffset) || Math.abs(utcOffset) > GroupedQuery.#farthestOffset)
      throw this.#refused(`utcOffset is whole minutes within 14 hours of UTC, not ${utcOffset}`);
    if (named !== undefined && fixed.utcOffset !== undefined)
      throw this.#refused("days are cut by a timeZone or by a utcOffset, not by both");
    const appZone = (fixed.utcOffset === undefined && process.env.AKAN_PUBLIC_TIME_ZONE) || undefined;
    const timeZone = named === undefined ? appZone : named;
    const at = this.#number(path);
    const day = GroupedQuery.#dayMs;
    // `%` keeps the sign of a time before 1970 on both databases, so the day would round towards 1970.
    const dayOf = (local: string) => `((${local} - ((${local} % ${day}) + ${day}) % ${day}) / ${day})`;
    //? Without it Postgres writes the date out again at each place `"at"` is named, and reads the document as often.
    const once = this.#dialect.name === "postgres" ? " OFFSET 0" : "";
    return {
      sql:
        timeZone === undefined
          ? dayOf(`(${at} + ${utcOffset * 60_000})`)
          : `(SELECT ${dayOf(`"local"`)} FROM (SELECT "at" + ${ZoneOffsets.sqlOf(timeZone)} AS "local" FROM (SELECT ${at} AS "at"${once}) AS "moment"${once}) AS "clock")`,
      into: (row, value) =>
        Object.assign(row, { day: value === null ? null : new Date(Number(value) * day).toISOString().slice(0, 10) }),
    };
  }

  #total(path: string): string {
    if (this.#typeOf(path) !== Int && this.#typeOf(path) !== Float)
      throw this.#refused(`"${path}" is not a number to add up`);
    return `COALESCE(SUM(${this.#number(path)}), 0)`;
  }

  #bound(part: "min" | "max", path: string): GroupColumn {
    const isDate = this.#isDate(path);
    if (!isDate && this.#typeOf(path) !== Int && this.#typeOf(path) !== Float)
      throw this.#refused(`"${path}" is neither a number nor a date to take the ${part} of`);
    return {
      sql: `${part}(${this.#number(path)})`,
      into: GroupedQuery.#within(part, path, (value): number | Dayjs =>
        isDate ? dayjs(Number(value)) : Number(value),
      ),
    };
  }

  static #within(part: string, path: string, read: (value: unknown) => unknown): GroupColumn["into"] {
    return (row, value) => {
      (row[part] as DocumentRecord)[path] = value === null || value === undefined ? null : read(value);
    };
  }

  static #pinsIn(query: DocumentQuery | undefined, pins = new Map<string, Pin>()) {
    if (isDocumentQueryNode(query)) {
      if (query.kind === "all") for (const part of query.queries) GroupedQuery.#pinsIn(part, pins);
      return pins;
    }
    for (const [path, value] of Object.entries(query ?? {})) {
      const conditions = isDocumentQueryNode(value) ? [value] : operatorShorthandOf(value);
      const [condition, ...others] = conditions ?? [{ kind: "op", op: "eq", value } as const];
      if (condition?.kind !== "op" || others.length || pins.get(path)?.values.length === 1) continue;
      const holder = query as Record<string, unknown>;
      if (condition.op === "eq") pins.set(path, { path, holder, values: [condition.value] });
      else if (condition.op === "oneOf" && Array.isArray(condition.value))
        pins.set(path, { path, holder, values: condition.value });
    }
    return pins;
  }

  static #without(query: DocumentQuery | undefined, pin: Pin): DocumentQuery {
    if (!query) return {};
    if (query === pin.holder)
      return Object.fromEntries(Object.entries(pin.holder).filter(([path]) => path !== pin.path)) as DocumentQuery;
    if (!isDocumentQueryNode(query) || query.kind !== "all") return query;
    return { ...query, queries: query.queries.map((part) => GroupedQuery.#without(part, pin)) };
  }

  /** The NULL columns to sort by first for an index to give each value's rows by date; null when none does. */
  #leadTo(by: string, at: string, pins: Map<string, Pin>): [path: string, direction: 1 | -1][] | null {
    for (const index of this.#schema.indexes) {
      const { fields, where } = index;
      if (where || !Object.values(fields).every((order) => order === 1 || order === -1)) continue;
      const isHeld = (path: string) => path === "removedAt" || (path !== by && pins.get(path)?.values.length === 1);
      const columns = Object.keys(fields);
      const [first, second] = columns.filter((path) => !isHeld(path));
      if (first !== by || second !== at) continue;
      const isLed = this.#dialect.name === "postgres" && columns.includes("removedAt");
      return isLed ? IndexOrder.termsOf(index, ["removedAt"], IndexOrder.directionOf(index, at) === 1 ? -1 : 1) : [];
    }
    return null;
  }

  #valuesFrom(by: string, values: unknown[]): SqlFrag | null {
    const isText = by === "id" || this.#compiler.pathKind(by) === "text";
    //? Against a value that is not a string, a declared string compares as jsonb, which its index is not built on.
    if (isText && !values.every((value) => typeof value === "string")) return null;
    if (this.#dialect.name === "sqlite") return { sql: `SELECT "value" FROM json_each(?)`, params: [jsonStr(values)] };
    const each = isText ? "jsonb_array_elements_text" : "jsonb_array_elements";
    return { sql: `SELECT "value" FROM ${each}(?::text::jsonb) AS "listed"("value")`, params: [jsonStr(values)] };
  }
}
