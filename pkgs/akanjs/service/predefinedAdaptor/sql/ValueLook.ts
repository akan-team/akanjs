import { baseDocumentColumns, type DocumentQuery, documentQueryHelper, type DocumentSchema } from "akanjs/document";
import { type Condition, type Conjunct, FilterParts } from "./FilterParts";
import { IndexRead } from "./IndexRead";
import type { QueryCompiler } from "./QueryCompiler";
import type { SqliteIndexKey } from "./SqliteIndexKey";
import type { AkanSqlStatement, DocumentDatabaseOwner, SqlFrag } from "./types";
import { quoteIdent } from "./values";

/** How SQLite reads the tables of one file, asked beside the connections that do. */
export interface ReadPlans {
  /** Another number after each change of the schema or of its statistics, as the caller's next read finds them. */
  schemaVersion(): number;
  /** The same as the plans are made of. */
  plannedVersion(): number;
  explain(sql: string): Promise<string[]>;
  /** The indexes of `table` by their names. */
  indexesOf(table: string): ReadonlyMap<string, SqliteIndexKey>;
}

export interface LookedRead {
  query: DocumentQuery | undefined;
  /** The statement that reads `table`, and no further than `until` where that is given. */
  of: (table: string, until?: SqlFrag) => SqlFrag;
  /** Absent for a read of every match. */
  page?: ReadPage;
}

export interface ReadPage {
  /** The first key it is sorted by; null for an order no index gives. */
  by: readonly [path: string, direction: 1 | -1] | null;
  size: number;
  /** The matches up to its end. */
  rows: number;
}

/** The index of a value the filter asks for. */
interface ValueRead {
  read: IndexRead;
  /** The column of time it gives the page in the order of, where the filter leaves that alone. */
  time: string | null;
}

interface Route {
  emptied: IndexRead;
  values: ValueRead[];
  /** The rows of a value its index is still taken for. */
  most: number;
}

interface Taken extends SqlFrag {
  isPart: boolean;
}

//? SQLite has one mean for all values of an index and takes IS NULL for one of them, so a field that nearly every row
//? leaves empty looks like the narrowest there is, and is read from end to end for the few rows of another value.
//? Nothing it was told says how many rows that value has, so the first of them are looked up before each such read.
export class ValueLook {
  static readonly #mostToAnEnd = 500;
  //? A full page ends SQLite's own read after a few rows, which it is then compared with.
  static readonly #mostToAPage = 200;
  static readonly #routesAtMost = 256;
  static readonly #plainAtMost = 512;
  static readonly #plainMs = 10_000;
  static readonly #ranges = new Set(["gt", "gte", "lt", "lte", "between"]);
  static readonly #timed = new Set(["createdAt", "updatedAt"]);
  static readonly #gone = /no such index|no query solution/;
  readonly #owner: DocumentDatabaseOwner;
  readonly #table: string;
  readonly #compiler: QueryCompiler;
  readonly #prepare: (sql: string) => AkanSqlStatement;
  readonly #leads: ReadonlySet<string>;
  readonly #routes = new Map<string, Route | null>();
  #version = -1;
  /** Until when a read goes out as it is, without another look. */
  readonly #plain = new Map<number | bigint, number>();

  constructor(
    owner: DocumentDatabaseOwner,
    table: string,
    schema: DocumentSchema,
    compiler: QueryCompiler,
    prepare: (sql: string) => AkanSqlStatement,
  ) {
    this.#owner = owner;
    this.#table = table;
    this.#compiler = compiler;
    this.#prepare = prepare;
    this.#leads = new Set(
      schema.indexes.flatMap(({ fields, where }) => {
        const lead = Object.keys(fields).find((path) => path !== "removedAt");
        return where || !lead || baseDocumentColumns.has(lead) ? [] : [lead];
      }),
    );
  }

  /** `send`s `plain` for SQLite to read by itself, or the same held to the index of a value that few rows have. */
  async read<T>(
    plain: SqlFrag,
    read: LookedRead | null,
    send: (statement: SqlFrag) => Promise<T>,
    isFull = (_: T) => true,
  ): Promise<T> {
    const plans = read && this.#owner.readPlans?.();
    const conjuncts = plans && this.#conjunctsOf(read.query);
    if (!conjuncts) return await send(plain);
    const key = Bun.hash(`${plain.sql}\0${plain.params.map(String).join("\0")}`);
    if (performance.now() < (this.#plain.get(key) ?? 0)) return await send(plain);
    const taken = await this.#takenOf(plans, plain, read, conjuncts).catch(() => null);
    if (taken) {
      try {
        const result = await send(taken);
        if (!taken.isPart || isFull(result)) return result;
      } catch (error) {
        //? Another process dropped the index, which SQLite tells before it reads or writes a row.
        if (!ValueLook.#gone.test(String(error))) throw error;
      }
    }
    ValueLook.#keep(this.#plain, ValueLook.#plainAtMost, key, performance.now() + ValueLook.#plainMs);
    return await send(plain);
  }

  static #keep<Key, One>(kept: Map<Key, One>, most: number, key: Key, one: One) {
    kept.delete(key);
    kept.set(key, one);
    if (kept.size > most) kept.delete(kept.keys().next().value as Key);
  }

  static #isEmpty({ node: { op, value } }: Condition) {
    return op === "empty" || (op === "eq" && value === null);
  }

  static #isValue({ node: { op, value } }: Condition) {
    return op === "oneOf" || (op === "eq" && value !== null);
  }

  /** Null where the filter does not ask for both an empty field and a value an index begins with. */
  #conjunctsOf(query: DocumentQuery | undefined): Conjunct[] | null {
    if (!query || !this.#leads.size) return null;
    const conjuncts = FilterParts.of(query);
    const isLed = (is: (part: Condition) => boolean) =>
      conjuncts.some((part) => "path" in part && this.#leads.has(part.path) && is(part));
    return isLed(ValueLook.#isEmpty) && isLed(ValueLook.#isValue) ? conjuncts : null;
  }

  async #takenOf(plans: ReadPlans, plain: SqlFrag, read: LookedRead, conjuncts: Conjunct[]): Promise<Taken | null> {
    const route = await this.#routeOf(plans, plain.sql, read, conjuncts);
    if (!route) return null;
    const direction = read.page?.by?.[1] ?? 1;
    const ranges = conjuncts.filter(
      (part) => "path" in part && ValueLook.#ranges.has(part.node.op) && this.#isOn(route.emptied.next, part),
    );
    const lookOf = ({ name, columns }: IndexRead, time: string | null, within: Conjunct[] = []) => {
      const order = time && ` ORDER BY ${time} ${direction === 1 ? "ASC" : "DESC"}`;
      const { where, params } = this.#compiler.compile(this.#heldBy(columns, conjuncts, within));
      return {
        sql: `(SELECT ${time ?? 1} FROM ${this.#by(name)} WHERE ${where}${order ?? ""} LIMIT 1 OFFSET ${route.most})`,
        params,
      };
    };
    const [emptied, looks] = [
      lookOf(route.emptied, null, ranges),
      route.values.map((one) => lookOf(one.read, one.time)),
    ];
    const row = await this.#prepare(
      `SELECT ${looks.map(({ sql }, idx) => `${sql} AS "${idx}"`).join(", ")} WHERE ${emptied.sql}`,
    ).get<Record<number, unknown>>(...looks.flatMap(({ params }) => params), ...emptied.params);
    if (!row) return null;
    const values = route.values.map((value, idx) => ({ ...value, next: row[idx] }));
    const few = values.find(({ next }) => next === null);
    if (few) return { ...read.of(this.#by(few.read.name)), isPart: false };
    const timed = values.find(({ time }) => time);
    if (!timed || !read.page || read.page.rows > route.most) return null;
    const until = { sql: `${timed.time} ${direction === 1 ? "<" : ">"} ?`, params: [timed.next] };
    return { ...read.of(this.#by(timed.read.name), until), isPart: true };
  }

  async #routeOf(plans: ReadPlans, sql: string, read: LookedRead, conjuncts: Conjunct[]): Promise<Route | null> {
    const version = plans.schemaVersion();
    if (version !== this.#version) this.#routes.clear();
    this.#version = version;
    const known = this.#routes.get(sql);
    if (known !== undefined) return known;
    //? A transaction that changes the schema reads by one no other connection knows yet.
    if (plans.plannedVersion() !== version) return null;
    const route = await this.#routeFrom(plans, sql, read, conjuncts);
    if (this.#version === version) ValueLook.#keep(this.#routes, ValueLook.#routesAtMost, sql, route);
    return route;
  }

  async #routeFrom(plans: ReadPlans, sql: string, read: LookedRead, conjuncts: Conjunct[]): Promise<Route | null> {
    const keys = plans.indexesOf(this.#table);
    const readOf = async (text: string) => IndexRead.of(await plans.explain(text), this.#table, keys);
    const columnsOf = (is: (part: Condition) => boolean) =>
      new Set(conjuncts.flatMap((part) => ("path" in part && is(part) ? [this.#compiler.fieldExpr(part.path)] : [])));
    const [empties, values] = [columnsOf(ValueLook.#isEmpty), columnsOf(ValueLook.#isValue)];
    const { where: filter, raws, joins } = this.#compiler.compile(read.query);
    //? What is written in SQL may name a field in a spelling of its own, which SQLite finds and this does not.
    if (raws.length || joins.length) return null;
    const namesOf = (column: string) => filter.split(column).length - 1;
    //? SQLite looks for one of two conditions on a column, and does not tell which.
    const isTold = ({ asked, columns }: IndexRead) =>
      !!asked.length &&
      columns.every((column) => {
        const { length } = conjuncts.filter((part) => this.#isOn(column, part));
        return namesOf(column) === length && (length === 1 || (!length && !asked.includes(column)));
      });
    const emptied = await readOf(sql);
    if (!emptied || !isTold(emptied) || !emptied.asked.every((column) => empties.has(column))) return null;
    //? A condition on the time of a page, at any depth, would leave its bound not the only one.
    const path = read.page?.by?.[0] ?? "";
    const time = ValueLook.#timed.has(path) && !namesOf(quoteIdent(path)) ? quoteIdent(path) : null;
    const found = new Map<string, ValueRead>();
    for (const [name, { columns, where }] of keys) {
      const lead = columns.find((column) => column !== quoteIdent("removedAt")) ?? "";
      if (where !== null || !values.has(lead)) continue;
      const by = await readOf(read.of(this.#by(name)).sql).catch(() => null);
      const held = by?.columns.join() ?? "";
      if (by && isTold(by) && !found.get(held)?.time) found.set(held, { read: by, time: by.isSorted ? null : time });
    }
    const most = read.page && !emptied.isSorted ? ValueLook.#mostToAPage : ValueLook.#mostToAnEnd;
    return found.size ? { emptied, values: [...found.values()], most } : null;
  }

  #by(index: string) {
    return `${quoteIdent(this.#table)} INDEXED BY ${quoteIdent(index)}`;
  }

  #isOn(column: string, part: Conjunct) {
    return "path" in part && this.#compiler.fieldExpr(part.path) === column;
  }

  /** What the filter asks of `columns`; a read of live rows does not name `removedAt`. */
  #heldBy(columns: readonly string[], conjuncts: Conjunct[], ranges: Conjunct[]): DocumentQuery {
    return documentQueryHelper.all(
      ...ranges.map(({ query }) => query),
      ...columns.map(
        (column) => conjuncts.find((part) => this.#isOn(column, part))?.query ?? documentQueryHelper.empty("removedAt"),
      ),
    );
  }
}
