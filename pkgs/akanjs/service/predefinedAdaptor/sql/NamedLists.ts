import type { DocumentOperatorNode, DocumentQuery, DocumentSchema } from "akanjs/document";
import { type Condition, FilterParts } from "./FilterParts";
import { IndexOrder } from "./IndexOrder";
import type { SqlFrag } from "./types";
import { joinedSql } from "./values";

type Asked = Pick<Condition, "path" | "node">;

interface Spelled {
  sql: string;
  /** The first field after `removedAt` of each index with this condition. */
  leads: Set<string>;
}

/** The lists of values that the conditions of a model's indexes name, each spelled as its index spells it. */
export class NamedLists {
  readonly #spelled = new Map<string, Map<string, Spelled>>();
  readonly #longest = new Map<string, number>();

  constructor({ indexes }: DocumentSchema, spell: (where: DocumentQuery) => string) {
    const conditions = indexes.filter(IndexOrder.isOrdered).flatMap(({ fields, where }) => {
      const [lead = ""] = Object.keys(fields).filter((path) => path !== "removedAt");
      const parts = where ? FilterParts.of(where) : [];
      return parts.flatMap((part) => ("path" in part && NamedLists.#isNamed(part) ? [{ lead, part }] : []));
    });
    for (const { path, node } of conditions.map(({ part }) => part))
      if (Array.isArray(node.value)) this.#longest.set(path, Math.max(this.#longest.get(path) ?? 0, node.value.length));
    for (const { lead, part } of conditions.filter(({ part }) => this.#longest.has(part.path))) {
      const [fact, sql] = [NamedLists.#factOf(part), spell(part.query)];
      const alike = this.#spelled.get(fact) ?? new Map<string, Spelled>();
      alike.set(sql, { sql, leads: (alike.get(sql)?.leads ?? new Set()).add(lead) });
      this.#spelled.set(fact, alike);
    }
  }

  /**
   * The condition in the words of each index that names these values, in whatever order or by whichever operator; null
   * where none does. `filter` is all that is asked.
   */
  of(path: string, node: DocumentOperatorNode, filter: DocumentQuery): SqlFrag | null {
    const longest = this.#longest.get(path);
    if (!longest || (Array.isArray(node.value) && new Set(node.value).size > longest)) return null;
    if (!NamedLists.#isNamed({ path, node })) return null;
    const alike = this.#spelled.get(NamedLists.#factOf({ path, node }));
    if (!alike) return null;
    //? SQLite takes an empty field for as rare as any value of it, and would sort all the rows of an index led by one.
    const emptied = FilterParts.of(filter).flatMap((part) =>
      "path" in part && FilterParts.isEmpty(part) ? [part.path] : [],
    );
    const spelled = [...alike.values()].flatMap(({ sql, leads }) =>
      emptied.some((each) => leads.has(each)) ? [] : [{ sql, params: [] }],
    );
    return spelled.length > 1 ? joinedSql(spelled, "AND") : (spelled[0] ?? null);
  }

  /** The same for one value to leave out and a list of it alone, which is so in no list field. */
  static #factOf({ path, node: { op, value } }: Asked): string {
    return FilterParts.factOf({
      path,
      node: { kind: "op", ...(op === "ne" ? { op: "notOneOf", value: [value] } : { op, value }) },
    });
  }

  //? One value to be equal to is left to a parameter, by which SQLite finds the index of `=` and that of a list of one.
  static #isNamed({ node: { op, value } }: Asked): boolean {
    if (op !== "ne" && op !== "notOneOf" && op !== "oneOf") return false;
    const values = FilterParts.plainOf(op === "ne" ? [value] : value);
    return !!values && values.size >= (op === "oneOf" ? 2 : 1);
  }
}
