import { FIELD_META, Float, ID, Int, PrimitiveRegistry } from "akanjs/base";
import type { FieldObject, FieldProps } from "akanjs/constant";
import {
  baseDocumentColumns,
  type DocumentOperatorNode,
  type DocumentQuery,
  type DocumentQueryNode,
  fieldValueProblem,
  isDocumentQueryNode,
  isNoValue,
  operatorShorthandOf,
  queryNodeProblem,
  searchColumns,
} from "akanjs/document";
import { ModelPath, type ModelPathRef } from "../../../document/modelPath";
import { DocumentStoreError } from "../../documentStoreError";
import { DEFAULT_SEARCH_WEIGHTS, type SearchIndex } from "../searchIndex";
import { BoundList } from "./BoundList";
import { FilterParts, type Written } from "./FilterParts";
import type { SortTerms } from "./IndexOrder";
import { listCondition } from "./listCondition";
import { ListEquals } from "./ListEquals";
import { DeclaredMembers } from "./members/DeclaredMembers";
import { type DeclaredConditions, NamedLists } from "./NamedLists";
import { nestedListOf } from "./nestedList";
import type {
  AskedList,
  CompileContext,
  CompiledQuery,
  NewestHits,
  PathKind,
  QueryLeafOps,
  SearchFound,
  SearchJoin,
  SqlDialect,
  SqlFrag,
} from "./types";
import {
  BASE_COLUMN_LEAF,
  halvedSql,
  holdsObject,
  inlineParams,
  isJsonRecord,
  isUnstorable,
  joinedSql,
  NO_ROW,
  quoteIdent,
} from "./values";

const singleValueRefs = new Set<unknown>([String, ID, Int, Float, Boolean, Date]);

let compileWrittenOut: (compiler: QueryCompiler, where: DocumentQuery) => CompiledQuery;

export class QueryCompiler {
  readonly #lists: BoundList;
  readonly listEquals: ListEquals;
  #indexedLists: ReadonlySet<string> | null = null;
  #namedLists: NamedLists | null = null;

  //? SQLite: a `+` hides a column from its index and takes its affinity as well, so that no "createdAt" equals '5'. A
  //? CAST turns the ISO text of an old row into its year. The subquery changes neither the value nor the affinity.
  static #unindexed(path: string, expr: string) {
    return baseDocumentColumns.has(path) ? `(SELECT ${expr})` : `+${expr}`;
  }

  static {
    compileWrittenOut = (compiler, where) => compiler.#compile(where, { writtenLists: true });
  }

  constructor(
    private readonly fields: FieldObject,
    private readonly dialect: SqlDialect,
    private readonly ref: string,
    private readonly searchIndex: () => SearchIndex | null,
    private readonly declared?: DeclaredConditions,
  ) {
    this.#lists = new BoundList(dialect);
    this.listEquals = new ListEquals(ref, fields);
  }

  #leaf(path: string): QueryLeafOps {
    return baseDocumentColumns.has(path) ? BASE_COLUMN_LEAF : this.dialect;
  }

  /** No index is read for the conditions on a path of `unindexed`. */
  compile(query?: DocumentQuery, { unindexed }: { unindexed?: ReadonlySet<string> } = {}): CompiledQuery {
    return this.#compile(query, { unindexed });
  }

  #compile(
    query: DocumentQuery | undefined,
    { writtenLists = false, unindexed }: Partial<Pick<CompileContext, "writtenLists" | "unindexed">>,
  ): CompiledQuery {
    const joins: SearchJoin[] = [];
    const memberTests: string[] = [];
    const raws: string[] = [];
    if (!query || (typeof query === "object" && !Array.isArray(query) && Object.keys(query).length === 0)) {
      return { where: "1 = 1", params: [], joins, memberTests, raws, matchesNone: false };
    }
    const ctx: CompileContext = {
      joins,
      memberTests,
      raws,
      conjunctive: true,
      writtenLists,
      unindexed,
      root: query,
      matchesNone: false,
    };
    const { sql, params } = this.compileNode(query, ctx);
    return { where: sql || "1 = 1", params, joins, memberTests, raws, matchesNone: ctx.matchesNone };
  }

  // Rows the keys tie on would come back in plan order, which varies per query: a row repeats or vanishes across
  // `loadMore` pages, and a live client has no order to reproduce. `id` last, in the last key's direction, settles it.
  orderBy(sort: Record<string, 1 | -1> = { createdAt: -1 }) {
    return this.termsBy(QueryCompiler.termsOf(sort));
  }

  /** The keys of a sort, the id last where it names none: rows of one time stay in one order. */
  static termsOf(sort: Record<string, 1 | -1>): SortTerms {
    const terms = Object.entries(sort);
    return "id" in sort ? terms : [...terms, ["id", terms.at(-1)?.[1] ?? -1]];
  }

  /** An order by these keys alone, as that of an index is. */
  termsBy(terms: SortTerms) {
    return terms.map(([path, direction]) => this.dialect.orderTerm(this.fieldExpr(path), direction)).join(", ");
  }

  fieldExpr(path: string) {
    const at = this.placeOf(path);
    return baseDocumentColumns.has(path) ? quoteIdent(path) : this.dialect.extract(at, this.pathKind(path));
  }

  /** A text or an id is compared as one wherever a declared field holds it: a key of a `Map` and a place in a list too. */
  pathKind(path: string): PathKind {
    const type = ModelPath.typeOf(this.fields, path);
    if (!type) return "json";
    const isText = (type as unknown) === String || (type as unknown) === ID;
    return isText || (!PrimitiveRegistry.has(type) && type.modelType !== "scalar") ? "text" : "json";
  }

  /** Walks declared scalar models down the path to the field it ends at, or `undefined` for one the model does not type. */
  propsOf(path: string) {
    const [root, ...rest] = path.split(".");
    let props: FieldProps | undefined = this.fields[root]?.getProps();
    for (const segment of rest) {
      if (!props || props.isArray || !props.isClass || !props.isScalar) return undefined;
      props = props.modelRef[FIELD_META][segment]?.getProps();
    }
    return props;
  }

  /** Whether every segment is a declared single-valued field, so the path names no `Map` key or array element. */
  declaresPath(path: string) {
    if (baseDocumentColumns.has(path)) return true;
    let fields: FieldObject | undefined = this.fields;
    const segments = path.split(".");
    for (const [idx, segment] of segments.entries()) {
      const props: FieldProps | undefined = fields?.[segment]?.getProps();
      if (!props || props.isArray || props.isMap) return false;
      if (idx === segments.length - 1) return true;
      fields = props.isClass && props.isScalar ? props.modelRef[FIELD_META] : undefined;
    }
    return false;
  }

  isArrayPath(path: string) {
    return !path.includes(".") && !!this.fields[path]?.getProps().isArray;
  }

  /** Whether a list field holds plain values or ids, and not embedded documents or further lists. */
  listsValues(path: string) {
    const props = this.isArrayPath(path) ? this.fields[path]?.getProps() : undefined;
    return props?.arrDepth === 1 && !props.isMap && (singleValueRefs.has(props.modelRef) || !props.isScalar);
  }

  projectExpr(path: string) {
    const at = this.placeOf(path);
    return baseDocumentColumns.has(path) ? quoteIdent(path) : this.dialect.projectExpr(at);
  }

  // A search node accumulates into `ctx.joins`; a JOIN cannot express OR/NOT, so one below `any`/`not` (`conjunctive`
  // false) is rejected rather than silently widening the result.
  private compileNode(query: DocumentQuery, ctx: CompileContext): { sql: string; params: unknown[] } {
    if (isDocumentQueryNode(query)) {
      const problem = queryNodeProblem(query);
      if (problem) throw new DocumentStoreError("invalidQuery", `${problem} (on "${this.ref}")`);
      if (query.kind === "search") {
        if (!ctx.conjunctive)
          throw new DocumentStoreError(
            "invalidQuery",
            `Text search on "${this.ref}" must sit at an AND position; q.search() cannot be nested under q.any() or q.not().`,
          );
        const found = this.#searchRows(query, ctx.root);
        // Blank input matches nothing: an unscoped fallthrough would turn a search endpoint into a full listing.
        if (!found) {
          ctx.matchesNone = true;
          return { sql: NO_ROW, params: [] };
        }
        // Only the first gives the order.
        if (ctx.joins.length)
          return {
            sql: `${quoteIdent(this.ref)}."id" IN (SELECT "rid" FROM ${found.sql} "__s")`,
            params: found.params,
          };
        ctx.joins.push(this.#searchJoin(found));
        return { sql: "", params: [] };
      }
      if (query.kind === "all" || query.kind === "any") {
        const subCtx = query.kind === "all" ? ctx : { ...ctx, conjunctive: false };
        const parts = query.queries.map((sub) => this.compileNode(sub, subCtx)).filter((part) => part.sql);
        if (!parts.length) return { sql: "1 = 1", params: [] };
        return this.#joined(parts, query.kind === "all" ? "AND" : "OR");
      }
      if (query.kind === "not") {
        const part = this.compileNode(query.query, { ...ctx, conjunctive: false });
        return { sql: `NOT (${part.sql})`, params: part.params };
      }
      if (query.kind === "raw") {
        if (/[;]/.test(query.sql))
          throw new DocumentStoreError("invalidQuery", "Raw SQL query fragments must be a single statement fragment");
        ctx.raws.push(query.sql);
        return { sql: `(${query.sql})`, params: query.params };
      }
      throw new DocumentStoreError("invalidQuery", "Operator nodes must be attached to a document path");
    }
    const parts = Object.entries(query).flatMap(([path, value]) => {
      if (value === undefined)
        throw new DocumentStoreError("invalidQuery", `Undefined query value is not allowed: ${path}`);
      const part = this.compileField(path, value, ctx);
      if (ctx.conjunctive && part.sql === NO_ROW) ctx.matchesNone = true;
      if (!ctx.unindexed?.has(path)) return [part];
      const expr = this.fieldExpr(path);
      return [{ ...part, sql: part.sql.replaceAll(expr, () => QueryCompiler.#unindexed(path, expr)) }];
    });
    if (!parts.length) return { sql: "1 = 1", params: [] };
    return {
      sql: `(${parts.map((part) => part.sql).join(" AND ")})`,
      params: parts.flatMap((part) => part.params),
    };
  }

  #searchRows(node: Extract<DocumentQueryNode, { kind: "search" }>, within: DocumentQuery): SearchFound | null {
    const search = this.searchIndex();
    if (!search)
      throw new DocumentStoreError(
        "searchUnavailable",
        `Text search on "${this.ref}" is unavailable: this database adaptor keeps no search index.`,
      );
    if (!search.enabled)
      throw new DocumentStoreError(
        "searchUnavailable",
        `Text search on "${this.ref}" is unavailable because the search index is switched off (AKAN_SEARCH_ENABLED).`,
      );
    const columns = node.columns?.filter((column) => searchColumns.includes(column));
    if (node.columns?.length && !columns?.length)
      throw new DocumentStoreError(
        "invalidQuery",
        `Unknown search column on "${this.ref}": ${node.columns.join(", ")}`,
      );
    const weights = node.weights ?? DEFAULT_SEARCH_WEIGHTS;
    // Interpolated (bm25 takes no bind parameters), so proven numeric; a negative means nothing to a Postgres rank.
    if (weights.length !== searchColumns.length || weights.some((weight) => !Number.isFinite(weight) || weight < 0))
      throw new DocumentStoreError(
        "invalidQuery",
        `Search weights on "${this.ref}" must be ${searchColumns.length} finite, non-negative numbers: ${JSON.stringify(node.weights)}`,
      );
    return search.join({ ref: this.ref, text: node.text, prefix: !!node.prefix, columns, weights }, within);
  }

  // Only `rid`/`score` are exposed: `search_doc`'s own `title` would be ambiguous against a model's, and `rid` keeps
  // the outer `"id"` unambiguous so the base table stays un-aliased.
  #searchJoin({ sql, params, within, hits }: SearchFound): SearchJoin {
    const alias = "__s0";
    const joined = (found: string) => `JOIN ${found} ${alias} ON ${alias}."rid" = ${quoteIdent(this.ref)}."id"`;
    const newest = hits?.newest;
    const paged: NewestHits | undefined = newest && {
      ...newest,
      page: (filter, limit, skip) => {
        const found = newest.page(filter, limit, skip);
        return { ...found, sql: joined(found.sql) };
      },
    };
    return {
      alias,
      sql: joined(sql),
      params,
      within:
        within &&
        ((indexed) => {
          const found = within(indexed);
          return { ...found, sql: joined(found.sql) };
        }),
      hits: hits && { ...hits, newest: paged },
    };
  }

  private compileField(path: string, value: unknown, ctx: CompileContext): { sql: string; params: unknown[] } {
    const at = this.placeOf(path);
    const field = this.fields[path]?.getProps();
    const leaf = this.#leaf(path);
    const kind = this.pathKind(path);
    const problem = fieldValueProblem(path, value) ?? (ctx.writtenLists ? null : this.#nestedListProblem(path, value));
    if (problem) throw new DocumentStoreError("invalidQuery", `${problem} (on "${this.ref}")`);
    if (isDocumentQueryNode(value) && value.kind === "op") {
      this.#assertNoWholeObject(path, value.value, ctx);
      if (value.op === "eq" || value.op === "ne") this.#assertNoList(path, value.value, field);
      if (!ctx.writtenLists) this.listEquals.tell(path, value);
      const named = ctx.writtenLists ? null : this.#namedList(path, value, ctx.root);
      if (named) return named;
      switch (value.op) {
        case "eq":
          return this.#equals(leaf, path, value.value, kind);
        case "ne":
          return this.#differs(leaf, path, value.value, kind);
        case "oneOf":
        case "notOneOf": {
          const negated = value.op === "notOneOf";
          const isList = !!field?.isArray;
          return listCondition(leaf, at, (value.value as unknown[]) ?? [], {
            kind,
            negated,
            isList,
            holds: (values) => {
              if (!isList) {
                const spelled = values.flatMap((each) => this.#spelledOf(path, each));
                if (!spelled.length) return this.#isListOfNone(leaf, at, kind, negated);
                //? By a list of one value SQLite does not find the index whose condition is that value.
                const isOne = spelled.length === 1 && !ctx.writtenLists;
                if (isOne && this.#named?.finds(path, value, ctx.root))
                  return negated ? leaf.ne(at, spelled[0], kind) : leaf.eq(at, spelled[0], kind);
                return this.#inList(leaf, at, spelled, kind, ctx, negated);
              }
              const { sql, params } = this.#arrayHasAny(leaf, path, values, ctx);
              return { sql: negated ? `NOT ${sql}` : sql, params };
            },
          });
        }
        case "gt":
        case "gte":
        case "lt":
        case "lte":
          this.#assertOrdered(path, value.value);
          return leaf.compare(at, value.op, value.value, kind);
        case "between": {
          const [from, to] = value.value as [unknown, unknown];
          this.#assertOrdered(path, [from, to]);
          return leaf.between(at, from, to, kind);
        }
        case "exists":
          return leaf.exists(at);
        case "missing":
          return this.#missing(leaf, at, kind, ctx);
        case "empty":
          return leaf.empty(at, kind);
        case "has":
          return this.#arrayHas(leaf, path, value.value, ctx);
        case "contains":
          return isUnstorable(value.value) ? { sql: NO_ROW, params: [] } : leaf.contains(at, value.value);
      }
    }
    const shorthand = operatorShorthandOf(value);
    if (shorthand) {
      const parts = shorthand.map((node) => this.compileField(path, node, ctx));
      return {
        sql: `(${parts.map((part) => part.sql).join(" AND ")})`,
        params: parts.flatMap((part) => part.params),
      };
    }
    if (isJsonRecord(value) && this.#holdsSingleValue(path, field))
      throw new DocumentStoreError(
        "invalidQuery",
        `Query value at "${path}" on "${this.ref}" is an object, but the field holds a single value`,
      );
    this.#assertNoList(path, value, field);
    this.#assertNoWholeObject(path, value, ctx);
    if (field?.isArray && !Array.isArray(value)) return this.#arrayHas(leaf, path, value, ctx);
    return this.#equals(leaf, path, value, kind);
  }

  #equals(leaf: QueryLeafOps, path: string, value: unknown, kind: PathKind): SqlFrag {
    if (isUnstorable(value)) return { sql: NO_ROW, params: [] };
    const [at, spelled] = [this.placeOf(path), this.#spelledOf(path, value)];
    if (!spelled.length) return this.#isListOfNone(leaf, at, kind, false);
    return spelled.length > 1 ? leaf.inList(at, spelled, kind) : leaf.eq(at, value, kind);
  }

  #differs(leaf: QueryLeafOps, path: string, value: unknown, kind: PathKind): SqlFrag {
    const other = isUnstorable(value) ? null : value;
    const [at, spelled] = [this.placeOf(path), this.#spelledOf(path, other)];
    if (!spelled.length) return this.#isListOfNone(leaf, at, kind, true);
    return spelled.length > 1 ? leaf.notInList(at, spelled, kind) : leaf.ne(at, other, kind);
  }

  //? No list equals one value, though a row may hold just that in its place. Without a value a comparison says neither.
  #isListOfNone(leaf: QueryLeafOps, at: ModelPathRef, kind: PathKind, negated: boolean): SqlFrag {
    const { sql } = negated ? leaf.ne(at, null, kind) : leaf.empty(at, kind);
    return { sql: `(${sql} ${negated ? "OR" : "AND"} NULL)`, params: [] };
  }

  /** What a row may hold for the whole list `value`: for one of a single value, that value by itself as well. */
  #spelledOf(path: string, value: unknown): unknown[] {
    return ModelPath.isList(this.fields, path) ? ModelPath.spelledList(value) : [value];
  }

  //? Both read as NULL or as a whole list in SQL, so they match no row, and the opposite condition every row.
  #nestedListProblem(path: string, value: unknown) {
    const { through, at } = nestedListOf(this.fields, path);
    if (through)
      return `"${path}" goes through the list "${through}", which no filter can look into: keep the values to filter by in a list field of their own and ask it with q.has()`;
    if (!at || value === null) return null;
    const isSingle = isDocumentQueryNode(value) ? value.kind === "op" && value.op === "oneOf" : !isJsonRecord(value);
    return isSingle && !Array.isArray(value)
      ? `"${at}" is a list inside ${/\.\d+$/.test(at) ? "another" : "an object"}, which a single value never equals: use q.has()`
      : null;
  }

  #assertNoList(path: string, value: unknown, field: FieldProps | undefined) {
    if (Array.isArray(value) && this.#holdsSingleValue(path, field))
      throw new DocumentStoreError(
        "invalidQuery",
        `Query value at "${path}" on "${this.ref}" is a list, but the field holds a single value; q.oneOf() matches any of a list`,
      );
  }

  // SQLite compares an object in a subquery, which it takes in no index predicate; one app boots in every mode.
  #assertNoWholeObject(path: string, value: unknown, ctx: CompileContext) {
    if (ctx.writtenLists && holdsObject(value))
      throw new DocumentStoreError(
        "invalidSchema",
        `An index on "${this.ref}" compares "${path}" with a whole object, which an index predicate cannot hold: name its fields one by one ("${path}.<field>")`,
      );
  }

  #assertOrdered(path: string, value: unknown) {
    if (isUnstorable(value))
      throw new DocumentStoreError(
        "unstorableValue",
        `Cannot compare "${path}" on "${this.ref}" with a string holding U+0000 (NUL): Postgres takes none`,
      );
  }

  #holdsSingleValue(path: string, field: FieldProps | undefined) {
    if (baseDocumentColumns.has(path)) return true;
    return !!field && !field.isArray && !field.isMap && singleValueRefs.has(field.modelRef);
  }

  #inList(
    leaf: QueryLeafOps,
    at: ModelPathRef,
    values: unknown[],
    kind: PathKind,
    ctx: CompileContext,
    negated: boolean,
  ) {
    const bound = ctx.writtenLists ? null : this.#lists.compare(at, values, { kind, negated });
    return bound ?? (negated ? leaf.notInList(at, values, kind) : leaf.inList(at, values, kind));
  }

  //? SQLite reads an index with a condition only for a filter it can tell means the same, and of two lists it can tell
  //? that only where both are written out alike. Postgres sees the values of a parameter as it plans.
  #namedList(path: string, node: DocumentOperatorNode, filter: DocumentQuery): SqlFrag | null {
    return ModelPath.isList(this.fields, path) ? null : (this.#named?.of(path, node, filter) ?? null);
  }

  /** Whether `conjuncts` say what an index's condition says, and SQLite is not told, as it is no use to them. */
  isUntold(condition: Written, conjuncts: Written[]): boolean {
    const [part] = FilterParts.of(condition.query);
    return "path" in part && !!this.#named?.leavesOut(part, conjuncts) && !FilterParts.isWritten(part, conjuncts);
  }

  /** Whether a list of one value on `path` is the same to the database as the value alone. */
  takesOneForValue(path: string): boolean {
    return !!this.#named && !this.isArrayPath(path);
  }

  get #named() {
    if (!this.declared || this.dialect.name !== "sqlite") return null;
    this.#namedLists ??= new NamedLists(this.declared, (where) => {
      const { where: sql, params } = this.#compile(where, { writtenLists: true });
      return inlineParams(sql, params);
    });
    return this.#namedLists;
  }

  //? No index holds whether a key is there, but every row without one is among those an index on the field holds as NULL.
  #missing(leaf: QueryLeafOps, at: ModelPathRef, kind: PathKind, ctx: CompileContext) {
    const missing = leaf.missing(at);
    if (ctx.writtenLists || leaf === BASE_COLUMN_LEAF) return missing;
    return { sql: `(${leaf.empty(at, kind).sql} AND ${missing.sql})`, params: [] };
  }

  #joined(parts: SqlFrag[], joiner: "AND" | "OR") {
    return this.dialect.name === "sqlite" ? halvedSql(parts, joiner) : joinedSql(parts, joiner);
  }

  #arrayHasAny(leaf: QueryLeafOps, path: string, values: unknown[], ctx: CompileContext): SqlFrag {
    const alone = (value: unknown) => this.#arrayHas(leaf, path, value, ctx);
    if (ctx.writtenLists) return this.#joined(values.map(alone), "OR");
    const single = values.filter((value) => !Array.isArray(value));
    const parts = [
      single.filter((value) => !holdsObject(value)),
      single.filter(holdsObject),
      ...values.filter(Array.isArray).map((value) => [value]),
    ].flatMap((asked) => {
      const together =
        asked.length > 1 ? this.dialect.arrayHasAny?.(this.placeOf(path), asked, this.#askedList(path)) : null;
      if (together && !ctx.memberTests.includes(path)) ctx.memberTests.push(path);
      return together ? [together] : asked.map(alone);
    });
    return this.#joined(parts, "OR");
  }

  #arrayHas(leaf: QueryLeafOps, path: string, value: unknown, ctx: CompileContext) {
    //? No element equals a null, which on Postgres a stored one would: `@>` compares it as a value.
    const items = Array.isArray(value) ? value : [value];
    if (isUnstorable(value) || items.some(isNoValue)) return { sql: NO_ROW, params: [] };
    if (!ctx.memberTests.includes(path)) ctx.memberTests.push(path);
    return leaf.arrayHas(this.placeOf(path), value, this.#askedList(path));
  }

  #askedList(path: string): AskedList {
    const isList = ModelPath.isList(this.fields, path);
    if (!isList || !this.declared) return { isList };
    this.#indexedLists ??= DeclaredMembers[this.dialect.name === "sqlite" ? "heldWhole" : "heldAlone"](
      this.declared.schema,
      this,
    );
    return { isList, isIndexed: this.#indexedLists.has(path) };
  }

  /**
   * Refuses an unknown root and what no `Map` of objects declares; any other typo reaches only the escaped JSON-path
   * literal and matches nothing.
   */
  placeOf(path: string): ModelPathRef {
    const root = path.split(".")[0];
    if (baseDocumentColumns.has(root)) return path;
    if (!this.fields[root]) {
      // A numeric root means an executed list (a slice `exec` returning `listBy…`) was passed as a query.
      if (/^\d+$/.test(root))
        throw new DocumentStoreError(
          "invalidQuery",
          `Query received an array instead of a query object (field path "${path}"). ` +
            `A query must be a descriptor object; a slice exec must return queryBy...(...), not an executed list.`,
        );
      throw new DocumentStoreError("invalidQuery", `Unknown document field path: ${path}`);
    }
    const { at, problem } = ModelPath.read(this.fields, path);
    if (problem) throw new DocumentStoreError("invalidQuery", `${problem} (on "${this.ref}")`);
    return at;
  }
}

//? An index predicate keeps each list written out value by value, as every release before built it: neither dialect
//? binds a parameter in DDL, and an array there reads back from Postgres as a changed index, which is then rebuilt.
export const compileIndexPredicate = (compiler: QueryCompiler, where: DocumentQuery) =>
  compileWrittenOut(compiler, where);
