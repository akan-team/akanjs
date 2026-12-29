import {
  baseDocumentColumns,
  type DocumentQuery,
  documentQueryHelper,
  isDocumentQueryNode,
  isNoValue,
} from "akanjs/document";
import { type Condition, type Conjunct, FilterParts } from "../FilterParts";
import type { IndexRoute, ListRoutes } from "../ListRoutes";
import type { SqlFrag } from "../types";
import { encodeSqlValue, holdsObject, isUnstorable } from "../values";
import { MEMBER_ID, type MemberEngine, type MemberIndex, type MemberKey } from "./types";

type Sort = Record<string, 1 | -1>;

/** The rows one element, or one alternative of a `q.any()`, leaves of a filter. */
export interface MemberBranch {
  /** The side table its ids are read from; null where an ordinary index of the model table gives them. */
  side: string | null;
  /** What the side table answers. */
  held: SqlFrag;
  /** The side table's own order where that is the order asked for. */
  order: string | null;
  /** All that a row of the branch meets. */
  filter: DocumentQuery;
  /** What is left of it to test on the row, null for nothing. */
  rest: DocumentQuery | null;
  /** The fields the index holds to one value. */
  paths: ReadonlySet<string>;
  /** Whether one row can come up more than once. */
  repeats: boolean;
}

export interface MemberPlan {
  branches: MemberBranch[];
  /** The ordinary indexes that may leave fewer rows. */
  narrow: IndexRoute[];
  /** The ordinary indexes in the order of the sort. */
  walks: IndexRoute[];
}

export interface MemberRoutesOptions {
  engine: MemberEngine;
  lists: ListRoutes;
  isList: (path: string) => boolean;
  ready: () => MemberIndex[];
}

interface Element {
  part: Condition;
  values: { sql: SqlFrag; isExact: boolean }[];
}
interface Held {
  sql: SqlFrag;
  part: Condition;
}

/** Which side tables a filter on an element of a list can be read through. */
export class MemberRoutes {
  static readonly #mostBranches = 20;
  static readonly #mostValues = 200;
  static readonly #ranges = new Set(["gt", "gte", "lt", "lte", "between"]);
  readonly #options: MemberRoutesOptions;

  constructor(options: MemberRoutesOptions) {
    this.#options = options;
  }

  /** `sort` is absent for a read of every match in any order. */
  of(query: DocumentQuery | undefined, sort?: Sort): MemberPlan | null {
    if (!query || !this.#options.ready().length) return null;
    const conjuncts = FilterParts.of(query);
    if (conjuncts.some(MemberRoutes.#isServedElsewhere)) return null;
    const branches = this.#branchesOf(conjuncts, sort);
    if (!branches?.some(({ side }) => side) || branches.length > MemberRoutes.#mostBranches) return null;
    const paths = branches.map((branch) => branch.paths).reduce((shared, held) => shared.intersection(held));
    const besides = this.#options.lists.besides(query, paths, sort ?? {});
    return besides && { branches, ...besides };
  }

  static #isServedElsewhere(part: Conjunct) {
    if ("path" in part)
      return (
        FilterParts.isEmptyList(part) || (part.path === "id" && (part.node.op === "eq" || part.node.op === "oneOf"))
      );
    return isDocumentQueryNode(part.query) && part.query.kind === "search";
  }

  #branchesOf(conjuncts: Conjunct[], sort: Sort | undefined): MemberBranch[] | null {
    return this.#elementOf(conjuncts, sort) ?? this.#alternativesOf(conjuncts, sort);
  }

  #alternativesOf(conjuncts: Conjunct[], sort: Sort | undefined): MemberBranch[] | null {
    for (const part of conjuncts) {
      if ("path" in part || !isDocumentQueryNode(part.query) || part.query.kind !== "any") continue;
      const others = conjuncts.filter((other) => other !== part);
      const branches: MemberBranch[] = [];
      for (const query of part.query.queries) {
        const met = [...FilterParts.of(query), ...others];
        const found = met.some(MemberRoutes.#isServedElsewhere)
          ? null
          : (this.#branchesOf(met, sort) ?? this.#ordinaryOf(met));
        if (!found) return null;
        branches.push(...found);
      }
      if (branches.length) return branches;
    }
    return null;
  }

  #ordinaryOf(conjuncts: Conjunct[]): MemberBranch[] | null {
    const filter = MemberRoutes.#together(conjuncts);
    const route = this.#options.lists.besides(filter, new Set(), {})?.narrow.find(({ isExact }) => isExact);
    if (!route) return null;
    const { held, paths } = route;
    return [{ side: null, held, order: null, filter, rest: null, paths, repeats: false }];
  }

  #elementOf(conjuncts: Conjunct[], sort: Sort | undefined): MemberBranch[] | null {
    let best: { score: number; branches: MemberBranch[] } | null = null;
    for (const part of conjuncts) {
      const element = this.#valuesOf(part);
      if (!element) continue;
      for (const index of this.#options.ready()) {
        if (index.list !== element.part.path) continue;
        const known = index.where ? FilterParts.of(index.where) : [];
        if (!known.every((fact) => "path" in fact && this.#isMet(fact, conjuncts))) continue;
        const found = this.#through(index, element, conjuncts, FilterParts.factsOf(known), sort);
        if (found && (!best || found.score > best.score)) best = found;
      }
    }
    return best?.branches ?? null;
  }

  #isMet(fact: Condition, conjuncts: Conjunct[]) {
    const isUnclear = this.#options.isList(fact.path) && FilterParts.isListOrElement(fact);
    return !isUnclear && FilterParts.isMet(fact, conjuncts);
  }

  #through(
    index: MemberIndex,
    element: Element,
    conjuncts: Conjunct[],
    known: ReadonlySet<string>,
    sort: Sort | undefined,
  ): { score: number; branches: MemberBranch[] } | null {
    const held: Held[] = [];
    for (const key of index.lead) {
      const one = this.#oneOf(conjuncts, key);
      if (!one) return null;
      held.push(one);
    }
    const wanted = sort && MemberRoutes.#keysOf(sort);
    let at = 0;
    const isOrdered = () =>
      wanted?.join() ===
      index.tail
        .slice(at)
        .map(({ path }) => path)
        .join();
    for (; at < index.tail.length && !isOrdered(); at++) {
      const one = this.#oneOf(conjuncts, index.tail[at]);
      if (!one) break;
      held.push(one);
    }
    const ordered = isOrdered();
    const paths = new Set([element.part.path, ...held.map(({ part }) => part.path)]);
    if (index.tail[at]) held.push(...this.#rangesOf(conjuncts, index.tail[at]));
    const parts = new Set<Conjunct>(held.map(({ part }) => part));
    const left = conjuncts.filter(
      (part) => part !== element.part && !parts.has(part) && !("path" in part && known.has(FilterParts.factOf(part))),
    );
    const direction = Object.values(sort ?? {})[0] === 1 ? "ASC" : "DESC";
    const order = ordered
      ? [...index.tail.slice(at).map(({ column }) => column), MEMBER_ID].map((key) => `${key} ${direction}`).join(", ")
      : null;
    const branchOf = (values: Element["values"]): MemberBranch => {
      const isExact = values.every((value) => value.isExact);
      const rest = isExact ? left : [element.part, ...left];
      const conditions = [
        {
          sql: `(${values.map(({ sql }) => sql.sql).join(" OR ")})`,
          params: values.flatMap(({ sql }) => sql.params),
        },
        ...held.map(({ sql }) => sql),
      ];
      return {
        side: index.name,
        held: {
          sql: conditions.map(({ sql }) => sql).join(" AND "),
          params: conditions.flatMap(({ params }) => params),
        },
        order,
        filter: MemberRoutes.#together(conjuncts),
        rest: rest.length ? MemberRoutes.#together(rest) : null,
        paths,
        repeats: values.length > 1,
      };
    };
    const { values } = element;
    const isMerged = ordered && values.length <= MemberRoutes.#mostBranches;
    return {
      score: (isMerged ? 100 : 0) + held.length,
      branches: isMerged ? values.map((value) => branchOf([value])) : [{ ...branchOf(values), order: null }],
    };
  }

  /** The elements a condition asks a list for, null for any other condition. */
  #valuesOf(part: Conjunct): Element | null {
    if (!("path" in part) || !this.#options.isList(part.path)) return null;
    const { op, value } = part.node;
    const isPlain = !isDocumentQueryNode((part.query as Record<string, unknown>)[part.path]) && op === "eq";
    if (op !== "has" && op !== "oneOf" && !isPlain) return null;
    const asked = (op === "oneOf" ? (value as unknown[]) : [value]) ?? [];
    if (!Array.isArray(asked) || asked.some((item) => Array.isArray(item))) return null;
    const values = [...new Set(asked.filter((item) => !isUnstorable(item)))].map((item) =>
      this.#options.engine.holds(item),
    );
    if (!values.length || values.length > MemberRoutes.#mostValues || values.includes(null)) return null;
    return {
      part,
      values: values.flatMap((found) =>
        found ? [{ sql: { sql: found.sql, params: found.params }, isExact: found.isExact }] : [],
      ),
    };
  }

  #oneOf(conjuncts: Conjunct[], key: MemberKey): Held | null {
    for (const part of conjuncts) {
      if (!("path" in part) || part.path !== key.path) continue;
      const { op, value } = part.node;
      const listed = op === "oneOf" ? ((value as unknown[]) ?? []).filter((item) => !isNoValue(item)) : [];
      const values = op === "eq" ? [value] : op === "empty" ? [null] : listed;
      if (values.length !== 1 || isUnstorable(values[0]) || holdsObject(values[0])) continue;
      const sql = this.#options.engine.equals(key, values[0]);
      if (sql) return { sql, part };
    }
    return null;
  }

  #rangesOf(conjuncts: Conjunct[], key: MemberKey): Held[] {
    return conjuncts.flatMap((part) => {
      if (!("path" in part) || part.path !== key.path || !MemberRoutes.#ranges.has(part.node.op)) return [];
      const { op, value } = part.node;
      const ends = op === "between" ? (value as unknown[]) : [value];
      if (ends.some(isUnstorable)) return [];
      const bounds = ends.map((end, idx) =>
        this.#options.engine.within(key, (op === "between" ? (["gte", "lte"] as const)[idx] : op) as "gt", end),
      );
      if (!bounds.every((bound) => bound !== null)) return [];
      return [
        {
          sql: { sql: bounds.map(({ sql }) => sql).join(" AND "), params: bounds.flatMap(({ params }) => params) },
          part,
        },
      ];
    });
  }

  /** What the sort orders by before the id that settles it; null where one index cannot give it. */
  static #keysOf(sort: Sort): string[] | null {
    const keys = Object.keys(sort);
    if (!keys.length || new Set(Object.values(sort)).size > 1) return null;
    return keys.at(-1) === "id" ? keys.slice(0, -1) : keys;
  }

  static #together(parts: Conjunct[]): DocumentQuery {
    return documentQueryHelper.all(...parts.map(({ query }) => query));
  }

  /** The paths a filter names anywhere whose conditions read the same without an index. */
  static pathsOf(query: DocumentQuery, isList: (path: string) => boolean): Set<string> {
    const [paths, kept] = [new Set<string>(), new Set<string>()];
    const visit = (part: DocumentQuery) => {
      if (isDocumentQueryNode(part)) {
        if (part.kind === "all" || part.kind === "any") part.queries.forEach(visit);
        else if (part.kind === "not") visit(part.query);
        return;
      }
      for (const conjunct of FilterParts.of(part)) {
        if (!("path" in conjunct)) continue;
        const { path, node } = conjunct;
        paths.add(path);
        //? A date column meets a text or a boolean only by its affinity; a number needs none.
        const operands = (Array.isArray(node.value) ? node.value : [node.value]).map(encodeSqlValue);
        const isSame = operands.every(
          (operand) => operand === undefined || operand === null || Number.isFinite(operand),
        );
        if (isList(path) || (baseDocumentColumns.has(path) && !isSame)) kept.add(path);
      }
    };
    visit(query);
    return paths.difference(kept);
  }
}
