import {
  type DocumentOperatorNode,
  type DocumentQuery,
  isDocumentQueryNode,
  operatorShorthandOf,
} from "akanjs/document";
import { encodeSqlValue, stableJson } from "./values";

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

  /** Whether it asks for one of no values, which no row meets. */
  static isEmptyList({ node: { op, value } }: Condition) {
    return op === "oneOf" && Array.isArray(value) && !value.length;
  }

  /** The same for a value and a list of it alone, and for the same values in another order. */
  static factOf({ path, node: { op, value } }: Pick<Condition, "path" | "node">): string {
    const listed = { eq: "oneOf", ne: "notOneOf" }[op as string] ?? op;
    const isListed = (listed === "oneOf" || listed === "notOneOf") && (op === listed) === Array.isArray(value);
    if (!isListed) return stableJson([path, op, encodeSqlValue(value) ?? null]);
    const values = (op === listed ? (value as unknown[]) : [value]).map((each) =>
      stableJson(encodeSqlValue(each) ?? null),
    );
    return stableJson([path, listed, [...new Set(values)].sort()]);
  }

  /** Whether every live row that meets `conjuncts` meets `part`: they name it, or ask a value where it asks for any. */
  static isMet(part: Condition, conjuncts: Conjunct[]): boolean {
    const isEmpty = part.node.op === "empty" || (part.node.op === "eq" && part.node.value === null);
    if (part.path === "removedAt" && isEmpty) return true;
    const isAnyValue = part.node.op === "ne" && part.node.value === null;
    return conjuncts.some((asked) => {
      if (!("path" in asked) || asked.path !== part.path) return false;
      const { op, value } = asked.node;
      if (isAnyValue && value !== null && FilterParts.#valued.has(op)) return true;
      const isAsMany = FilterParts.#sizeOf(asked) === FilterParts.#sizeOf(part);
      return isAsMany && FilterParts.factOf(asked) === FilterParts.factOf(part);
    });
  }

  static #sizeOf({ node: { value } }: Condition) {
    return Array.isArray(value) ? new Set(value).size : 1;
  }

  static factsOf(conjuncts: Conjunct[]): Set<string> {
    return new Set(conjuncts.flatMap((part) => ("path" in part ? [FilterParts.factOf(part)] : [])));
  }
}
