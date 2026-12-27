import { baseDocumentColumns, type DocumentQuery, isDocumentQueryNode } from "akanjs/document";
import { type Condition, type Conjunct, FilterParts } from "./FilterParts";
import type { SortTerms } from "./IndexOrder";
import type { ListRoutes } from "./ListRoutes";
import type { QueryCompiler } from "./QueryCompiler";
import type { CountedIndex } from "./SqliteStatistics";

/** The first rows of a sort, 0 for all of them. */
export interface SortedRead {
  sort: SortTerms;
  rows: number;
}

export interface EmptyFieldRead {
  /** Whether the statement asks for live rows alone. */
  isLive: boolean;
  /** Absent where the order of the rows is all one. */
  page?: SortedRead;
  /** Fields the statement itself holds to one value beside the filter. */
  valued?: string[];
  /** Whether the statement names the rows another index gave, so that none is read in the order of the page instead. */
  isFound?: boolean;
}

/** What a filter asks of the columns of an index, each as the index has it. */
interface Asked {
  /** How many values. */
  values: Map<string, number>;
  /** The paths of those that are to be empty. */
  empties: Map<string, string>;
  ranges: Set<string>;
}

interface MisledRead {
  column: string;
  path: string;
  reads: IndexRead[];
  /** Absent for one side of an OR, whose reads come in no order. */
  page?: SortedRead;
}

interface IndexRead {
  columns: ReadonlySet<string>;
  isValued: boolean;
  isOrdered: boolean;
  /** The column behind those, where the filter asks for a stretch of it. */
  range: string | null;
  rows: number;
  told: number;
}

//? `sqlite_stat1` has one mean for all values of a field, and IS NULL passes for one of them: an index on a field that
//? nearly every row leaves empty looks like the narrowest there is, and is read from end to end. Bun's SQLite is built
//? without the samples (`stat4`) that would tell.
export class EmptyFields {
  //? A mean is of the rare values and the common ones, and a row found through an index and sorted costs four passed.
  static readonly #margin = 4;
  //? What SQLite expects of a range with one end, and with two.
  static readonly #bounded = 4;
  static readonly #ranged = 64;
  //? Measured on 3.43 and 3.51: above an eighth of a walk in order, SQLite takes that one over a few rows to sort.
  static readonly #sorted = 8;
  static readonly #nothing: Asked = { values: new Map(), empties: new Map(), ranges: new Set() };
  readonly #compiler: QueryCompiler;
  readonly #lists: ListRoutes;
  readonly #indexes: () => readonly CountedIndex[];

  constructor(compiler: QueryCompiler, lists: ListRoutes, indexes: () => readonly CountedIndex[]) {
    this.#compiler = compiler;
    this.#lists = lists;
    this.#indexes = indexes;
  }

  /** The fields a filter wants empty that SQLite is to look for in no index, since another one gives fewer rows. */
  passedOver(query: DocumentQuery | undefined, read: EmptyFieldRead): ReadonlySet<string> | undefined {
    const indexes = this.#indexes().filter(({ isLed }) => read.isLive || !isLed);
    if (!query || !indexes.some(({ empty }) => empty > EmptyFields.#margin)) return undefined;
    const conjuncts = FilterParts.of(query);
    if (!conjuncts.some((part) => EmptyFields.#anyOf(part) ?? ("path" in part && EmptyFields.#isEmpty(part))))
      return undefined;
    const asked = this.#askedOf(conjuncts, {
      ...EmptyFields.#nothing,
      values: new Map((read.valued ?? []).map((path) => [this.#compiler.fieldExpr(path), 1])),
    });
    const sides = this.#sidesOf(conjuncts, asked);
    if (![asked, ...sides].some(({ empties }) => empties.size)) return undefined;
    const { page } = read;
    const shortest = this.#readsOf(asked, indexes, page)
      .sort((one, other) => one.rows - other.rows)
      .at(0);
    if (!shortest) return undefined;
    const inAny = sides
      .flatMap((side) => this.#misledBy(side, indexes))
      .filter(({ column }) => !asked.empties.has(column));
    const misled = [...this.#misledBy(asked, indexes, page), ...inAny].filter((one) =>
      EmptyFields.#isLonger(one, shortest, indexes),
    );
    if (!misled.length) return undefined;
    const hidden = new Set(misled.map(({ column }) => column));
    const taken = this.#readsOf(EmptyFields.#without(asked, hidden), indexes, page)
      .sort((one, other) => EmptyFields.#costOf(one) - EmptyFields.#costOf(other) || other.rows - one.rows)
      .at(0);
    if (!taken) return undefined;
    const walked = this.#walkedInstead(taken, conjuncts, read, indexes);
    const passed = misled.filter((one) =>
      walked === null
        ? EmptyFields.#isLonger(one, taken, indexes)
        : EmptyFields.#isLongerThanWalk(one, walked, indexes),
    );
    return passed.length ? new Set(passed.map(({ path }) => path)) : undefined;
  }

  /** The reads that begin with an empty field, but for one SQLite sees a better index for that holds it as well. */
  #misledBy(side: Asked, indexes: readonly CountedIndex[], page?: SortedRead): MisledRead[] {
    const reads = this.#readsOf(side, indexes, page);
    return [...side.empties].flatMap(([column, path]) => {
      const holding = reads.filter(({ columns }) => columns.has(column));
      const led = holding.filter(({ isValued }) => !isValued);
      const others = [
        ...holding.filter(({ isValued }) => isValued),
        ...indexes
          .filter(({ where }) => where?.includes(`${column} IS NULL`))
          .flatMap((index) => this.#readOf(index, side, indexes, page) ?? []),
      ];
      const isServed = others.some((read) => led.every((other) => EmptyFields.#looksShorter(read, other)));
      return led.length && !isServed ? [{ column, path, reads: led, page }] : [];
    });
  }

  /** Whether each read by an empty field passes several times the rows of `other`. */
  static #isLonger({ reads, page }: MisledRead, other: IndexRead, indexes: readonly CountedIndex[]) {
    const live = Math.max(...indexes.map(({ rows }) => rows));
    return reads.every(({ rows, range, isOrdered }) => {
      const found = range && range !== other.range ? rows / EmptyFields.#ranged : rows;
      const isCut = !!page?.rows && isOrdered && !other.isOrdered;
      const passed = isCut ? Math.min(found, (page.rows * live) / other.rows) : found;
      return other.rows * EmptyFields.#margin < passed;
    });
  }

  /**
   * Whether each read by an empty field sorts most of the table, and many times the rows that are passed in order until
   * the page is full.
   */
  static #isLongerThanWalk({ reads }: MisledRead, walked: number, indexes: readonly CountedIndex[]) {
    const least = Math.max(walked * EmptyFields.#sorted, ...indexes.map(({ rows }) => rows / 2));
    return reads.every(({ rows, range, isOrdered }) => !range && !isOrdered && least < rows);
  }

  /**
   * The rows SQLite would pass in the order of an index rather than sort those of `read`, until the page is full; null
   * where it takes `read`.
   */
  #walkedInstead(
    { isOrdered, told }: IndexRead,
    conjuncts: Conjunct[],
    { page, valued, isFound }: EmptyFieldRead,
    indexes: readonly CountedIndex[],
  ): number | null {
    if (!page || isOrdered || isFound) return null;
    const isWalked = indexes.some(
      ({ order, walk, where, isLed }) =>
        where === null &&
        this.#isOrdered(order, page.sort) &&
        told * EmptyFields.#sorted > walk * EmptyFields.#removalOf(isLed),
    );
    if (!isWalked) return null;
    //? Two values may have no row in common, and the walk for a page that never fills ends with the table.
    const values = conjuncts.filter((part) => "path" in part && !EmptyFields.#isEmpty(part)).length;
    if (!page.rows || valued || values > 1) return Number.POSITIVE_INFINITY;
    return page.rows / this.#shareOfAll(conjuncts, indexes);
  }

  /** The reads by the first columns of an index of all rows, and those by an id. */
  #readsOf(asked: Asked, indexes: readonly CountedIndex[], page?: SortedRead): IndexRead[] {
    const ids = asked.values.get(this.#compiler.fieldExpr("id"));
    return [
      ...(ids
        ? [{ columns: new Set<string>(), isValued: true, isOrdered: !page, range: null, rows: ids, told: ids }]
        : []),
      ...indexes.flatMap((index) => (index.where === null ? (this.#readOf(index, asked, indexes, page) ?? []) : [])),
    ];
  }

  static #without(asked: Asked, hidden: ReadonlySet<string>): Asked {
    return { ...asked, empties: new Map([...asked.empties].filter(([column]) => !hidden.has(column))) };
  }

  /** What a read by the first columns of an index comes to; null where the filter asks for none of them. */
  #readOf(index: CountedIndex, asked: Asked, indexes: readonly CountedIndex[], page?: SortedRead): IndexRead | null {
    const columns = new Set<string>();
    let [rows, times, told, isValued] = [index.rows, 1, EmptyFields.#removalOf(index.isLed), false];
    for (const [at, column] of index.columns.entries()) {
      const values = asked.values.get(column);
      if (values === undefined && !asked.empties.has(column)) break;
      columns.add(column);
      if (values !== undefined) {
        times *= values;
        rows = Math.min(rows, (index.matches[at] ?? 1) * times);
        isValued = true;
      } else {
        told *= 2;
        if (!isValued) rows *= at ? EmptyFields.#shareOf(column, indexes) : index.empty / Math.max(1, index.rows);
      }
    }
    if (!columns.size && index.where === null) return null;
    const next = index.columns[columns.size];
    return {
      columns,
      isValued,
      isOrdered: !page || (times === 1 && this.#isOrdered(index.order.slice(columns.size), page.sort)),
      range: next !== undefined && asked.ranges.has(next) ? next : null,
      rows,
      told: told * times * (index.told[columns.size - 1] ?? index.rows),
    };
  }

  //? SQLite takes an IS NULL, here that of `removedAt`, for twice what it was told.
  static #removalOf(isLed: boolean) {
    return isLed ? 2 : 1;
  }

  static #shareOf(column: string, indexes: readonly CountedIndex[], values?: number) {
    const led = indexes.find(({ columns, where }) => where === null && columns[0] === column);
    if (!led?.rows) return 0;
    return values ? Math.min(1, ((led.matches[0] ?? 1) * values) / led.rows) : led.empty / led.rows;
  }

  /** The share of the rows that answer each of `conjuncts`, were they independent; 0 where one was never counted. */
  #shareOfAll(conjuncts: Conjunct[], indexes: readonly CountedIndex[]): number {
    return conjuncts.reduce((share, part) => {
      if ("path" in part) {
        const column = this.#compiler.fieldExpr(part.path);
        if (EmptyFields.#isEmpty(part)) return share * EmptyFields.#shareOf(column, indexes);
        const values = this.#valuesOf(part);
        return values ? share * EmptyFields.#shareOf(column, indexes, values) : 0;
      }
      const shares = EmptyFields.#anyOf(part)?.map((query) => this.#shareOfAll(FilterParts.of(query), indexes));
      return share * Math.max(0, ...(shares ?? []));
    }, 1);
  }

  /** By what SQLite was told, with the sort of the rows. */
  static #costOf({ told, range, isOrdered }: IndexRead) {
    return (told / (range ? EmptyFields.#bounded : 1)) * (isOrdered ? 1 : EmptyFields.#margin);
  }

  /** Whether SQLite takes the first for no longer than the second. */
  static #looksShorter(one: IndexRead, other: IndexRead) {
    const told = other.columns.isSubsetOf(one.columns) ? Math.min(one.told, other.told) : one.told;
    return EmptyFields.#costOf({ ...one, told }) <= EmptyFields.#costOf(other);
  }

  #isOrdered(order: string[], sort: SortTerms) {
    const ways = new Set<number>();
    for (const [at, [path, direction]] of sort.entries()) {
      const column = order[at];
      if (column === undefined && path === "id" && at) break;
      const expr = this.#compiler.fieldExpr(path);
      if (column !== expr && column !== `${expr} DESC`) return false;
      ways.add(column === expr ? direction : -direction);
    }
    return ways.size === 1;
  }

  /** What each side of every `q.any()` asks beside the rest of the filter. */
  #sidesOf(conjuncts: Conjunct[], asked: Asked): Asked[] {
    return conjuncts.flatMap((part) =>
      (EmptyFields.#anyOf(part) ?? []).flatMap((query) => {
        const others = FilterParts.of(query);
        const side = this.#askedOf(others, asked);
        return [side, ...this.#sidesOf(others, side)];
      }),
    );
  }

  #askedOf(conjuncts: Conjunct[], besides: Asked): Asked {
    const asked: Asked = {
      values: new Map(besides.values),
      empties: new Map(besides.empties),
      ranges: new Set(besides.ranges),
    };
    for (const part of conjuncts) {
      if (!("path" in part) || part.path === "removedAt") continue;
      const column = this.#compiler.fieldExpr(part.path);
      if (EmptyFields.#isEmpty(part)) asked.empties.set(column, part.path);
      else {
        const values = this.#valuesOf(part);
        if (values) asked.values.set(column, Math.min(values, asked.values.get(column) ?? values));
        else if (this.#lists.holdOf(part.path, part.node) === "stretch") asked.ranges.add(column);
      }
    }
    return asked;
  }

  static #anyOf(part: Conjunct): readonly DocumentQuery[] | undefined {
    if ("path" in part || !isDocumentQueryNode(part.query) || part.query.kind !== "any") return undefined;
    return part.query.queries;
  }

  static #isEmpty({ path, node: { op, value } }: Condition) {
    return !baseDocumentColumns.has(path) && (op === "empty" || op === "missing" || (op === "eq" && value === null));
  }

  #valuesOf({ path, node }: Condition): number | null {
    const listed = node.op === "oneOf" && Array.isArray(node.value) ? new Set(node.value).size : 1;
    if (path === "id") return node.op === "eq" || node.op === "oneOf" ? listed : null;
    const hold = this.#lists.holdOf(path, node);
    return hold === "one" || hold === "several" ? listed : null;
  }
}
