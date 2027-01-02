import {
  baseDocumentColumns,
  type DocumentQuery,
  documentQueryHelper,
  type DocumentScopeOptions,
  isDocumentQueryNode,
  LiveRowScope,
} from "akanjs/document";
import { DocumentStoreError } from "../../documentStoreError";
import { PLANNED_PER_RUN } from "./driver/postgres";
import { FilterParts } from "./FilterParts";
import type { SortTerms } from "./IndexOrder";
import type { LeadingNulls } from "./LeadingNulls";
import { ListRace } from "./ListRace";
import { type IndexRoute, ListRoutes, type LongerWay, type Routes } from "./ListRoutes";
import { ListWays } from "./ListWays";
import type { FoundMatches, FoundRows } from "./members/MemberReads";
import { MemberRoutes } from "./members/MemberRoutes";
import { NewestMatches } from "./NewestMatches";
import { QueryCompiler } from "./QueryCompiler";
import { SearchRace } from "./SearchRace";
import type { DeepPageSql, FindManyOptions, SearchJoin, SortOption, SqlDialect, SqlFrag } from "./types";
import type { LookedRead } from "./ValueLook";
import { quoteIdent } from "./values";
import type { WholeRead } from "./WholeRead";

interface PageTime {
  column: string;
  direction: 1 | -1;
}

export interface QueryScopeOptions {
  table: string;
  compiler: QueryCompiler;
  dialect: SqlDialect;
  leadingNulls?: LeadingNulls | null;
  listRoutes?: ListRoutes | null;
  wholeRead?: WholeRead | null;
}

interface ReadScope extends DocumentScopeOptions {
  /** Whether every match is read, where a page stops once it is full. */
  isWhole?: boolean;
  /** The order a list is read in; null for a read of every match, whatever the order. */
  by?: Record<string, 1 | -1> | null;
  /** Whether a list ends once a page is full. */
  isPage?: boolean;
  /** Where the side tables of list fields found the matches. */
  found?: FoundMatches | null;
}

export class QueryScope {
  static readonly #deepSkip = 100;
  //? Each value of a list is planned and read to the end of the page: past these it costs more than it can save.
  static readonly #eachValues = 20;
  static readonly #eachValueRows = 2000;
  //? Measured on Postgres 16: one look along the sort costs half a millisecond, and saves a sort of every match.
  static readonly #ledRows = 128;
  static readonly #passedPerLed = 4;
  static readonly #liveUnindexed = '+"removedAt" IS NULL';
  static readonly #latest = { createdAt: -1 } as const;
  readonly #table: string;
  readonly #compiler: QueryCompiler;
  readonly #dialect: SqlDialect;
  readonly #leadingNulls: LeadingNulls | null;
  readonly #listRoutes: ListRoutes | null;
  readonly #wholeRead: WholeRead | null;
  readonly #ways = new ListWays();

  constructor({
    table,
    compiler,
    dialect,
    leadingNulls = null,
    listRoutes = null,
    wholeRead = null,
  }: QueryScopeOptions) {
    this.#table = table;
    this.#compiler = compiler;
    this.#dialect = dialect;
    this.#leadingNulls = leadingNulls;
    this.#listRoutes = listRoutes;
    this.#wholeRead = wholeRead;
  }

  /** Whether a text search is all the filter asks. */
  static isSearch(query: DocumentQuery | undefined) {
    const [asked, ...others] = FilterParts.of(query ?? {});
    return !!asked && !others.length && isDocumentQueryNode(asked.query) && asked.query.kind === "search";
  }

  static isSteady(raws: string[]) {
    return raws.every((raw) => raw === QueryScope.#liveUnindexed);
  }

  listQuery(query: DocumentQuery | undefined, options: FindManyOptions, operation = "find") {
    const { where, params, joins, raws, matchesNone } = this.safeQuery(query, operation, {
      ...options,
      by: options.sample ? null : QueryScope.#keysOf(options.sort),
      isPage: !options.sample && Number(options.limit ?? 0) > 0,
    });
    const limitValue = Number(options.limit ?? 0);
    const skipValue = Number(options.skip ?? 0);
    const order = options.sample ? "ORDER BY random()" : `ORDER BY ${this.#pageOrder(query, options, joins)}`;
    const page = this.#page(limitValue, skipValue);
    const time = options.sample || joins.length ? null : QueryScope.#timeOf(options.sort);
    const isDeep = limitValue > 0 && Number.isSafeInteger(skipValue) && skipValue >= QueryScope.#deepSkip;
    const each = options.sample || joins.length ? null : this.#eachValuePage(query, options, operation);
    if (each)
      return {
        matchesNone,
        race: null,
        deep: null,
        looked: null,
        tail: `${each.sql} ${order}${page.sql}`,
        args: [...each.params, ...page.params],
      };
    const tailOf = (table: string, until?: SqlFrag) => ({
      sql: `FROM ${table}${this.joinSql(joins)} WHERE ${where}${until ? ` AND ${until.sql}` : ""} ${order}${page.sql}`,
      params: [...this.joinParams(joins), ...params, ...(until?.params ?? []), ...page.params],
    });
    const raceOf = () => {
      if (!joins.length) return this.raceOf(query, options);
      const [{ hits, ...join }] = joins;
      const newest = Object.keys(options.sort ?? {}).length ? null : hits?.newest;
      if (!newest) return this.#searchRaceOf(query, options, joins);
      if (options.sample || limitValue <= 0 || skipValue < 0 || !Number.isSafeInteger(limitValue + skipValue))
        return null;
      return new NewestMatches(newest.beyond, () => {
        const found = [{ ...join, ...newest.page({ sql: where, params }, limitValue, skipValue) }];
        return {
          tail: `FROM ${quoteIdent(this.#table)}${this.joinSql(found)} ${order}`,
          args: this.joinParams(found),
        };
      });
    };
    const plain = tailOf(quoteIdent(this.#table));
    return {
      matchesNone,
      race: raws.length || matchesNone ? null : raceOf(),
      deep: time && isDeep && this.#dialect.name === "sqlite" ? this.#deepPage(where, params, time, order, page) : null,
      looked: this.#lookedOf(query, options, tailOf),
      tail: plain.sql,
      args: plain.params,
    };
  }

  #lookedOf(query: DocumentQuery | undefined, options: FindManyOptions, of: LookedRead["of"]): LookedRead {
    const [limit, skip] = [Number(options.limit ?? 0), Number(options.skip ?? 0)];
    const [by = null] = options.sample ? [] : Object.entries(QueryScope.#keysOf(options.sort));
    return {
      query,
      of,
      ...(limit > 0 && { page: { by, size: limit, rows: limit + skip } }),
    };
  }

  sortOf(sort: SortOption): Record<string, 1 | -1> {
    return QueryScope.#keysOf(sort);
  }

  orderOf(sort: Record<string, 1 | -1>) {
    return this.#compiler.orderBy(sort);
  }

  /** The order Postgres walks an index of the sort for, and how far to look along it for a page of `rows`. */
  walkOf(sort: Record<string, 1 | -1>, rows: number): { order: string; looks: number } | null {
    const lead = rows > 0 && rows <= QueryScope.#ledRows ? this.#leadingNulls?.of({}, sort) : null;
    if (!lead) return null;
    const order = this.#ledBy(lead, sort);
    return { order, looks: QueryScope.#ledRows * QueryScope.#passedPerLed };
  }

  /** The order that has the newest match first, read from an index of the filter where one has it. */
  newestOrder(query: DocumentQuery, { withRemoved }: DocumentScopeOptions = {}) {
    return this.#pageOrder(query, { limit: 1, withRemoved }, []);
  }

  page(limit: number, skip: number): SqlFrag {
    return this.#page(limit, skip);
  }

  liveFilter(query: DocumentQuery): SqlFrag {
    return this.#filterOf(query);
  }

  /** The rows among `ids` that match, read by their ids: SQLite expects few of any index it was told nothing of. */
  within({ ids, tested }: FoundRows): SqlFrag {
    const { sql, params } =
      this.#dialect.name === "sqlite"
        ? this.#filterOf(tested, {
            unindexed: MemberRoutes.pathsOf(tested, (path) => this.#compiler.isArrayPath(path)),
            live: QueryScope.#liveUnindexed,
          })
        : this.#filterOf(tested);
    //? One element is in every row and the next in none, so Postgres has to plan for the one asked.
    const planned = this.#dialect.name === "postgres" ? ` ${PLANNED_PER_RUN}` : "";
    return { sql: `"id" IN (${ids.sql})${planned} AND ${sql}`, params: [...ids.params, ...params] };
  }

  /** How to read a sorted list whose filter an index narrows to an unknown number of rows; null for any other. */
  raceOf(query: DocumentQuery | undefined, options: FindManyOptions): ListRace | null {
    const [limit, skip] = [Number(options.limit ?? 0), Number(options.skip ?? 0)];
    if (options.sample || options.withRemoved || !Number.isSafeInteger(limit + skip)) return null;
    const keys = QueryScope.#keysOf(options.sort);
    const routes =
      this.#listRoutes?.of(query, keys) ??
      (this.#dialect.name === "postgres" ? this.#listRoutes?.unserved(query, keys) : null);
    if (!routes) return null;
    const page = this.#page(limit, skip);
    const terms = QueryCompiler.termsOf(keys);
    const order = this.#compiler.termsBy(terms);
    const table = quoteIdent(this.#table);
    const refuse = (refused: Routes) => this.#listRoutes?.refuse(refused);
    const readBy = ({ sql, params }: SqlFrag, by = order, from: SqlFrag = { sql: table, params: [] }) => ({
      tail: `FROM ${from.sql} WHERE ${sql} ORDER BY ${by}${page.sql}`,
      args: [...from.params, ...params, ...page.params],
    });
    const race = (sorted: SortTerms) => ({
      table: this.#table,
      routes,
      rows: limit && limit + skip,
      ways: this.#ways,
      refuse,
      filter: this.#filterOf(query),
      order: this.#compiler.termsBy(sorted),
      within: (route: IndexRoute, reach: number) => {
        const { walked, by } = this.#firstOf(route, sorted, reach);
        const from = { sql: walked, params: route.held.params };
        return { ...readBy(this.#filterOf(route.rest), by, from), rows: limit };
      },
    });
    if (this.#dialect.name === "postgres") {
      //? Postgres walks along the sort only for one that names `removedAt`.
      const others = [...routes.walks.slice(1), ...routes.narrow];
      const isServed = !limit || limit + skip > QueryScope.#ledRows || others.some(({ isExact }) => isExact);
      const lead = this.#leadingNulls?.of({}, keys);
      if (isServed || !lead || this.#leadingNulls?.of(query, keys)) return null;
      const { filter, order: led, ...asked } = race([...Object.entries(lead), ...terms]);
      return new ListRace({
        ...asked,
        filter,
        order: led,
        looksOnce: QueryScope.#ledRows * QueryScope.#passedPerLed,
        walk: () => readBy(filter, led),
        through: (route) => {
          if (!route.stretches) return readBy(filter);
          const { sql, params } = ListRoutes.rowsOf(route, table, "*");
          return readBy(filter, order, { sql: `(${sql}) AS ${table}`, params });
        },
      });
    }
    const contested = QueryScope.#pathsOf(routes);
    return new ListRace({
      ...race(terms),
      walk: (route) => {
        const { sql, params } = this.#filterOf(query, { unindexed: contested.difference(route.paths) });
        //? Read whole, a list may have a shorter way than the race knows of, as by an index for each part of an OR.
        const from = { sql: limit || route.known ? ListRoutes.sourceOf(route, table) : table, params: [] };
        return readBy({ sql: route.known ? `${route.known} AND ${sql}` : sql, params }, order, from);
      },
      through: (route) => {
        const found = ListRoutes.rowsOf(route, table, "rowid");
        const { sql, params } = this.#filterOf(route.rest, {
          unindexed: contested,
          live: QueryScope.#liveUnindexed,
        });
        return readBy({
          sql: `rowid IN (${found.sql}) AND ${sql}`,
          params: [...found.params, ...params],
        });
      },
    });
  }

  /** The first `reach` rows of an index in the order of its sort, and that order for a read of them. */
  #firstOf(route: IndexRoute, terms: SortTerms, reach: number) {
    //? Neither database sees that a path into the document of such a row is what the rows are in the order of.
    const keys = terms.map(([path], idx) => (baseDocumentColumns.has(path) ? null : quoteIdent(`_key${idx}`)));
    const named = keys.flatMap((key, idx) => (key ? [`, ${this.#compiler.fieldExpr(terms[idx][0])} AS ${key}`] : []));
    return {
      walked: `(SELECT *${named.join("")} FROM ${ListRoutes.sourceOf(route, quoteIdent(this.#table))} WHERE ${route.held.sql} ORDER BY ${this.#compiler.termsBy(terms)} LIMIT ${reach}) AS "walk"`,
      by: terms.map(([path, way], idx) => this.#dialect.orderTerm(keys[idx] ?? quoteIdent(path), way)).join(", "),
    };
  }

  /** How to read a page of a text search in the order of a sort that an index gives; null for any other. */
  #searchRaceOf(
    query: DocumentQuery | undefined,
    { limit, skip, sort, sample }: FindManyOptions,
    [{ hits }]: SearchJoin[],
  ): SearchRace | null {
    const [size, from] = [Number(limit ?? 0), Number(skip ?? 0)];
    if (!hits || !size || sample || !Number.isSafeInteger(size + from)) return null;
    if (!Object.keys(sort ?? {}).length) return null;
    const keys = QueryScope.#keysOf(sort);
    const routes = this.#listRoutes?.besides(query ?? {}, new Set(), keys);
    const [route] = routes?.walks ?? [];
    if (!routes || !route) return null;
    const { sql, params } = this.#filterOf(query, { unindexed: QueryScope.#pathsOf(routes).difference(route.paths) });
    const filter = {
      sql: `${route.known ? `${route.known} AND ` : ""}${sql} AND ${hits.holds.sql}`,
      params: [...params, ...hits.holds.params],
    };
    const order = this.#compiler.orderBy(keys);
    const page = this.#page(size, from);
    return new SearchRace({
      table: this.#table,
      hits,
      route,
      filter,
      order,
      rows: size + from,
      walk: () => ({
        tail: `FROM ${quoteIdent(this.#table)} WHERE ${filter.sql} ORDER BY ${order}${page.sql}`,
        args: [...filter.params, ...page.params],
      }),
    });
  }

  static #pathsOf({ walks, narrow }: Routes) {
    return new Set([...walks, ...narrow].flatMap(({ paths }) => [...paths]));
  }

  #filterOf(
    query: DocumentQuery | undefined,
    { unindexed, live }: { unindexed?: ReadonlySet<string>; live?: string } = {},
  ): SqlFrag {
    const isLive = live ? documentQueryHelper.raw(live) : documentQueryHelper.empty("removedAt");
    const { where, params } = this.#compiler.compile(documentQueryHelper.all(isLive, query), { unindexed });
    return { sql: where, params };
  }

  #eachValuePage(query: DocumentQuery | undefined, options: FindManyOptions, operation: string): SqlFrag | null {
    const rows = Number(options.limit ?? 0) + Number(options.skip ?? 0);
    if (!Number(options.limit ?? 0) || !Number.isSafeInteger(rows) || options.withRemoved) return null;
    const keys = QueryScope.#keysOf(options.sort);
    const each = this.#leadingNulls?.eachValueOf(query, keys);
    if (!each || each.queries.length > QueryScope.#eachValues) return null;
    if (each.queries.length * rows > QueryScope.#eachValueRows) return null;
    const table = quoteIdent(this.#table);
    const order = `ORDER BY ${this.#ledBy(each.lead, keys)} LIMIT ${rows}`;
    const pages = each.queries.map((one) => this.safeQuery(one, operation, options));
    return {
      sql: `FROM (${pages.map(({ where }) => `(SELECT * FROM ${table} WHERE ${where} ${order})`).join(" UNION ALL ")}) AS ${table}`,
      params: pages.flatMap(({ params }) => params),
    };
  }

  static #keysOf(sort: SortOption): Record<string, 1 | -1> {
    return sort && Object.keys(sort).length ? sort : QueryScope.#latest;
  }

  #ledBy(lead: Record<string, 1 | -1>, keys: Record<string, 1 | -1>) {
    const led = Object.entries(lead).map(([path, way]) => this.#dialect.orderTerm(this.#compiler.fieldExpr(path), way));
    return [...led, this.#compiler.orderBy(keys)].join(", ");
  }

  // One statement, so the time found and the rows read from it are of the same moment.
  #deepPage(where: string, params: unknown[], time: PageTime, order: string, page: SqlFrag): DeepPageSql {
    const table = quoteIdent(this.#table);
    const at = quoteIdent(time.column);
    const [reached, passed] = time.direction === -1 ? ["<=", ">"] : [">=", "<"];
    const walk = `SELECT ${at} AS "at" FROM ${table} WHERE ${where} ORDER BY ${this.#dialect.orderTerm(at, time.direction)} LIMIT 1 OFFSET ?`;
    const edge = `(SELECT "at" FROM "edge")`;
    const above = `SELECT count(*) FROM ${table} WHERE ${where} AND ${at} ${passed} ${edge}`;
    return {
      walk,
      head: `WITH "edge" AS MATERIALIZED (${walk})`,
      tail: `FROM ${table} WHERE ${where} AND ${at} ${reached} ${edge} ${order}${page.sql} - (${above})`,
      args: [...params, ...page.params, ...params, ...page.params, ...params],
    };
  }

  //? Only the columns every row has a time in: a NULL compares with nothing, and its rows would drop out of the page.
  static #timeOf(sort: SortOption): PageTime | null {
    const [term, ...rest] = Object.entries(sort ?? {});
    if (!term) return { column: "createdAt", direction: -1 };
    const [column, direction] = term;
    return !rest.length && (column === "createdAt" || column === "updatedAt") ? { column, direction } : null;
  }

  //? The page size stays in the text: SQLite compiles a bound LIMIT into the statement and prepares it again each
  //? time the parameter is bound, so only the offset, which it leaves a parameter, keeps one prepared statement.
  #page(limit: number, skip: number): SqlFrag {
    if (!limit && !skip) return { sql: "", params: [] };
    //? SQLite reads an OFFSET after a LIMIT alone, and -1 there is no limit.
    const all = this.#dialect.name === "sqlite" ? " LIMIT -1" : "";
    return { sql: `${limit ? ` LIMIT ${limit}` : all} OFFSET ?`, params: [this.#offset(skip)] };
  }

  //? What the offset written into the text read as: none when it is not a number, and on Postgres a fraction rounded
  //? half away from zero, where SQLite refuses one and still does.
  #offset(skip: number) {
    if (!skip) return 0;
    return this.#dialect.name === "postgres" ? Math.sign(skip) * Math.round(Math.abs(skip)) : skip;
  }

  safeQuery(
    query: DocumentQuery | undefined,
    operation: string,
    { withRemoved = false, isWhole = false, by = isWhole ? null : undefined, isPage = false, found }: ReadScope,
  ) {
    if (withRemoved) {
      const compiled = this.#compiler.compile(query ?? {});
      // The search mirror drops a row when it is removed, so the join would silently leave every removed row out.
      if (compiled.joins.length)
        throw new DocumentStoreError("invalidQuery", `q.search() cannot see removed rows on "${this.#table}"`);
      return compiled;
    }
    const conflict = LiveRowScope.conflictOf(query);
    if (conflict)
      throw new DocumentStoreError(
        "invalidQuery",
        `${operation} on "${this.#table}" can never match (${conflict}); ${operation.startsWith("remove") ? "a remove reaches live rows only" : "pass { withRemoved: true }"}`,
      );
    const longer = this.#longerOf(query, { isWhole, by, isPage });
    const live =
      longer === "live" ? documentQueryHelper.raw(QueryScope.#liveUnindexed) : documentQueryHelper.empty("removedAt");
    const compiled = this.#compiler.compile(documentQueryHelper.all(live, query ?? {}), {
      unindexed: longer && longer !== "live" ? longer : undefined,
    });
    if (compiled.joins.length)
      return { ...compiled, joins: compiled.joins.map((join) => this.#withinIndexes(query ?? {}, join)) };
    if (!found) return compiled;
    const { sql: where, params } = this.within({
      ...found,
      tested: query === found.query ? found.tested : (query ?? {}),
    });
    return { ...compiled, where, params };
  }

  #withinIndexes(query: DocumentQuery, join: SearchJoin): SearchJoin {
    const indexed = (join.within && this.#listRoutes?.rowsBy(query, quoteIdent(this.#table))) ?? [];
    return indexed.length ? { ...join, ...join.within?.(indexed) } : join;
  }

  //? SQLite is given no statistics, so it expects 10 rows from `"removedAt" IS NULL` on an index leading with it and
  //? reads every live row sooner than five ids by primary key. The `+` keeps that index out of a read by a list of ids.
  //? With statistics it expects what a page costs of them, and that is fewer rows than each of a handful of tenants has.
  /** The indexes a read is kept from. */
  #longerOf(query: DocumentQuery | undefined, { isWhole, by, isPage = false }: ReadScope): LongerWay | null {
    const isPlain =
      (this.#dialect.name === "sqlite" && QueryScope.#listsIds(query)) ||
      (isWhole && this.#wholeRead?.isTableScan(query));
    if (isPlain) return "live";
    if (by === undefined || !this.#wholeRead?.isMostlyLive()) return null;
    return this.#listRoutes?.longerOf(query, { sort: by, isPage, liveShare: this.#wholeRead.liveShare }) ?? null;
  }

  static #listsIds(query: DocumentQuery | undefined): boolean {
    if (!query) return false;
    if (isDocumentQueryNode(query))
      return query.kind === "all" && query.queries.some((sub) => QueryScope.#listsIds(sub));
    const { id } = query as { id?: unknown };
    return (
      isDocumentQueryNode(id) && id.kind === "op" && id.op === "oneOf" && Array.isArray(id.value) && id.value.length > 0
    );
  }

  // An atomic write has no join for the search; ignoring it would widen the write to every other match.
  writeQuery(query: DocumentQuery | undefined, operation: string, options: ReadScope) {
    const compiled = this.safeQuery(query, operation, options);
    if (compiled.joins.length)
      throw new DocumentStoreError(
        "invalidQuery",
        `q.search() cannot be used in ${operation} on "${this.#table}"; query-level writes take no join.`,
      );
    return compiled;
  }

  joinSql(joins: SearchJoin[]) {
    return joins.length ? ` ${joins.map((join) => join.sql).join(" ")}` : "";
  }

  // The JOIN precedes the WHERE in the text, so its bindings go first; a wrong order raises nothing, just wrong rows.
  joinParams(joins: SearchJoin[]) {
    return joins.flatMap((join) => join.params);
  }

  // Only for a page: a list read whole is not cut short by the index's order, so its plan is left as it was.
  #pageOrder(query: DocumentQuery | undefined, { sort, limit, withRemoved }: FindManyOptions, joins: SearchJoin[]) {
    const order = this.#orderBy(sort, joins);
    if (!this.#leadingNulls || !Number(limit ?? 0) || withRemoved || joins.length) return order;
    const keys = QueryScope.#keysOf(sort);
    const lead = this.#leadingNulls.of(query, keys);
    return lead ? this.#ledBy(lead, keys) : order;
  }

  // Scores sort best-first ascending (bm25 is negative; Postgres negates its rank), `id` keeping paging stable on ties.
  // An explicit sort wins; `relevance` arrives as an empty sort map.
  #orderBy(sort: SortOption, joins: SearchJoin[]) {
    const explicit = sort && Object.keys(sort).length ? sort : null;
    if (!explicit && joins.length) return `${joins[0].alias}."score", ${quoteIdent(this.#table)}."id" DESC`;
    return this.#compiler.orderBy(explicit ?? undefined);
  }
}
