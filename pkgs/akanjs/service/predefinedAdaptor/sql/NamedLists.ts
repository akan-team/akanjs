import type { DocumentOperatorNode, DocumentQuery, DocumentSchema } from "akanjs/document";
import { type Condition, FilterParts } from "./FilterParts";
import { IndexOrder } from "./IndexOrder";
import type { SqlFrag } from "./types";
import { encodeSqlValue, holdsObject, joinedSql } from "./values";

type Asked = Pick<Condition, "path" | "node">;

/** The lists of values that the conditions of a model's indexes name, each spelled as its index spells it. */
export class NamedLists {
  readonly #spelled = new Map<string, Map<string, SqlFrag>>();
  readonly #longest = new Map<string, number>();

  constructor({ indexes }: DocumentSchema, spell: (where: DocumentQuery) => string) {
    const conditions = indexes
      .filter(IndexOrder.isOrdered)
      .flatMap(({ where }) => (where ? FilterParts.of(where) : []))
      .filter((part): part is Condition => "path" in part && NamedLists.#isNamed(part));
    for (const { path, node } of conditions)
      if (Array.isArray(node.value)) this.#longest.set(path, Math.max(this.#longest.get(path) ?? 0, node.value.length));
    for (const part of conditions.filter(({ path }) => this.#longest.has(path))) {
      const [fact, sql] = [FilterParts.factOf(part), spell(part.query)];
      this.#spelled.set(fact, (this.#spelled.get(fact) ?? new Map<string, SqlFrag>()).set(sql, { sql, params: [] }));
    }
  }

  /**
   * The condition in the words of each index that names these values, in whatever order or by whichever operator; null
   * where none does.
   */
  of(path: string, node: DocumentOperatorNode): SqlFrag | null {
    const longest = this.#longest.get(path);
    if (!longest || (Array.isArray(node.value) && new Set(node.value).size > longest)) return null;
    if (!NamedLists.#isNamed({ path, node })) return null;
    const spelled = [...(this.#spelled.get(FilterParts.factOf({ path, node }))?.values() ?? [])];
    return spelled.length > 1 ? joinedSql(spelled, "AND") : (spelled[0] ?? null);
  }

  //? One value to be equal to is left to a parameter, by which SQLite finds the index of `=` and that of a list of one.
  static #isNamed({ node: { op, value } }: Asked): boolean {
    if (op !== "ne" && op !== "notOneOf" && op !== "oneOf") return false;
    const values: unknown[] = op === "ne" ? [value] : Array.isArray(value) ? value : [];
    //? Encoded, an object or a list is the text that spells it, which is another value.
    if (values.some((each) => Array.isArray(each) || holdsObject(each))) return false;
    const encoded = new Set(values.map(encodeSqlValue));
    if (encoded.size < (op === "oneOf" ? 2 : 1)) return false;
    return [...encoded].every((each) => ["string", "number", "boolean"].includes(typeof each));
  }
}
