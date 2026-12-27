import {
  baseDocumentColumns,
  type DocumentIndexDescriptor,
  type DocumentOperatorNode,
  type DocumentQuery,
  documentQueryHelper,
  type DocumentSchema,
} from "akanjs/document";
import { DeclaredIndexes } from "./DeclaredIndexes";
import { type Condition, type Conjunct, FilterParts, type Written } from "./FilterParts";
import { IndexOrder } from "./IndexOrder";
import { otherValuesOf } from "./otherValues";
import { compileIndexPredicate, type QueryCompiler } from "./QueryCompiler";
import type { IndexedRows, SqlFrag } from "./types";
import { encodeSqlValue, holdsObject, inlineParams } from "./values";

/** What a condition leaves of an index on its field: the rows of one value, of each of several, a stretch, or several. */
type Hold = "one" | "several" | "stretch" | "stretches";

interface Held {
  hold: Hold;
  conditions: Condition[];
  stretches?: DocumentQuery[];
}

export interface IndexRoute {
  /** The filtered fields the index narrows by, and what an index of part of the rows leaves out beside them. */
  paths: ReadonlySet<string>;
  /** The conditions it answers by itself. */
  held: SqlFrag;
  /** The same, one for each stretch of the index it is read in where that is more than one; no row meets two. */
  stretches: SqlFrag[] | null;
  /** The order the index gives its rows in, null beside a list of values: Postgres 16 and older sort what those find. */
  order: string | null;
  /** The condition of an index of part of the rows, as its definition has it. */
  known: string | null;
  /** The rest of the filter. */
  rest: DocumentQuery;
  /** Whether it reads the rows of one value of each field. */
  isExact: boolean;
  /** How many comparisons `held` makes on the columns of the index. */
  terms: number;
}

export interface Routes {
  /** The indexes in the order of the sort that the filter leads to, none of them narrower than another in every field. */
  walks: IndexRoute[];
  /** The others that narrow the filter, whose rows are sorted. */
  narrow: IndexRoute[];
}

/** The declared indexes a sorted list can be read through, where the number of matches decides which is the shorter. */
export class ListRoutes {
  static readonly #stretches = new Set(["gt", "gte", "lt", "lte", "between"]);
  //? Any other key ties many rows, one most of them leave empty above all, and an index without the id sorts them all.
  static readonly #untied = new Set(["createdAt", "updatedAt", "id"]);
  readonly #indexes: DocumentIndexDescriptor[];
  readonly #compiler: QueryCompiler;

  constructor(schema: DocumentSchema, compiler: QueryCompiler) {
    this.#indexes = schema.indexes.filter(DeclaredIndexes.builds);
    this.#compiler = compiler;
  }

  /**
   * Null where one index is known to be the shorter: no range and no list in the filter, or a value one row has. An
   * index of the rows that leave a field of `passedOver` empty is no route: SQLite would read them all by that field.
   */
  of(
    query: DocumentQuery | undefined,
    sort: Record<string, 1 | -1>,
    passedOver?: () => ReadonlySet<string> | undefined,
  ): Routes | null {
    const conjuncts = FilterParts.of(query ?? {});
    const held = this.#withOtherValues(this.#heldOf(conjuncts), conjuncts);
    if (!held || ![...held.values()].some(({ hold }) => hold !== "one")) return null;
    const indexes = this.#indexesBesides(passedOver);
    const walks = this.#walksOf(conjuncts, held, sort, indexes);
    if (!walks.length) return null;
    const narrow = this.#narrowOf(conjuncts, held, walks, indexes);
    const walked = new Set(walks.flatMap(({ paths }) => [...paths]));
    const isUncertain = narrow.some(({ paths }) =>
      [...paths].some((path) => !walked.has(path) && held.get(path)?.hold !== "one"),
    );
    return isUncertain && !this.#isSingle(held) ? { walks, narrow } : null;
  }

  /**
   * The index of the sort alone, for a filter no index is known to narrow; null for any other. One may answer it all the
   * same, as for a field left out or an element of a list. It gives every match to be sorted, and those can be most rows.
   */
  unserved(query: DocumentQuery | undefined, sort: Record<string, 1 | -1>): Routes | null {
    const routes = this.besides(query ?? {}, new Set(), sort);
    const [walk] = routes?.walks ?? [];
    return routes && walk && !routes.narrow.length && !walk.paths.size ? routes : null;
  }

  /** The indexes that narrow a filter by a condition on none of `paths`, and those in the order of its sort. */
  besides(query: DocumentQuery, paths: ReadonlySet<string>, sort: Record<string, 1 | -1>): Routes | null {
    const conjuncts = FilterParts.of(query);
    const held = this.#heldOf(conjuncts);
    if (!held) return null;
    return { narrow: this.#narrowOf(conjuncts, held, [{ paths }]), walks: this.#walksOf(conjuncts, held, sort) };
  }

  /** What each index narrows a filter to, whatever its sort; the primary key alone for a filter that names ids. */
  rowsBy(query: DocumentQuery, table: string): IndexedRows[] {
    const byId = FilterParts.of(query).filter(
      (part) => "path" in part && part.path === "id" && ["eq", "oneOf"].includes(part.node.op),
    );
    if (byId.length) {
      const { where, params } = this.#compiler.compile(documentQueryHelper.all(...byId.map((part) => part.query)));
      return [(columns) => ({ sql: `SELECT ${columns} FROM ${table} WHERE ${where}`, params })];
    }
    const { narrow = [] } = this.besides(query, new Set(), {}) ?? {};
    return narrow.map((route) => (columns) => ListRoutes.rowsOf(route, table, columns));
  }

  //? One statement for each stretch: over a condition that joins them with OR, SQLite reads the whole index and Postgres
  //? marks every row it finds before it gives the first.
  static rowsOf(route: IndexRoute, table: string, columns: string): SqlFrag {
    return ListRoutes.#readsOf(route, (sql) => `SELECT ${columns} FROM ${table} WHERE ${sql}`);
  }

  /** As many of its rows as an answer to "more than `most`?" needs, in the order of the index. */
  static someOf(route: IndexRoute, table: string, most: number): SqlFrag {
    const ends = `${route.order ? ` ORDER BY ${route.order}` : ""} LIMIT ${most + 1}`;
    return ListRoutes.#readsOf(route, (sql) => `(SELECT 1 FROM ${table} WHERE ${sql}${ends})`);
  }

  static #readsOf({ held, stretches }: IndexRoute, read: (condition: string) => string): SqlFrag {
    const reads = stretches ?? [held];
    return {
      sql: reads.map(({ sql }) => read(sql)).join(" UNION ALL "),
      params: reads.flatMap(({ params }) => params),
    };
  }

  #indexesBesides(passedOver?: () => ReadonlySet<string> | undefined) {
    const paths = this.#indexes.some(({ where }) => where) ? passedOver?.() : undefined;
    if (!paths) return this.#indexes;
    const isPassedOver = (part: Conjunct) => "path" in part && paths.has(part.path);
    return this.#indexes.filter(({ where }) => !where || !FilterParts.of(where).some(isPassedOver));
  }

  #walksOf(
    conjuncts: Conjunct[],
    held: Map<string, Held>,
    sort: Record<string, 1 | -1>,
    indexes = this.#indexes,
  ): IndexRoute[] {
    const keys = Object.keys(sort);
    if (!keys.length) return [];
    const last = keys[keys.length - 1];
    const terms = Object.entries(sort);
    const ordered = ListRoutes.#untied.has(last) ? terms : [...terms, ["id", sort[last]] as const];
    const walks = indexes.flatMap((index) => {
      const at = IndexOrder.placeOf(index, ordered);
      if (at < 0 || !IndexOrder.wayOf(index, ordered)) return [];
      const lead = Object.keys(index.fields).slice(0, at);
      if (!lead.every((column) => column === "removedAt" || held.get(column)?.hold === "one")) return [];
      const isReached = held.has(keys[0]) && !held.get(keys[0])?.stretches;
      return this.#routeOf(index, isReached ? [...lead, keys[0]] : lead, conjuncts, held) ?? [];
    });
    return ListRoutes.#widest(walks);
  }

  #narrowOf(
    conjuncts: Conjunct[],
    held: Map<string, Held>,
    walks: Pick<IndexRoute, "paths">[],
    indexes = this.#indexes,
  ): IndexRoute[] {
    const narrow = indexes.flatMap((index) => {
      const columns = ListRoutes.#narrowed(Object.keys(index.fields), held);
      const isNarrowed = columns.some((column) => column !== "removedAt");
      return (isNarrowed && this.#routeOf(index, columns, conjuncts, held)) || [];
    });
    return ListRoutes.#widest(narrow).filter(({ paths }) => !walks.some((walk) => paths.isSubsetOf(walk.paths)));
  }

  static #widest(routes: IndexRoute[]): IndexRoute[] {
    return routes
      .filter(({ paths }, idx) =>
        routes.every(
          (other, at) => at === idx || !paths.isSubsetOf(other.paths) || (other.paths.size === paths.size && idx < at),
        ),
      )
      .sort((a, b) => b.paths.size - a.paths.size);
  }

  static #narrowed(columns: string[], held: Map<string, Held>): string[] {
    const reached: string[] = [];
    for (const column of columns) {
      const hold = column === "removedAt" ? "one" : held.get(column)?.hold;
      if (!hold) break;
      reached.push(column);
      if (hold === "stretch" || hold === "stretches") break;
    }
    return reached;
  }

  /** Null for an index of part of the rows that the filter may match others of. */
  #routeOf(
    index: DocumentIndexDescriptor,
    columns: string[],
    conjuncts: Conjunct[],
    held: Map<string, Held>,
  ): IndexRoute | null {
    const { where } = index;
    const left = where ? ListRoutes.#leftBy(where, columns, conjuncts) : [];
    if (!left) return null;
    const conditions = columns.flatMap((column) => held.get(column)?.conditions ?? []);
    const written = new Set<Written>(conditions);
    const isLive = columns.includes("removedAt");
    //? SQLite reads a partial index only for a filter that names its condition with the same literals.
    const predicate = where && compileIndexPredicate(this.#compiler, where);
    const known = predicate ? inlineParams(predicate.where, predicate.params) : null;
    const read = (queries: DocumentQuery[]): SqlFrag => {
      const { where: sql, params } = this.#compiler.compile(
        documentQueryHelper.all(isLive && documentQueryHelper.empty("removedAt"), ...queries),
      );
      return { sql: known ? `${sql} AND ${known}` : sql, params };
    };
    const split = columns.find((column) => held.get(column)?.stretches);
    const others = conditions.flatMap(({ path, query }) => (path === split ? [] : [query]));
    return {
      paths: new Set([...columns.filter((column) => column !== "removedAt"), ...left]),
      known,
      isExact: columns.every((column) => column === "removedAt" || held.get(column)?.hold === "one"),
      rest: documentQueryHelper.all(...conjuncts.filter((part) => !written.has(part)).map(({ query }) => query)),
      terms: Number(isLive) + conditions.reduce((sum, { node }) => sum + (node.op === "between" ? 2 : 1), 0),
      held: read(conditions.map(({ query }) => query)),
      order: columns.some((column) => held.get(column)?.hold === "several")
        ? null
        : this.#compiler.termsBy(IndexOrder.termsOf(index, columns, 1)),
      stretches: (split && held.get(split)?.stretches?.map((stretch) => read([...others, stretch]))) || null,
    };
  }

  /** What an index of the rows that meet `where` narrows by beside its columns; null unless every match meets it. */
  static #leftBy(where: DocumentQuery, columns: string[], conjuncts: Conjunct[]): string[] | null {
    const left: string[] = [];
    for (const part of FilterParts.of(where)) {
      if (!("path" in part) || !FilterParts.isMet(part, conjuncts)) return null;
      if (part.path === "removedAt" || columns.includes(part.path)) continue;
      const [asked, ...others] = conjuncts.filter((other) => "path" in other && other.path === part.path);
      const fact = FilterParts.factOf(part);
      left.push(!others.length && "path" in asked && FilterParts.factOf(asked) === fact ? part.path : fact);
    }
    return left;
  }

  #isSingle(held: Map<string, Held>): boolean {
    return this.#indexes.some(
      ({ fields, unique, where }) =>
        unique && !where && Object.keys(fields).every((column) => held.get(column)?.hold === "one"),
    );
  }

  /** Null for a filter by id, or one with a list of no values. */
  #heldOf(conjuncts: Conjunct[]): Map<string, Held> | null {
    const held = new Map<string, Held>();
    for (const conjunct of conjuncts) {
      if (!("path" in conjunct)) continue;
      const { path, node } = conjunct;
      if (path === "id" || FilterParts.isEmptyList(conjunct)) return null;
      const hold = path === "removedAt" ? null : this.holdOf(path, node);
      if (!hold) continue;
      const known = held.get(path);
      const isTighter = !known || hold === "one" || (hold === "several" && known.hold === "stretch");
      held.set(path, {
        hold: isTighter ? hold : known.hold,
        conditions: [...(known?.conditions ?? []), conjunct],
      });
    }
    return held;
  }

  /** Beside another condition on its field, one that leaves values out is tested on the rows the other gives. */
  #withOtherValues(held: Map<string, Held> | null, conjuncts: Conjunct[]): Map<string, Held> | null {
    if (!held) return null;
    for (const conjunct of conjuncts) {
      if (!("path" in conjunct) || conjunct.path === "removedAt" || held.has(conjunct.path)) continue;
      const { path, node } = conjunct;
      const stretches = this.#compiler.isArrayPath(path)
        ? null
        : otherValuesOf(path, node, this.#compiler.pathKind(path));
      if (stretches) held.set(path, { hold: "stretches", conditions: [conjunct], stretches });
    }
    return held;
  }

  /** Null for a condition that leads to no index. */
  holdOf(path: string, { op, value }: DocumentOperatorNode): Hold | null {
    if (this.#compiler.isArrayPath(path)) return null;
    if (op === "empty" || (op === "eq" && value === null)) return "one";
    if (holdsObject(value)) return null;
    const operands = (op !== "eq" && Array.isArray(value) ? value : [value]).map(encodeSqlValue);
    //? A date column meets a text or a boolean only by its affinity, so a condition with one leads to no index.
    const isComparable = (operand: unknown) =>
      baseDocumentColumns.has(path) ? typeof operand === "number" : !Array.isArray(operand);
    if (!operands.every(isComparable)) return null;
    if (op === "eq") return "one";
    if (op === "oneOf") return operands.length > 1 ? "several" : "one";
    return ListRoutes.#stretches.has(op) ? "stretch" : null;
  }
}
