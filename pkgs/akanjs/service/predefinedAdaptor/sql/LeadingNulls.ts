import {
  baseDocumentColumns,
  type DocumentOperatorNode,
  type DocumentQuery,
  type DocumentSchema,
  isDocumentQueryNode,
  operatorShorthandOf,
} from "akanjs/document";
import { IndexOrder } from "./IndexOrder";
import type { QueryCompiler } from "./QueryCompiler";

/** What an index does with a condition: holds its column at one value, at NULL, or reads a part of it. */
type IndexTest = "value" | "null" | "part";

interface ValueList {
  path: string;
  node: DocumentOperatorNode;
  values: unknown[];
}

/** One query for each value of a list, whose pages an index gives in order once the sort leads with `lead`. */
export interface EachValueQueries {
  lead: Record<string, 1 | -1>;
  queries: DocumentQuery[];
}

//? Postgres does not count `"removedAt" IS NULL` as one value, as SQLite does: an index led by such a column is in the
//? order of the next one only for a sort that names both, and any other reads and sorts every live row for one page.
export class LeadingNulls {
  static readonly #parts = new Set(["gt", "gte", "lt", "lte", "between", "oneOf"]);
  readonly #schema: DocumentSchema;
  readonly #compiler: QueryCompiler;

  constructor(schema: DocumentSchema, compiler: QueryCompiler) {
    this.#schema = schema;
    this.#compiler = compiler;
  }

  /**
   * The NULL columns a page of live rows has to be sorted by first for an index to give it in order, null if none does.
   * That index holds every condition: past one it does not hold, rows are read one by one until enough of them match.
   */
  of(query: DocumentQuery | undefined, sort: Record<string, 1 | -1>): Record<string, 1 | -1> | null {
    const tests = this.#testsOf(query);
    const lead = tests && this.#servedBy(tests, sort);
    return lead && Object.keys(lead).length ? lead : null;
  }

  /**
   * A list of values breaks the order of the index that holds them: each value's rows are in order, all of them are
   * not. Null where the page is in order as it is, or no index gives one value's rows in order either.
   */
  eachValueOf(query: DocumentQuery | undefined, sort: Record<string, 1 | -1>): EachValueQueries | null {
    const tests = query && this.#testsOf(query);
    if (!tests || this.#servedBy(tests, sort)) return null;
    const [list, ...others] = LeadingNulls.#listsOf(query);
    if (!list || others.length) return null;
    const lead = this.#servedBy(new Map(tests).set(list.path, "value"), sort);
    if (!lead) return null;
    return { lead, queries: list.values.map((value) => LeadingNulls.#narrowed(query, list.node, value)) };
  }

  #testsOf(query: DocumentQuery | undefined): Map<string, IndexTest> | null {
    const tests = new Map<string, IndexTest>([["removedAt", "null"]]);
    return !query || this.#collect(query, tests) ? tests : null;
  }

  #servedBy(tests: Map<string, IndexTest>, sort: Record<string, 1 | -1>): Record<string, 1 | -1> | null {
    const terms = Object.entries(sort);
    if (terms.at(-1)?.[0] === "id" && !IndexOrder.isMixed(terms.slice(-2))) terms.pop();
    if (!terms.length) return null;
    const keys = terms.map(([path]) => path);
    for (const index of this.#schema.indexes) {
      const isBuilt = !index.where && Object.values(index.fields).every((order) => order === 1 || order === -1);
      const way = isBuilt && IndexOrder.wayOf(index, terms);
      const lead = way && LeadingNulls.#leadOf(Object.keys(index.fields), keys, tests);
      if (lead) return Object.fromEntries(IndexOrder.termsOf(index, lead, way));
    }
    return null;
  }

  //? Values told apart by `Set` alone: two equal dates would have their rows read, and listed, twice.
  static #listsOf(query: DocumentQuery): ValueList[] {
    if (isDocumentQueryNode(query))
      return query.kind === "all" ? query.queries.flatMap((part) => LeadingNulls.#listsOf(part)) : [];
    return Object.entries(query).flatMap(([path, node]) => {
      if (!isDocumentQueryNode(node) || node.kind !== "op" || node.op !== "oneOf" || !Array.isArray(node.value))
        return [];
      const values = [...new Set<unknown>(node.value)];
      const isPlain =
        values.every((value) => typeof value === "string") || values.every((value) => Number.isFinite(value));
      return isPlain && values.length > 1 ? [{ path, node, values }] : [];
    });
  }

  static #narrowed(query: DocumentQuery, list: DocumentOperatorNode, value: unknown): DocumentQuery {
    if (isDocumentQueryNode(query))
      return query.kind === "all"
        ? { ...query, queries: query.queries.map((part) => LeadingNulls.#narrowed(part, list, value)) }
        : query;
    return Object.fromEntries(
      Object.entries(query).map(([path, held]) => [path, held === list ? { ...list, op: "eq", value } : held]),
    );
  }

  static #leadOf(columns: string[], keys: string[], tests: Map<string, IndexTest>): string[] | null {
    if ([...tests.keys()].some((path) => !columns.includes(path))) return null;
    const lead: string[] = [];
    let reached = 0;
    for (const column of columns) {
      if (column === keys[reached]) reached++;
      else if (tests.get(column) === "null" && !reached) lead.push(column);
      else if (tests.get(column) !== "value") return null;
      if (reached === keys.length) return lead;
    }
    return null;
  }

  /** False once a condition is one no index answers. */
  #collect(query: DocumentQuery, tests: Map<string, IndexTest>): boolean {
    if (isDocumentQueryNode(query))
      return query.kind === "all" && query.queries.every((part) => this.#collect(part, tests));
    return Object.entries(query).every(([path, value]) => {
      if (this.#compiler.isArrayPath(path)) return false;
      const conditions = isDocumentQueryNode(value) ? [value] : operatorShorthandOf(value);
      return (conditions ?? [{ kind: "op", op: "eq", value } as const]).every((condition) => {
        const test = condition.kind === "op" ? this.#testOf(path, condition) : null;
        if (test && tests.get(path) !== "value") tests.set(path, test);
        return test !== null;
      });
    });
  }

  #testOf(path: string, { op, value }: DocumentOperatorNode): IndexTest | null {
    if (op === "empty" || (op === "eq" && value === null)) return "null";
    if (op === "missing") return baseDocumentColumns.has(path) ? "null" : null;
    if (op !== "eq" && !LeadingNulls.#parts.has(op)) return null;
    //? Against an operand that is not a string, a declared string compares as jsonb, which its index is not built on.
    const operands = Array.isArray(value) ? value : [value];
    if (this.#compiler.pathKind(path) === "text" && !operands.every((operand) => typeof operand === "string"))
      return null;
    return op === "eq" || (op === "oneOf" && operands.length === 1 && operands[0] !== null) ? "value" : "part";
  }
}
