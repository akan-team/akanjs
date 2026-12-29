import type { DocumentOperatorNode, DocumentQuery, DocumentSchema } from "akanjs/document";
import { type Condition, FilterParts } from "./FilterParts";
import { IndexOrder } from "./IndexOrder";
import type { SqlFrag } from "./types";
import { joinedSql } from "./values";

type Asked = Pick<Condition, "path" | "node">;

export interface DeclaredConditions {
  schema: DocumentSchema;
  /** The conditions of indexes, as their statements have them, that a large part of the rows is known to meet. */
  crowded: () => ReadonlySet<string> | undefined;
}

interface Spelled {
  sql: string;
  /** The whole condition of each index with this one in it, and the first field after `removedAt` of each. */
  wheres: Set<string>;
  leads: Set<string>;
}

/** The values that the conditions of a model's indexes name, each spelled as its index spells it. */
export class NamedLists {
  static readonly #canonical = new Map<string, DocumentOperatorNode["op"]>([
    ["eq", "oneOf"],
    ["ne", "notOneOf"],
  ]);
  readonly #spelled = new Map<string, Map<string, Spelled>>();
  readonly #longest = new Map<string, number>();
  readonly #crowded: DeclaredConditions["crowded"];

  constructor({ schema, crowded }: DeclaredConditions, spell: (where: DocumentQuery) => string) {
    this.#crowded = crowded;
    for (const { fields, where } of schema.indexes.filter(IndexOrder.isOrdered)) {
      if (!where) continue;
      const [lead = ""] = Object.keys(fields).filter((path) => path !== "removedAt");
      for (const part of FilterParts.of(where)) {
        const values = "path" in part ? NamedLists.#valuesOf(part) : null;
        if (!values || !("path" in part)) continue;
        if (Array.isArray(part.node.value) && NamedLists.#isSpelled(part))
          this.#longest.set(part.path, Math.max(this.#longest.get(part.path) ?? 0, part.node.value.length));
        const [fact, sql] = [NamedLists.#factOf(part), spell(part.query)];
        const alike = this.#spelled.get(fact) ?? new Map<string, Spelled>();
        const { wheres, leads } = alike.get(sql) ?? { wheres: new Set(), leads: new Set() };
        alike.set(sql, { sql, wheres: wheres.add(spell(where)), leads: leads.add(lead) });
        this.#spelled.set(fact, alike);
      }
    }
  }

  /**
   * The condition in the words of each index that names these values, in whatever order or by whichever operator; null
   * where none does. `filter` is all that is asked.
   */
  of(path: string, node: DocumentOperatorNode, filter: DocumentQuery): SqlFrag | null {
    const longest = this.#longest.get(path);
    if (!longest || (Array.isArray(node.value) && new Set(node.value).size > longest)) return null;
    if (!NamedLists.#isSpelled({ path, node })) return null;
    const spelled = this.#alikeOf({ path, node }).filter((each) => !this.#isLeftOut(each, filter));
    const [first = null, ...others] = spelled.map(({ sql }) => ({ sql, params: [] }));
    return first && others.length ? joinedSql([first, ...others], "AND") : first;
  }

  /** Whether the values of `node` name an index that `of` leaves out for this filter. */
  leavesOut(path: string, node: DocumentOperatorNode, filter: DocumentQuery): boolean {
    return this.#alikeOf({ path, node }).some((each) => this.#isLeftOut(each, filter));
  }

  isCrowded(path: string, node: DocumentOperatorNode): boolean {
    return this.#alikeOf({ path, node }).some((each) => this.#isCrowded(each));
  }

  #alikeOf(asked: Asked): Spelled[] {
    return [...(this.#spelled.get(NamedLists.#factOf(asked))?.values() ?? [])];
  }

  #isLeftOut(spelled: Spelled, filter: DocumentQuery) {
    return this.#isCrowded(spelled) || NamedLists.#isLedByNone(spelled, filter);
  }

  //? SQLite takes an empty field for as rare as any value of it, and would sort all the rows of an index led by one.
  static #isLedByNone({ leads }: Spelled, filter: DocumentQuery) {
    return FilterParts.of(filter).some((part) => "path" in part && FilterParts.isEmpty(part) && leads.has(part.path));
  }

  //? SQLite would sort all of them for a page, where a walk along the sort's own index soon meets enough.
  #isCrowded({ wheres }: Spelled) {
    const crowded = this.#crowded();
    return !!crowded && [...wheres].some((where) => crowded.has(where));
  }

  /** The same for one value and a list of it alone, which is so in no list field. */
  static #factOf({ path, node: { op, value } }: Asked): string {
    const canonical = NamedLists.#canonical.get(op);
    return FilterParts.factOf({
      path,
      node: { kind: "op", ...(canonical ? { op: canonical, value: [value] } : { op, value }) },
    });
  }

  static #valuesOf({ node: { op, value } }: Asked): Set<unknown> | null {
    if (op === "eq" || op === "ne") return FilterParts.plainOf([value]);
    return op === "oneOf" || op === "notOneOf" ? FilterParts.plainOf(value) : null;
  }

  //? One value to be equal to is left to a parameter, by which SQLite finds the index of `=` and that of a list of one.
  static #isSpelled({ path, node }: Asked): boolean {
    const isExcluding = node.op === "ne" || node.op === "notOneOf";
    return (NamedLists.#valuesOf({ path, node })?.size ?? 0) >= (isExcluding ? 1 : 2);
  }
}
