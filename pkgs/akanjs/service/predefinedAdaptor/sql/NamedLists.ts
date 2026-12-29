import type { DocumentOperatorNode, DocumentQuery, DocumentSchema } from "akanjs/document";
import { FilterParts } from "./FilterParts";
import type { SqlFrag } from "./types";
import { encodeSqlValue, stableJson } from "./values";

/** The lists of values that the conditions of a model's indexes name, each spelled as its index spells it. */
export class NamedLists {
  readonly #spelled = new Map<string, SqlFrag>();

  constructor({ indexes }: DocumentSchema, spell: (where: DocumentQuery) => string) {
    for (const part of indexes.flatMap(({ where }) => (where ? FilterParts.of(where) : []))) {
      if (!("path" in part) || (part.node.op !== "oneOf" && part.node.op !== "notOneOf")) continue;
      const key = NamedLists.#keyOf(part.path, part.node);
      if (key) this.#spelled.set(key, { sql: spell(part.query), params: [] });
    }
  }

  /** Null where no index names these values, in whatever order, or SQLite finds the index by a parameter. */
  of(path: string, node: DocumentOperatorNode): SqlFrag | null {
    if (!this.#spelled.size) return null;
    const key = NamedLists.#keyOf(path, node);
    return (key && this.#spelled.get(key)) || null;
  }

  static #keyOf(path: string, { op, value }: DocumentOperatorNode): string | null {
    const isNegated = op === "ne" || op === "notOneOf";
    if (!isNegated && op !== "oneOf") return null;
    const values = [...new Set((op !== "ne" && Array.isArray(value) ? value : [value]).map(encodeSqlValue))];
    if (values.length < (isNegated ? 1 : 2)) return null;
    if (!values.every((each) => ["string", "number", "boolean"].includes(typeof each))) return null;
    return stableJson([path, isNegated, values.map((each) => JSON.stringify(each)).sort()]);
  }
}
