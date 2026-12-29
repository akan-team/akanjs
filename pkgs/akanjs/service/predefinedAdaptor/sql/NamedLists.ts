import type { DocumentOperatorNode, DocumentQuery, DocumentSchema } from "akanjs/document";
import { type Condition, type Conjunct, FilterParts, type Written } from "./FilterParts";
import { IndexOrder } from "./IndexOrder";
import type { SqlFrag } from "./types";
import { joinedSql } from "./values";

type Asked = Pick<Condition, "path" | "node">;

export interface DeclaredConditions {
  schema: DocumentSchema;
  /** The conditions of indexes, as their statements have them, that a large part of the rows is known to meet. */
  crowded: () => ReadonlySet<string> | undefined;
}

/** An index with a condition: its first field, the first beside `removedAt`, and the condition whole. */
interface PartIndex {
  fields: string[];
  lead: string;
  where: string;
}

interface Spelled {
  sql: string;
  indexes: PartIndex[];
}

/** The values that the conditions of a model's indexes name, each spelled as its index spells it. */
export class NamedLists {
  //? What SQLite looks a value up by in an index that begins with the field.
  static readonly #sought = new Set(["eq", "oneOf", "gt", "gte", "lt", "lte", "between"]);
  readonly #spelled = new Map<string, Map<string, Spelled>>();
  readonly #longest = new Map<string, number>();
  readonly #crowded: DeclaredConditions["crowded"];
  readonly #every: string[][];

  constructor({ schema, crowded }: DeclaredConditions, spell: (where: DocumentQuery) => string) {
    this.#crowded = crowded;
    this.#every = schema.indexes.filter(IndexOrder.isOrdered).map(({ fields }) => Object.keys(fields));
    for (const { fields, where } of schema.indexes.filter(IndexOrder.isOrdered)) {
      if (!where) continue;
      const [first = "", second = ""] = Object.keys(fields);
      const index = { fields: Object.keys(fields), lead: first === "removedAt" ? second : first, where: spell(where) };
      for (const part of FilterParts.of(where)) {
        if (!("path" in part) || !NamedLists.#valuesOf(part)) continue;
        if (Array.isArray(part.node.value) && NamedLists.#isSpelled(part))
          this.#longest.set(part.path, Math.max(this.#longest.get(part.path) ?? 0, part.node.value.length));
        const [fact, sql] = [FilterParts.factOf(FilterParts.asList(part)), spell(part.query)];
        const alike = this.#spelled.get(fact) ?? new Map<string, Spelled>();
        alike.set(sql, { sql, indexes: [...(alike.get(sql)?.indexes ?? []), index] });
        this.#spelled.set(fact, alike);
      }
    }
  }

  /**
   * The condition in the words of each index that names these values, in whatever order or by whichever operator; null
   * where none does, or where SQLite is not told of one. `filter` is all that is asked.
   */
  of(path: string, node: DocumentOperatorNode, filter: DocumentQuery): SqlFrag | null {
    const longest = this.#longest.get(path);
    if (!longest || (Array.isArray(node.value) && new Set(node.value).size > longest)) return null;
    if (!NamedLists.#isSpelled({ path, node }) || !this.finds(path, node, filter)) return null;
    const [first = null, ...others] = this.#alikeOf({ path, node }).map(({ sql }) => ({ sql, params: [] }));
    return first && others.length ? joinedSql([first, ...others], "AND") : first;
  }

  /** Whether the values of `node` name an index, and none that is no use to this filter. */
  finds(path: string, node: DocumentOperatorNode, filter: DocumentQuery): boolean {
    const alike = this.#alikeOf({ path, node });
    return alike.length > 0 && !this.#isNoUse(alike, FilterParts.of(filter));
  }

  /** The other way about: whether they name an index, and one that is no use to a filter for `conjuncts`. */
  leavesOut(asked: Asked, conjuncts: Written[]): boolean {
    return this.#isNoUse(
      this.#alikeOf(asked),
      conjuncts.flatMap(({ query }) => FilterParts.of(query)),
    );
  }

  #alikeOf(asked: Asked): Spelled[] {
    if (!NamedLists.#valuesOf(asked)) return [];
    return [...(this.#spelled.get(FilterParts.factOf(FilterParts.asList(asked)))?.values() ?? [])];
  }

  //? One is enough: told of it, SQLite passes better indexes over.
  #isNoUse(alike: Spelled[], conjuncts: Conjunct[]) {
    const crowded = this.#crowded();
    return alike.some(({ indexes }) =>
      indexes.some((index) => crowded?.has(index.where) || this.#isBesideThePoint(index, conjuncts)),
    );
  }

  #isBesideThePoint({ fields, lead }: PartIndex, conjuncts: Conjunct[]) {
    const askedOf = (field: string) => conjuncts.filter((part) => "path" in part && part.path === field) as Condition[];
    //? SQLite takes an empty field for as rare as any value of it, and most rows may leave it empty.
    if (askedOf(lead).some(FilterParts.isEmpty)) return true;
    const isHeld = (field: string) =>
      askedOf(field).some((part) => FilterParts.isEmpty(part) || ["eq", "oneOf"].includes(part.node.op));
    const reachedBy = (columns: string[]) => {
      const reached = new Set<string>();
      for (const column of columns) {
        const asked = askedOf(column);
        //? With few values in the first column SQLite looks behind each of them.
        if (column === "removedAt" && !asked.length) continue;
        if (!asked.some(({ node }) => node.op === "empty" || NamedLists.#sought.has(node.op))) break;
        reached.add(column);
        if (!isHeld(column)) break;
      }
      return reached;
    };
    const own = reachedBy(fields);
    //? An index it would read from end to end has it take a search through all live rows for no dearer than that, and
    //? sort those of the small one for a page that a walk along another index soon fills.
    if (!own.size && askedOf("removedAt").some(FilterParts.isEmpty)) return true;
    //? SQLite takes an index that is searched by all of these fields and more for no dearer than this small one.
    const reaches = this.#every.map(reachedBy);
    const rivals = reaches.filter((theirs) => theirs.size > own.size && own.isSubsetOf(theirs));
    if (new Set(rivals.map((theirs) => [...theirs].sort().join())).size > (own.size ? 1 : 0)) return true;
    //? Most rows may be in a range or have a value, and beside this small index SQLite would sooner read all of them than
    //? go by an index of another value.
    const named = (theirs: Set<string>) => [...theirs].filter((field) => field !== "removedAt");
    const isWide = rivals.some((theirs) => named(theirs).some((field) => !own.has(field)));
    const isAnother = ([first]: string[]) => !!first && !own.has(first) && isHeld(first);
    return isWide && reaches.some((theirs) => !own.isSubsetOf(theirs) && isAnother(named(theirs)));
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
