import {
  baseDocumentColumns,
  type DocumentOperatorNode,
  type DocumentQuery,
  type DocumentSchema,
  isDocumentQueryNode,
  operatorShorthandOf,
} from "akanjs/document";
import type { QueryCompiler } from "./QueryCompiler";

/** What an index does with a condition: holds its column at one value, at NULL, or reads a part of it. */
type IndexTest = "value" | "null" | "part";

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
   * The NULL columns a page of live rows has to be sorted by first for an index to give it in order, none if none does.
   * That index holds every condition: past one it does not hold, rows are read one by one until enough of them match.
   */
  of(query: DocumentQuery | undefined, sort: Record<string, 1 | -1>): string[] {
    const keys = Object.keys(sort);
    if (keys.at(-1) === "id") keys.pop();
    if (!keys.length || new Set(Object.values(sort)).size > 1) return [];
    const tests = new Map<string, IndexTest>([["removedAt", "null"]]);
    if (query && !this.#collect(query, tests)) return [];
    for (const { fields, where } of this.#schema.indexes) {
      const isBuilt = !where && Object.values(fields).every((order) => order === 1 || order === -1);
      const lead = isBuilt ? LeadingNulls.#leadOf(Object.keys(fields), keys, tests) : null;
      if (lead) return lead;
    }
    return [];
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
