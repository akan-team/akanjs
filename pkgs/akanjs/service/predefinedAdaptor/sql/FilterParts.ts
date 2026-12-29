import {
  type DocumentOperatorNode,
  type DocumentQuery,
  isDocumentQueryNode,
  operatorShorthandOf,
} from "akanjs/document";
import { encodeSqlValue, holdsObject, stableJson } from "./values";

export interface Written {
  query: DocumentQuery;
}
export interface Condition extends Written {
  path: string;
  node: DocumentOperatorNode;
}
/** A part of a filter every match meets: a condition on a path, or anything else. */
export type Conjunct = Condition | Written;

export class FilterParts {
  static readonly #valued = new Set(["eq", "oneOf", "gt", "gte", "lt", "lte", "between", "has", "contains"]);
  static readonly #listed = new Map<string, DocumentOperatorNode["op"]>([
    ["eq", "oneOf"],
    ["ne", "notOneOf"],
  ]);

  //? A plain value stays one in `query`: it asks an array field for an element, which `eq` does not.
  static of(query: DocumentQuery): Conjunct[] {
    if (isDocumentQueryNode(query))
      return query.kind === "all" ? query.queries.flatMap((part) => FilterParts.of(part)) : [{ query }];
    return Object.entries(query).flatMap(([path, value]): Conjunct[] => {
      const nodes = isDocumentQueryNode(value) ? [value] : operatorShorthandOf(value);
      if (!nodes) return [{ path, node: { kind: "op", op: "eq", value }, query: { [path]: value } }];
      return nodes.map((node) => ({ ...(node.kind === "op" && { path, node }), query: { [path]: node } }));
    });
  }

  static isEmpty({ node: { op, value } }: Condition) {
    return op === "empty" || (op === "eq" && value === null);
  }

  /** Whether it asks for one of no values, which no row meets. */
  static isEmptyList({ node: { op, value } }: Condition) {
    return op === "oneOf" && Array.isArray(value) && !value.length;
  }

  /** The same for a list of the same values in another order. */
  static factOf({ path, node }: Pick<Condition, "path" | "node">): string {
    const { op } = node;
    const values = op === "oneOf" || op === "notOneOf" ? FilterParts.plainOf(node.value) : null;
    if (values) return stableJson([path, op, [...values].map(stableJson).sort()]);
    const value = Array.isArray(node.value) ? node.value.map(FilterParts.#jsonOf) : FilterParts.#jsonOf(node.value);
    //? Encoded, an object or a list is the text that spells it, which a field of any kind may hold as well.
    const isSpelled = Array.isArray(value) || holdsObject(value);
    return stableJson([path, op, encodeSqlValue(value) ?? null, isSpelled]);
  }

  static #jsonOf(value: unknown): unknown {
    return typeof value === "bigint" ? { bigint: String(value) } : value;
  }

  /** One value to be equal to, or to differ from, as a list of it alone. On a list field the two are not the same. */
  static asList<Part extends Pick<Condition, "path" | "node">>(part: Part): Part {
    const op = FilterParts.#listed.get(part.node.op);
    return op && FilterParts.plainOf([part.node.value])
      ? { ...part, node: { ...part.node, op, value: [part.node.value] } }
      : part;
  }

  /** The values of a list as the database compares them; null where one is empty, a list or an object. */
  static plainOf(listed: unknown): Set<unknown> | null {
    if (!Array.isArray(listed) || listed.some((each) => Array.isArray(each) || holdsObject(each))) return null;
    const values = new Set(listed.map(encodeSqlValue));
    return [...values].every((each) => ["string", "number", "boolean"].includes(typeof each)) ? values : null;
  }

  //? Beside a list, `eq` asks for the list itself, and a plain value for an element of it. Taken apart, both are `eq`.
  /** Whether a condition on a list may ask for the list or for an element of it, and its parts do not tell which. */
  static isListOrElement({ node: { op, value } }: Condition): boolean {
    return op === "eq" && !Array.isArray(value) && !holdsObject(value);
  }

  /** Whether every live row that meets `conjuncts` meets `part`: they name it, or ask a value where it asks for any. */
  static isMet(part: Condition, conjuncts: Conjunct[]): boolean {
    if (part.path === "removedAt" && FilterParts.isEmpty(part)) return true;
    const isAnyValue = part.node.op === "ne" && part.node.value === null;
    return conjuncts.some((asked) => {
      if (!("path" in asked) || asked.path !== part.path) return false;
      const { op, value } = asked.node;
      if (isAnyValue && value !== null && FilterParts.#valued.has(op)) return true;
      const isAsMany = FilterParts.#sizeOf(asked) === FilterParts.#sizeOf(part);
      return isAsMany && FilterParts.factOf(asked) === FilterParts.factOf(part);
    });
  }

  /** Whether one of `conjuncts` is `part` in the same words, its values in the same order. */
  static isWritten({ path, node }: Condition, conjuncts: Conjunct[]): boolean {
    const value = stableJson(node.value);
    return conjuncts.some(
      (asked) =>
        "path" in asked && asked.path === path && asked.node.op === node.op && stableJson(asked.node.value) === value,
    );
  }

  static #sizeOf({ node: { value } }: Condition) {
    return Array.isArray(value) ? new Set(value).size : 1;
  }

  static factsOf(conjuncts: Conjunct[]): Set<string> {
    return new Set(conjuncts.flatMap((part) => ("path" in part ? [FilterParts.factOf(part)] : [])));
  }
}
