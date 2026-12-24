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
  //? A plain value stays one in `query`: it asks an array field for an element, which `eq` does not.
  static of(query: DocumentQuery): Conjunct[] {
    if (isDocumentQueryNode(query))
      return query.kind === "all" ? query.queries.flatMap((part) => FilterParts.of(part)) : [{ query }];
    return Object.entries(query).flatMap(([path, value]): Conjunct[] => {
      const nodes = isDocumentQueryNode(value) ? [value] : operatorShorthandOf(value);
      if (!nodes) return [{ path, node: { kind: "op", op: "eq", value }, query: { [path]: value } as DocumentQuery }];
      return nodes.map((node) => ({ ...(node.kind === "op" && { path, node }), query: { [path]: node } }));
    });
  }

  static factOf({ path, node }: Condition): string {
    return stableJson([path, node.op, encodeSqlValue(node.value) ?? null]);
  }

  static factsOf(conjuncts: Conjunct[]): Set<string> {
    return new Set(conjuncts.flatMap((part) => ("path" in part ? [FilterParts.factOf(part)] : [])));
  }
}
