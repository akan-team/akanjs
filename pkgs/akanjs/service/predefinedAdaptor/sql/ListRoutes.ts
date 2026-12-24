import {
  baseDocumentColumns,
  type DocumentIndexDescriptor,
  type DocumentOperatorNode,
  type DocumentQuery,
  documentQueryHelper,
  type DocumentSchema,
  isDocumentQueryNode,
  operatorShorthandOf,
} from "akanjs/document";
import { DeclaredIndexes } from "./DeclaredIndexes";
import { compileIndexPredicate, type QueryCompiler } from "./QueryCompiler";
import type { SqlFrag } from "./types";
import { encodeSqlValue, inlineParams, stableJson } from "./values";

/** What a condition leaves of an index on its field: the rows of one value, of each of several, or a stretch. */
type Hold = "one" | "several" | "stretch";

interface Written {
  query: DocumentQuery;
}
interface Condition extends Written {
  path: string;
  node: DocumentOperatorNode;
}
/** A part of a filter every match meets: a condition on a path, or anything else. */
type Conjunct = Condition | Written;

interface Held {
  hold: Hold;
  conditions: Condition[];
}

export interface IndexRoute {
  /** The filtered fields the index narrows by, and what an index of part of the rows leaves out beside them. */
  paths: ReadonlySet<string>;
  /** The conditions it answers by itself. */
  held: SqlFrag;
  /** The condition of an index of part of the rows, as its definition has it. */
  known: string | null;
  /** The rest of the filter. */
  rest: DocumentQuery;
  /** Whether it reads the rows of one value of each field. */
  isExact: boolean;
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

  /** Null where one index is known to be the shorter: no range and no list in the filter, or a value one row has. */
  of(query: DocumentQuery | undefined, sort: Record<string, 1 | -1>): Routes | null {
    const conjuncts = ListRoutes.#conjunctsOf(query ?? {});
    const held = this.#heldOf(conjuncts);
    if (!held || ![...held.values()].some(({ hold }) => hold !== "one")) return null;
    const walks = this.#walksOf(conjuncts, held, sort);
    if (!walks.length) return null;
    const narrow = this.#narrowOf(conjuncts, held, walks);
    const walked = new Set(walks.flatMap(({ paths }) => [...paths]));
    const isUncertain = narrow.some(({ paths }) =>
      [...paths].some((path) => !walked.has(path) && held.get(path)?.hold !== "one"),
    );
    return isUncertain && !this.#isSingle(held) ? { walks, narrow } : null;
  }

  #walksOf(conjuncts: Conjunct[], held: Map<string, Held>, sort: Record<string, 1 | -1>): IndexRoute[] {
    const keys = Object.keys(sort);
    //? `SqliteDialect.createIndex` writes no direction, so an index is in the order of a sort in one direction alone.
    if (!keys.length || new Set(Object.values(sort)).size > 1) return [];
    const ordered = ListRoutes.#untied.has(keys[keys.length - 1]) ? keys : [...keys, "id"];
    const walks = this.#indexes.flatMap(({ fields, where }) => {
      const columns = Object.keys(fields);
      const at = columns.indexOf(keys[0]);
      if (at < 0 || ordered.some((key, idx) => columns[at + idx] !== key)) return [];
      const lead = columns.slice(0, at);
      if (!lead.every((column) => column === "removedAt" || held.get(column)?.hold === "one")) return [];
      return this.#routeOf(held.has(keys[0]) ? [...lead, keys[0]] : lead, conjuncts, held, where) ?? [];
    });
    return ListRoutes.#widest(walks);
  }

  #narrowOf(conjuncts: Conjunct[], held: Map<string, Held>, walks: Pick<IndexRoute, "paths">[]): IndexRoute[] {
    const narrow = this.#indexes.flatMap(({ fields, where }) => {
      const columns = ListRoutes.#narrowed(Object.keys(fields), held);
      const isNarrowed = columns.some((column) => column !== "removedAt");
      return (isNarrowed && this.#routeOf(columns, conjuncts, held, where)) || [];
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
      if (hold === "stretch") break;
    }
    return reached;
  }

  /** Null for an index of part of the rows that the filter may match others of. */
  #routeOf(
    columns: string[],
    conjuncts: Conjunct[],
    held: Map<string, Held>,
    where?: DocumentQuery,
  ): IndexRoute | null {
    const left = where ? ListRoutes.#leftBy(where, columns, conjuncts, held) : [];
    if (!left) return null;
    const conditions: Written[] = columns.flatMap((column) => held.get(column)?.conditions ?? []);
    const { where: sql, params } = this.#compiler.compile(
      documentQueryHelper.all(
        columns.includes("removedAt") && documentQueryHelper.empty("removedAt"),
        ...conditions.map(({ query }) => query),
      ),
    );
    //? SQLite reads a partial index only for a filter that names its condition with the same literals.
    const predicate = where && compileIndexPredicate(this.#compiler, where);
    const known = predicate ? inlineParams(predicate.where, predicate.params) : null;
    return {
      paths: new Set([...columns.filter((column) => column !== "removedAt"), ...left]),
      known,
      isExact: columns.every((column) => column === "removedAt" || held.get(column)?.hold === "one"),
      rest: documentQueryHelper.all(
        ...conjuncts.filter((part) => !conditions.includes(part)).map(({ query: written }) => written),
      ),
      held: { sql: known ? `${sql} AND ${known}` : sql, params },
    };
  }

  /** What an index of the rows that meet `where` narrows by beside its columns; null unless every match meets it. */
  static #leftBy(
    where: DocumentQuery,
    columns: string[],
    conjuncts: Conjunct[],
    held: Map<string, Held>,
  ): string[] | null {
    const left: string[] = [];
    for (const part of ListRoutes.#conjunctsOf(where)) {
      if (!("path" in part)) return null;
      const { path, node } = part;
      if (conjuncts.some((asked) => "path" in asked && ListRoutes.#isSame(asked, part))) left.push(path);
      //? Both databases take a comparison with a value as proof that the field is not empty.
      else if (node.op !== "ne" || node.value !== null || !ListRoutes.#asksValue(held.get(path))) return null;
      else if (!columns.includes(path)) left.push(`${path} not empty`);
    }
    return left;
  }

  static #asksValue(held: Held | undefined) {
    return !!held?.conditions.some(({ node: { op, value } }) => op !== "empty" && value !== null);
  }

  static #isSame({ path, node }: Condition, other: Condition) {
    if (path !== other.path || node.op !== other.node.op) return false;
    const [asked, known] = [node, other.node].map(({ value }) => stableJson(encodeSqlValue(value) ?? null));
    return asked === known;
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
      if (path === "id" || (node.op === "oneOf" && Array.isArray(node.value) && !node.value.length)) return null;
      const hold = path === "removedAt" ? null : this.#holdOf(path, node);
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

  #holdOf(path: string, { op, value }: DocumentOperatorNode): Hold | null {
    if (this.#compiler.isArrayPath(path)) return null;
    if (op === "empty" || (op === "eq" && value === null)) return "one";
    const operands = (op !== "eq" && Array.isArray(value) ? value : [value]).map(encodeSqlValue);
    //? The `+` that keeps a condition off an index also takes the column's INTEGER affinity from it: '5' is then no 5.
    const isComparable = (operand: unknown) =>
      baseDocumentColumns.has(path) ? typeof operand === "number" : !Array.isArray(operand);
    if (!operands.every(isComparable)) return null;
    if (op === "eq") return "one";
    if (op === "oneOf") return operands.length > 1 ? "several" : "one";
    return ListRoutes.#stretches.has(op) ? "stretch" : null;
  }

  //? A plain value stays one in `query`: it asks an array field for an element, which `eq` does not.
  static #conjunctsOf(query: DocumentQuery): Conjunct[] {
    if (isDocumentQueryNode(query))
      return query.kind === "all" ? query.queries.flatMap((part) => ListRoutes.#conjunctsOf(part)) : [{ query }];
    return Object.entries(query).flatMap(([path, value]): Conjunct[] => {
      const nodes = isDocumentQueryNode(value) ? [value] : operatorShorthandOf(value);
      if (!nodes) return [{ path, node: { kind: "op", op: "eq", value }, query: { [path]: value } as DocumentQuery }];
      return nodes.map((node) => ({ ...(node.kind === "op" && { path, node }), query: { [path]: node } }));
    });
  }
}
