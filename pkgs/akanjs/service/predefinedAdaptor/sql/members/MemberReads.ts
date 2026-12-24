import type { DocumentQuery, DocumentScopeOptions } from "akanjs/document";
import type { ListReferee, ListTail } from "../ListRace";
import type { QueryScope } from "../QueryScope";
import type { FindManyOptions, SqlDialect, SqlFrag } from "../types";
import { quoteIdent } from "../values";
import type { MemberBranch, MemberPlan, MemberRoutes } from "./MemberRoutes";
import { MEMBER_ID } from "./types";

/** The ids of the rows a filter may match, found through the side tables, and what is left to test on each row. */
export interface FoundRows {
  ids: SqlFrag;
  tested: DocumentQuery;
}

/** How to read every match of `query`; `counted` answers how many there are without reading a row. */
export interface FoundMatches extends FoundRows {
  query: DocumentQuery;
  counted: SqlFrag | null;
}

interface MatchOptions extends DocumentScopeOptions {
  /** Keeps the whole filter on the row: Postgres tests a row again once it was changed meanwhile. */
  isWrite?: boolean;
  /** Whether nothing but the number of matches is asked. */
  isCount?: boolean;
}

interface Page {
  limit: number;
  skip: number;
}

interface MemberReadsOptions {
  table: string;
  dialect: SqlDialect;
  scope: QueryScope;
  routes: MemberRoutes;
  referee: ListReferee;
}

/** Reads the rows a filter asks an element of a list for through the side tables, where they are the shorter way. */
export class MemberReads {
  static readonly #firstReach = 64;
  static readonly #stride = 4;
  //? Measured on SQLite: a row looked up by its id costs four read in the order of the table.
  static readonly #scannedPerFound = 4;
  readonly #options: MemberReadsOptions;

  constructor(options: MemberReadsOptions) {
    this.#options = options;
  }

  /** The rest of the statement that reads a list, from its FROM on; null where the plain one stands. */
  async list(query: DocumentQuery | undefined, options: FindManyOptions): Promise<ListTail | null> {
    const page = { limit: Number(options.limit ?? 0), skip: Number(options.skip ?? 0) };
    if (options.withRemoved || options.sample || !query) return null;
    if (![page.limit, page.skip].every((part) => Number.isSafeInteger(part) && part >= 0)) return null;
    const { scope, routes, table } = this.#options;
    const sort = scope.sortOf(options.sort);
    const plan = routes.of(query, page.limit ? sort : undefined);
    const last = page.limit && page.limit + page.skip;
    if (!plan || !(await this.#isShorter(plan, query, sort, last))) return null;
    const [branch, ...others] = plan.branches;
    const isCut = !others.length && !!branch.order && !!page.limit;
    const cut = isCut ? page : { limit: last, skip: 0 };
    const ids = this.#union(plan.branches.map((part) => this.#idsOf(part, sort, cut)));
    const where = scope.within({ ids, tested: this.#testedOf(plan, query) });
    const rows = isCut ? { sql: "", params: [] } : scope.page(page.limit, page.skip);
    const order = (await this.#walkFills(plan, query, sort, last)) ?? scope.orderOf(sort);
    return {
      tail: `FROM ${quoteIdent(table)} WHERE ${where.sql} ORDER BY ${order}${rows.sql}`,
      args: [...where.params, ...rows.params],
    };
  }

  //? Postgres knows how many rows hold an element and not where along the sort they are, so it would walk past all the
  //? others to a few old ones. It is given the order an index can be walked in only once a look ahead filled the page.
  async #walkFills(plan: MemberPlan, query: DocumentQuery, sort: Record<string, 1 | -1>, rows: number) {
    const { scope, dialect, referee, table } = this.#options;
    const walk = dialect.name === "postgres" && !MemberReads.#isOrdered(plan) ? scope.walkOf(sort, rows) : null;
    if (!walk) return null;
    const { sql, params } = this.#matchesOf(plan);
    if (!(await referee.first(`${sql} LIMIT 1 OFFSET ?`, [...params, walk.looks]))) return null;
    const passed = `SELECT * FROM ${quoteIdent(table)} WHERE "removedAt" IS NULL ORDER BY ${walk.order} LIMIT ${walk.looks}`;
    const filter = scope.liveFilter(query);
    const filled = `SELECT 1 FROM (${passed}) AS "walk" WHERE ${filter.sql} LIMIT 1 OFFSET ?`;
    return (await referee.first(filled, [...filter.params, rows - 1])) ? walk.order : null;
  }

  static #isOrdered({ branches }: MemberPlan) {
    return branches.every(({ side, order }) => !side || order !== null);
  }

  /** One row for each match an index finds, some of them more than once. */
  #matchesOf({ branches }: MemberPlan): SqlFrag {
    const { table } = this.#options;
    const { sql, params } = this.#union(
      branches.map((branch) => ({
        sql: branch.side
          ? `SELECT 1 ${this.#walkOf(branch, false).from}`
          : `SELECT 1 FROM ${quoteIdent(table)} WHERE ${branch.held.sql}`,
        params: branch.held.params,
      })),
    );
    return { sql: `SELECT 1 FROM (${sql}) AS "_own"`, params };
  }

  async matches(
    query: DocumentQuery | undefined,
    { withRemoved = false, isWrite = false, isCount = false }: MatchOptions = {},
  ): Promise<FoundMatches | null> {
    if (withRemoved || !query) return null;
    const plan = this.#options.routes.of(query);
    if (!plan) return null;
    const counted = isCount ? this.#countedOf(plan) : null;
    if (!counted && !(await this.#isShorter(plan, query, {}, 0))) return null;
    const ids = this.#union(plan.branches.map((branch) => this.#idsOf(branch, {}, { limit: 0, skip: 0 })));
    return { query, ids, tested: isWrite ? query : this.#testedOf(plan, query), counted };
  }

  // The side table is as current as the row, so what it answers is not tested again on Postgres, which would expect
  // next to nothing of a list holding an element and plan for that. On SQLite the test costs little and is kept.
  #testedOf({ branches: [branch, ...others] }: MemberPlan, query: DocumentQuery): DocumentQuery {
    return this.#options.dialect.name === "postgres" && !others.length && branch.side ? (branch.rest ?? {}) : query;
  }

  #countedOf({ branches }: MemberPlan): SqlFrag | null {
    if (branches.some(({ side, rest }) => !side || rest)) return null;
    const [only, ...others] = branches;
    if (!others.length && !only.repeats)
      return { sql: `FROM ${quoteIdent(only.side ?? "")} WHERE ${only.held.sql}`, params: only.held.params };
    const ids = branches.map(
      ({ side, held }) => `SELECT DISTINCT ${MEMBER_ID} FROM ${quoteIdent(side ?? "")} WHERE ${held.sql}`,
    );
    return { sql: `FROM (${ids.join(" UNION ")}) AS "_found"`, params: branches.flatMap(({ held }) => held.params) };
  }

  #union(parts: SqlFrag[]): SqlFrag {
    if (parts.length === 1) return parts[0];
    return {
      sql: parts.map(({ sql }, idx) => `SELECT * FROM (${sql}) AS "_b${idx}"`).join(" UNION ALL "),
      params: parts.flatMap(({ params }) => params),
    };
  }

  #idsOf(branch: MemberBranch, sort: Record<string, 1 | -1>, { limit, skip }: Page): SqlFrag {
    const { scope, table } = this.#options;
    if (!branch.side) {
      const every = scope.liveFilter(branch.filter);
      if (!limit) return { ...every, sql: `SELECT "id" FROM ${quoteIdent(table)} WHERE ${every.sql}` };
      const { tail, args } = scope.listQuery(branch.filter, { sort, limit });
      return { sql: `SELECT "id" ${tail}`, params: args };
    }
    const { from, params } = this.#walkOf(branch, !!branch.order && !!limit);
    if (!branch.order || !limit) return { sql: `SELECT ${MEMBER_ID} ${from}`, params };
    const page = scope.page(limit, skip);
    return {
      sql: `SELECT ${MEMBER_ID} ${from} ORDER BY ${branch.order}${page.sql}`,
      params: [...params, ...page.params],
    };
  }

  /** The ids of a branch, with what is left of its filter tested on each row on the way where `isTested`. */
  #walkOf({ side, held, rest }: MemberBranch, isTested: boolean) {
    const { table, dialect, scope } = this.#options;
    const from = `FROM ${quoteIdent(side ?? "")}`;
    if (!isTested || !rest) return { from: `${from} WHERE ${held.sql}`, params: held.params };
    const tested = scope.liveFilter(rest);
    //? SQLite takes the tables of a CROSS JOIN in the order they are written.
    const join = dialect.name === "sqlite" ? "CROSS JOIN" : "JOIN";
    return {
      from: `${from} ${join} ${quoteIdent(table)} ON "id" = ${MEMBER_ID} WHERE ${held.sql} AND ${tested.sql}`,
      params: [...held.params, ...tested.params],
    };
  }

  //? SQLite would not know which of two indexes finds fewer rows, so each is followed a little further in turn until one
  //? ends or fills the page. Postgres knows how often a value comes up, and chooses in the one statement.
  async #isShorter(plan: MemberPlan, query: DocumentQuery, sort: Record<string, 1 | -1>, rows: number) {
    const { branches, narrow, walks } = plan;
    const { referee, dialect, table, scope } = this.#options;
    const isOrdered = rows > 0 && MemberReads.#isOrdered(plan);
    if (dialect.name === "postgres" || (isOrdered && branches.every(({ rest }) => !rest))) return true;
    const live = `SELECT 1 FROM ${quoteIdent(table)} WHERE "removedAt" IS NULL LIMIT 1 OFFSET ?`;
    const rivals = [{ sql: live, params: [] as unknown[], times: MemberReads.#scannedPerFound }];
    for (const { held } of narrow) {
      const beyond = `SELECT 1 FROM ${quoteIdent(table)} WHERE ${held.sql} LIMIT 1 OFFSET ?`;
      if (await referee.narrows(beyond)) rivals.push({ sql: beyond, params: held.params, times: 1 });
    }
    const sorted = rows && !isOrdered ? walks : [];
    const goesBeyond = async ({ sql, params }: SqlFrag, reach: number) =>
      !!(await referee.first(sql, [...params, reach]));
    const own = this.#matchesOf(plan);
    const found = { sql: `${own.sql} LIMIT 1 OFFSET ?`, params: own.params };
    for (let reach = MemberReads.#firstReach; ; reach *= MemberReads.#stride) {
      if (!(await goesBeyond(found, reach))) return true;
      for (const rival of rivals) if (!(await goesBeyond(rival, reach * rival.times))) return false;
      if (!rows || reach < rows) continue;
      if (isOrdered && branches.length === 1 && (await this.#fillsWithin(branches[0], reach, rows))) return true;
      for (const { held } of sorted) {
        const filter = scope.liveFilter(query);
        const passed = `SELECT * FROM ${quoteIdent(table)} WHERE ${held.sql} ORDER BY ${scope.orderOf(sort)} LIMIT ${reach}`;
        const filled = `SELECT 1 FROM (${passed}) AS "walk" WHERE ${filter.sql} LIMIT 1 OFFSET ?`;
        if (await referee.first(filled, [...held.params, ...filter.params, rows - 1])) return false;
      }
    }
  }

  async #fillsWithin({ side, held, order, rest }: MemberBranch, passed: number, rows: number) {
    const { referee, table, scope } = this.#options;
    const ahead = `SELECT ${MEMBER_ID} FROM ${quoteIdent(side ?? "")} WHERE ${held.sql} ORDER BY ${order} LIMIT ${passed}`;
    const tested = scope.liveFilter(rest ?? {});
    const filled = `SELECT 1 FROM (${ahead}) AS "walk" CROSS JOIN ${quoteIdent(table)} ON "id" = ${MEMBER_ID} WHERE ${tested.sql} LIMIT 1 OFFSET ?`;
    return !!(await referee.first(filled, [...held.params, ...tested.params, rows - 1]));
  }
}
