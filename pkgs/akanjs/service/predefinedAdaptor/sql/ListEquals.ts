import { Logger } from "akanjs/common";
import type { FieldObject } from "akanjs/constant";
import {
  type DocumentQuery,
  type DocumentQueryOperator,
  isDocumentQueryNode,
  isNoValue,
  operatorShorthandOf,
} from "akanjs/document";
import { ModelPath } from "../../../document/modelPath";
import { DocumentStoreError } from "../../documentStoreError";
import { nestedListOf } from "./nestedList";

interface Comparison {
  op: DocumentQueryOperator;
  value?: unknown;
}

/** A comparison of a whole list with one value, which it never equals. */
export class ListEquals {
  static readonly #logger = new Logger("ListEquals");
  readonly #table: string;
  readonly #fields: FieldObject;
  readonly #told = new Set<string>();

  constructor(table: string, fields: FieldObject) {
    this.#table = table;
    this.#fields = fields;
  }

  tell(path: string, node: Comparison) {
    if (!this.#isOne(path, node)) return;
    const place = path
      .split(".")
      .filter((step) => !ModelPath.isPlace(step))
      .join(".");
    const told = `${node.op} ${place}`;
    if (this.#told.has(told)) return;
    this.#told.add(told);
    const matched = ListEquals.#isAlways(node.op) ? "every row with a list, one that holds the value too" : "no row";
    ListEquals.#logger.warn(
      `${this.#table}.${path} is a list, and q.${node.op}() compares the whole of it with one value, which matches ${matched}. A later version refuses it. Write ${ListEquals.#insteadOf(path, node.op)}`,
    );
  }

  /** An update may be right on every row, as `addToSet` of a reader to those who read it is. A removal never is. */
  assertRemovalMeant(query: DocumentQuery, operation: string) {
    const found = this.#reachingAll(query, false);
    if (!found) return;
    const { path, op } = found;
    throw new DocumentStoreError(
      "invalidQuery",
      `${operation} on "${this.#table}" would remove rows whatever "${path}" holds: it is a list, and q.${op}() compares the whole of it with one value, which it never equals. Write ${ListEquals.#insteadOf(path, "ne")} to keep the rows whose list holds the value`,
    );
  }

  #reachingAll(query: DocumentQuery, isNegated: boolean): { path: string; op: DocumentQueryOperator } | null {
    if (isDocumentQueryNode(query)) {
      if (query.kind === "not") return this.#reachingAll(query.query, !isNegated);
      if (query.kind !== "all" && query.kind !== "any") return null;
      for (const each of query.queries) {
        const found = this.#reachingAll(each, isNegated);
        if (found) return found;
      }
      return null;
    }
    for (const [path, value] of Object.entries(query)) {
      const nodes = isDocumentQueryNode(value) ? [value] : (operatorShorthandOf(value) ?? []);
      for (const node of nodes)
        if (node.kind === "op" && this.#isOne(path, node) && ListEquals.#isAlways(node.op) !== isNegated)
          return { path, op: node.op };
    }
    return null;
  }

  #isOne(path: string, { op, value }: Comparison) {
    const isNested = !!nestedListOf(this.#fields, path).at;
    //? `q.notOneOf()` asks the items of a list field, and of a list inside an object the whole.
    if (op === "notOneOf") return isNested && Array.isArray(value) && value.some((each) => !Array.isArray(each));
    if (op !== "eq" && op !== "ne") return false;
    if (Array.isArray(value) || isNoValue(value)) return false;
    return isNested || (!path.includes(".") && !!this.#fields[path]?.getProps().isArray);
  }

  static #isAlways(op: DocumentQueryOperator) {
    return op !== "eq";
  }

  static #insteadOf(path: string, op: DocumentQueryOperator) {
    const held = `{ "${path}": q.has(value) }`;
    return ListEquals.#isAlways(op) ? `q.not(${held})` : held;
  }
}
