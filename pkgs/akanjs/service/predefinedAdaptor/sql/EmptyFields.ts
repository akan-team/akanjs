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
  /** Those that are to have another value: a list looks for the few that do, by an index of some rows too. */
  others: Set<string>;
}

/** What a filter asks of every row, and each side of its every `q.any()` beside that. */
interface AskedParts {
  asked: Asked;
  anys: AskedParts[][];
}

interface EmptyRead {
  column: string;
  path: string;
  reads: IndexRead[];
  /** Whether SQLite sees a better index that holds the field as well. */
  isServed: boolean;
  /** Absent for one side of an OR, whose reads come in no order. */
  page?: SortedRead;
}

interface IndexRead {
  columns: ReadonlySet<string>;
  isValued: boolean;
  isOrdered: boolean;
  /** Whether the index leaves the id out, by which rows of one time are sorted. */
  isTied: boolean;
  /** The column behind those, where the filter asks for a stretch of it. */
  range: string | null;
  /** At most, where no index told how many rows leave a later column empty. */
  rows: number;
  isUnsure: boolean;
  told: number;
}

//? `sqlite_stat1` has one mean for all values of a field, and IS NULL passes for one of them: an index on a field that
//? nearly every row leaves empty looks like the narrowest there is, and is read from end to end. Bun's SQLite is built
//? without the samples (`stat4`) that would tell.
export class EmptyFields {
  //? A mean is of the rare values and the common ones, and a row found through an index and sorted costs four passed.
  static readonly #margin = 4;
  //? Of two that look alike it takes the one that leaves nothing to sort.
  static readonly #tied = 1.1;
  //? What part SQLite expects of a range with one end, and at least, and with two ends.
  static readonly #bounded = 4;
  static readonly #leastOfRange = 2;
  static readonly #ranged = 64;
  //? Measured on 3.43 and 3.51: above an eighth of a walk in order, SQLite takes that one over a few rows to sort.
  static readonly #sorted = 8;
  //? Measured on both as well: above a quarter of it, for a page this short with the rows of one time alone to sort.
  static readonly #shortPage = 20;
  //? Passing so many takes up to 2 ms where they are far apart in the table.
  static readonly #filledAtMost = 1000;
  //? Each is weighed against every index: with 30 of them, 64 take a quarter of a millisecond and a thousand take 13.
  static readonly #conditionsAtMost = 64;
  static readonly #nothing: Asked = { values: new Map(), empties: new Map(), ranges: new Set(), others: new Set() };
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
    if (EmptyFields.#leftOf(conjuncts, EmptyFields.#conditionsAtMost) < 0) return undefined;
    const parts = this.#partsOf(conjuncts, {
      ...EmptyFields.#nothing,
      values: new Map((read.valued ?? []).map((path) => [this.#compiler.fieldExpr(path), 1])),
    });
    const { asked } = parts;
    const { page } = read;
    const shortest = this.#readsOf(asked, indexes, page)
      .sort((one, other) => one.rows - other.rows)
      .at(0);
    if (!shortest) return undefined;
    const misled = this.#longerIn(parts, shortest, indexes, page).filter(({ isServed }) => !isServed);
    if (!misled.length) return undefined;
    const hidden = new Set(misled.map(({ column }) => column));
    const [taken, ...rivals] = this.#likelyOf(EmptyFields.#without(parts, hidden), indexes, page);
    if (!taken) return undefined;
    const walked = this.#walkedInstead(taken, conjuncts, read, indexes);
    const passed = misled.filter((one) =>
      walked === null
        ? [taken, ...rivals].every(
            (other) =>
              EmptyFields.#isLonger(one, other, indexes) &&
              (read.isFound || !EmptyFields.#mayFillLate(one, other, indexes)),
          )
        : EmptyFields.#isLongerThanWalk(one, walked, indexes),
    );
    if (!passed.length) return undefined;
    return new Set([...passed.map(({ path }) => path), ...EmptyFields.#behindOthers(asked, taken, indexes)]);
  }

  /**
   * The empty fields that come after one nothing is asked of. SQLite would now look for them at every value of that one,
   * which passes no fewer rows than the index it was kept from.
   */
  static #behindOthers({ values, empties }: Asked, taken: IndexRead, indexes: readonly CountedIndex[]): string[] {
    const live = Math.max(...indexes.map(({ rows }) => rows));
    return [...empties].flatMap(([column, path]) => {
      //? An index of the empty rows alone answers no filter that hides the field.
      if (indexes.some(({ where }) => where?.includes(`${column} IS NULL`))) return [];
      const isBehind = indexes.some(({ columns }) =>
        columns.slice(0, Math.max(0, columns.indexOf(column))).some((one) => !values.has(one) && !empties.has(one)),
      );
      const rows = live * (EmptyFields.#shareOf(column, indexes) ?? 1);
      return isBehind && !taken.columns.has(column) && taken.rows * EmptyFields.#margin < rows ? [path] : [];
    });
  }

  /** The reads by an empty field that are longer than `other`, but where each side of a `q.any()` cuts them short. */
  #longerIn(
    { asked, anys }: AskedParts,
    other: IndexRead,
    indexes: readonly CountedIndex[],
    page?: SortedRead,
  ): EmptyRead[] {
    const longer = this.#emptiesOf(asked, indexes, page).filter((one) => EmptyFields.#isLonger(one, other, indexes));
    const inAnys = anys.map((sides) => sides.map((side) => this.#longerIn(side, other, indexes)));
    const isCut = (column: string) =>
      inAnys.some((sides) => !sides.some((side) => side.some((one) => one.column === column)));
    return [
      ...longer.filter(({ column }) => !isCut(column)),
      ...inAnys.flat(2).filter(({ column }) => !asked.empties.has(column)),
    ];
  }

  /** The reads that begin with an empty field, by field. */
  #emptiesOf(side: Asked, indexes: readonly CountedIndex[], page?: SortedRead): EmptyRead[] {
    const reads = this.#readsOf(side, indexes, page);
    const parts = indexes
      .filter((index) => EmptyFields.#holdsAsked(index, side))
      .flatMap((index) => {
        const read = this.#readOf(index, side, indexes, page);
        return read ? [{ read, where: index.where }] : [];
      });
    return [...side.empties].flatMap(([column, path]) => {
      const holding = [
        ...reads.filter(({ columns }) => columns.has(column)),
        ...parts.flatMap(({ read, where }) =>
          read.columns.has(column) || where?.includes(`${column} IS NULL`) ? [read] : [],
        ),
      ];
      const led = holding.filter(({ isValued }) => !isValued);
      const isServed = holding.some(
        (read) => read.isValued && led.every((other) => EmptyFields.#looksShorter(read, other)),
      );
      return led.length ? [{ column, path, reads: led, isServed, page }] : [];
    });
  }

  /** Whether the rows an index holds a part of are those `asked` leaves or gives a value. */
  static #holdsAsked({ where }: CountedIndex, { values, empties, ranges }: Asked) {
    if (where === null) return false;
    const isHeld = [...values.keys(), ...ranges].some((column) => where.includes(`${column} IS NOT NULL`));
    return isHeld || [...empties.keys()].some((column) => where.includes(`${column} IS NULL`));
  }

  /** Whether each read by an empty field passes several times the rows of `other`. */
  static #isLonger({ reads, page }: EmptyRead, other: IndexRead, indexes: readonly CountedIndex[]) {
    const live = Math.max(...indexes.map(({ rows }) => rows));
    return reads.every(({ rows, isUnsure, range, isOrdered }) => {
      const found = range && range !== other.range ? rows / EmptyFields.#ranged : rows;
      const isCut = !!page?.rows && isOrdered && !other.isOrdered;
      const passed = isCut ? Math.min(found, (page.rows * live) / other.rows) : found;
      return !isUnsure && other.rows * EmptyFields.#margin < passed;
    });
  }

  /**
   * Whether both give their rows in the order of the page, and those `other` finds filled may all come before the empty
   * ones, as in a queue read from its oldest row on. No figure tells where they are.
   */
  static #mayFillLate({ column, reads, page }: EmptyRead, other: IndexRead, indexes: readonly CountedIndex[]) {
    if (!page?.rows || !other.isOrdered || !reads.some(({ isOrdered }) => isOrdered)) return false;
    return other.rows * (1 - (EmptyFields.#shareOf(column, indexes) ?? 0)) > EmptyFields.#filledAtMost;
  }

  /**
   * Whether each read by an empty field sorts most of the table, and many times the rows that are passed in order until
   * the page is full.
   */
  static #isLongerThanWalk({ reads }: EmptyRead, walked: number, indexes: readonly CountedIndex[]) {
    const least = Math.max(walked * EmptyFields.#sorted, ...indexes.map(({ rows }) => rows / 2));
    return reads.every(({ rows, isUnsure, range, isOrdered }) => !isUnsure && !range && !isOrdered && least < rows);
  }

  /**
   * The rows SQLite would pass in the order of an index rather than sort those of `read`, until the page is full; null
   * where it takes `read`.
   */
  #walkedInstead(
    { isOrdered, isTied, told }: IndexRead,
    conjuncts: Conjunct[],
    { page, valued, isFound }: EmptyFieldRead,
    indexes: readonly CountedIndex[],
  ): number | null {
    if (!page || isFound || (isOrdered && !isTied)) return null;
    //? The rows of one time alone are half the sorting.
    const sorted = EmptyFields.#sorted / (isOrdered && page.rows <= EmptyFields.#shortPage ? 2 : 1);
    //? For a page, an index in order is only left for one that holds the id as well.
    const isIdNeeded = isOrdered && page.rows > 0;
    const isWalked = indexes.some(
      ({ order, walk, where, isLed }) =>
        where === null &&
        this.#isOrdered(order, page.sort) &&
        !(isIdNeeded && this.#isTied(order, page.sort)) &&
        told * sorted > walk * EmptyFields.#removalOf(isLed),
    );
    if (!isWalked) return null;
    //? Two values may have no row in common, and the walk for a page that never fills ends with the table.
    const values = conjuncts.filter((part) => "path" in part && !EmptyFields.#isEmpty(part)).length;
    if (!page.rows || valued || values > 1) return Number.POSITIVE_INFINITY;
    return page.rows / this.#shareOfAll(conjuncts, indexes);
  }

  /** The reads by the first columns of an index of all rows, those of a stretch of it if asked for, and those by an id. */
  #readsOf(
    asked: Asked,
    indexes: readonly CountedIndex[],
    page?: SortedRead,
    { stretches = false }: { stretches?: boolean } = {},
  ): IndexRead[] {
    const ids = asked.values.get(this.#compiler.fieldExpr("id"));
    return [
      ...(ids
        ? [
            {
              columns: new Set<string>(),
              isValued: true,
              isOrdered: !page,
              isTied: false,
              isUnsure: false,
              range: null,
              rows: ids,
              told: ids,
            },
          ]
        : []),
      ...indexes
        .flatMap((index) => (index.where === null ? (this.#readOf(index, asked, indexes, page) ?? []) : []))
        .filter(({ columns }) => stretches || columns.size),
    ];
  }

  static #without({ asked, anys }: AskedParts, hidden: ReadonlySet<string>): AskedParts {
    return {
      asked: { ...asked, empties: new Map([...asked.empties].filter(([column]) => !hidden.has(column))) },
      anys: anys.map((sides) => sides.map((side) => EmptyFields.#without(side, hidden))),
    };
  }

  /**
   * The read SQLite would take, and those it takes instead where the sort of their rows costs it less than told here. Of
   * two that look alike the longer one is first; a stretch and a `q.any()` count with all the rows they may come to.
   */
  #likelyOf(parts: AskedParts, indexes: readonly CountedIndex[], page?: SortedRead): IndexRead[] {
    const reads = [
      ...this.#readsOf(parts.asked, indexes, page, { stretches: true }),
      ...parts.anys.flatMap((sides) => this.#readOfAny(sides, indexes, page) ?? []),
    ].sort((one, other) => EmptyFields.#costOf(one) - EmptyFields.#costOf(other) || other.rows - one.rows);
    const least = reads[0] ? EmptyFields.#costOf(reads[0]) : 0;
    return reads.filter((read, idx) => !idx || EmptyFields.#costUnsorted(read) <= least);
  }

  /** Null where a side leads to no index: then the others are of no use either. */
  #readOfAny(sides: AskedParts[], indexes: readonly CountedIndex[], page?: SortedRead): IndexRead | null {
    const each = sides.flatMap((side) => this.#likelyOf(side, indexes).at(0) ?? []);
    if (each.length < sides.length) return null;
    return {
      columns: new Set(),
      isValued: true,
      isOrdered: !page,
      isTied: false,
      isUnsure: false,
      range: null,
      rows: each.reduce((sum, { rows }) => sum + rows, 0),
      told: each.reduce((sum, read) => sum + EmptyFields.#costUnsorted(read), 0),
    };
  }

  /** What a read by the first columns of an index comes to; null where the filter asks for none of them. */
  #readOf(index: CountedIndex, asked: Asked, indexes: readonly CountedIndex[], page?: SortedRead): IndexRead | null {
    const columns = new Set<string>();
    let [rows, times, told] = [index.rows, 1, EmptyFields.#removalOf(index.isLed)];
    let [isValued, isEmptied, isUnsure] = [false, false, false];
    for (const [at, column] of index.columns.entries()) {
      const values = asked.values.get(column);
      if (values === undefined && !asked.empties.has(column)) break;
      columns.add(column);
      if (values !== undefined) {
        times *= values;
        //? What was counted of one value of a later column leaves the empty rows out (`SqliteRunLengths`).
        rows = isEmptied
          ? rows * (EmptyFields.#shareOf(column, indexes, values) ?? 1)
          : Math.min(rows, (index.matches[at] ?? 1) * times);
        isValued = true;
      } else {
        told *= 2;
        const share = at ? EmptyFields.#shareOf(column, indexes) : index.empty / Math.max(1, index.rows);
        if (!isValued) rows *= share ?? 1;
        isUnsure ||= share === null;
        isEmptied = true;
      }
    }
    const [next, order] = [index.columns[columns.size], index.order.slice(columns.size)];
    const isCut = asked.ranges.has(next ?? "") || (index.where !== null && asked.others.has(next ?? ""));
    const range = isCut ? (next ?? null) : null;
    if (!columns.size && index.where === null && !range) return null;
    return {
      columns,
      isValued,
      isOrdered: !page || (times === 1 && this.#isOrdered(order, page.sort)),
      isTied: !!page && this.#isTied(order, page.sort),
      range,
      rows,
      isUnsure,
      told: told * times * (index.told[columns.size - 1] ?? index.walk),
    };
  }

  //? SQLite takes an IS NULL, here that of `removedAt`, for twice what it was told.
  static #removalOf(isLed: boolean) {
    return isLed ? 2 : 1;
  }

  /** Null where no index told. */
  static #shareOf(column: string, indexes: readonly CountedIndex[], values?: number): number | null {
    const led = indexes.find(({ columns, where }) => where === null && columns[0] === column);
    if (!led?.rows) return null;
    return values ? Math.min(1, ((led.matches[0] ?? 1) * values) / led.rows) : led.empty / led.rows;
  }

  /** The share of the rows that answer each of `conjuncts`, were they independent; 0 where one was never counted. */
  #shareOfAll(conjuncts: Conjunct[], indexes: readonly CountedIndex[]): number {
    return conjuncts.reduce((share, part) => {
      if ("path" in part) {
        const column = this.#compiler.fieldExpr(part.path);
        if (EmptyFields.#isEmpty(part)) return share * (EmptyFields.#shareOf(column, indexes) ?? 0);
        const values = this.#valuesOf(part);
        return values ? share * (EmptyFields.#shareOf(column, indexes, values) ?? 0) : 0;
      }
      const shares = EmptyFields.#anyOf(part)?.map((query) => this.#shareOfAll(FilterParts.of(query), indexes));
      return share * Math.max(0, ...(shares ?? []));
    }, 1);
  }

  /** By what SQLite was told, with the sort of the rows. */
  static #costOf(read: IndexRead) {
    const sorting = read.isOrdered ? (read.isTied ? EmptyFields.#tied : 1) : EmptyFields.#margin;
    return EmptyFields.#costUnsorted(read) * sorting;
  }

  static #costUnsorted({ told, range }: IndexRead) {
    return range ? Math.min(told, Math.max(EmptyFields.#leastOfRange, told / EmptyFields.#bounded)) : told;
  }

  /** Whether SQLite takes the first for no longer than the second. */
  static #looksShorter(one: IndexRead, other: IndexRead) {
    const told = other.columns.isSubsetOf(one.columns) ? Math.min(one.told, other.told) : one.told;
    return EmptyFields.#costOf({ ...one, told }) <= EmptyFields.#costOf(other);
  }

  /** Whether the index leaves the id out, by which rows of one time are sorted. */
  #isTied(order: string[], sort: SortTerms) {
    return !order[sort.length - 1]?.startsWith(this.#compiler.fieldExpr("id"));
  }

  #isOrdered(order: string[], sort: SortTerms) {
    const ways = new Set<number>();
    for (const [at, [path, direction]] of sort.entries()) {
      const column = order[at];
      const expr = this.#compiler.fieldExpr(path);
      if (path === "id" && at && !column?.startsWith(expr)) break;
      if (column !== expr && column !== `${expr} DESC`) return false;
      ways.add(column === expr ? direction : -direction);
    }
    return ways.size === 1;
  }

  /** A side of one `q.any()` is asked for a stretch as well that each side of another one asks for. */
  #partsOf(conjuncts: Conjunct[], besides: Asked): AskedParts {
    const asked = this.#askedOf(conjuncts, besides);
    const anys = conjuncts.flatMap((part) => {
      const sides = EmptyFields.#anyOf(part);
      return sides?.length ? [sides.map((side) => FilterParts.of(side))] : [];
    });
    const stretches = anys.map((sides) =>
      sides
        .map((side) => this.#askedOf(side, EmptyFields.#nothing).ranges)
        .reduce((shared, ranges) => shared.intersection(ranges)),
    );
    const besidesOf = (at: number) => {
      const others = stretches.flatMap((ranges, idx) => (idx === at ? [] : [...ranges]));
      return others.length ? { ...asked, ranges: new Set([...asked.ranges, ...others]) } : asked;
    };
    return { asked, anys: anys.map((sides, at) => sides.map((side) => this.#partsOf(side, besidesOf(at)))) };
  }

  #askedOf(conjuncts: Conjunct[], besides: Asked): Asked {
    const asked: Asked = {
      values: new Map(besides.values),
      empties: new Map(besides.empties),
      ranges: new Set(besides.ranges),
      others: new Set(besides.others),
    };
    for (const part of conjuncts) {
      if (!("path" in part) || part.path === "removedAt") continue;
      const column = this.#compiler.fieldExpr(part.path);
      if (EmptyFields.#isEmpty(part)) asked.empties.set(column, part.path);
      else {
        const values = this.#valuesOf(part);
        if (values) asked.values.set(column, Math.min(values, asked.values.get(column) ?? values));
        else if (this.#lists.holdOf(part.path, part.node) === "stretch") asked.ranges.add(column);
        else if (part.node.op === "ne" || part.node.op === "notOneOf") asked.others.add(column);
      }
    }
    return asked;
  }

  /** What is left of `most` once each condition took one, below 0 where there are more. */
  static #leftOf(conjuncts: Conjunct[], most: number): number {
    let left = most - conjuncts.length;
    for (const side of conjuncts.flatMap((part) => EmptyFields.#anyOf(part) ?? [])) {
      if (left < 0) break;
      left = EmptyFields.#leftOf(FilterParts.of(side), left);
    }
    return left;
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
