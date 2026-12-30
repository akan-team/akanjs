import { IndexRead } from "./IndexRead";
import { type IndexRoute, ListRoutes, type Routes } from "./ListRoutes";
import { type ListKeys, type ListWay, ListWays } from "./ListWays";
import type { SqlFrag } from "./types";
import { quoteIdent } from "./values";

/** Asks the database the race's questions; none of the answers becomes a row of the list. */
export interface ListReferee {
  /** Whether `sql` is answered through an index on more than whether a row is live. */
  narrows(sql: string): Promise<boolean>;
  first<Row>(sql: string, params: unknown[]): Promise<Row | null>;
}

/** The rest of a statement that reads the list, from its FROM on. */
export interface ListTail {
  tail: string;
  args: unknown[];
}

/** A page read no further than it was full before: with fewer than `rows` rows it is not the page. */
export interface FilledPage extends ListTail {
  rows: number;
}

export interface ListRaceOptions {
  table: string;
  routes: Routes;
  filter: SqlFrag;
  order: string;
  /** The matches up to the end of the page, 0 for a list read whole. */
  rows: number;
  /** How far one look goes along the sort, where the database finds the matches by itself if the page fills later. */
  looksOnce?: number;
  /** Reads the list along `route`, an index of its sort. */
  walk: (route: IndexRoute) => ListTail;
  /** Reads the rows `route` narrows the filter to, and sorts them. */
  through: (route: IndexRoute) => ListTail;
  /** Reads the page along `route`, and no more than `reach` rows of it. */
  within: (route: IndexRoute, reach: number) => FilledPage;
  /** The ways the lists of this table were read before. */
  ways: ListWays;
  refuse: (routes: Routes) => void;
}

export interface SettledList extends ListTail {
  isWalk: boolean;
}

interface SettledWay extends Omit<ListWay, "held"> {
  route: IndexRoute;
}

//? SQLite has no histogram: it takes a quarter of the rows for any range and an average for any value, so it reads the
//? whole table along the sort for a filter nothing meets, or sorts every row for one all of them do. Both ways are tried
//? a little further each time until one of them ends, so the price is within a few times that of the shorter one. A
//? single probe is not enough: many matches fill a page at once, or none of it where they all are the oldest rows.
export class ListRace {
  static readonly #firstReach = 64;
  static readonly #stride = 4;
  //? Measured on SQLite: a row found through an index and sorted costs four passed on the walk in a list read whole.
  static readonly #passedPerFound = 4;
  //? And a look passes sixty entries of an index and more in the time it takes to test one row. The rows behind a value
  //? are counted anew each time the race goes on, so they get a smaller part of it.
  static readonly #heldPerTested = 64;
  static readonly #countedPerTested = 8;
  //? A list of other values may have a shorter way than the one kept for its shape, which leads through no more rows.
  static readonly #reachOfShape = 256;
  //? An index that only its condition leads to is looked along this far and no further: every filter that meets the
  //? condition asks it, and most of them are answered sooner another way.
  static readonly #reachByWhere = 256;
  readonly #options: ListRaceOptions;
  readonly #keys: ListKeys;
  #known: SettledWay | null;
  /** A walk that did not fill the page, and how far it was looked along. */
  #short: SettledWay | null = null;

  constructor(options: ListRaceOptions) {
    const { filter, order, rows, ways, routes } = options;
    this.#options = options;
    this.#keys = ListWays.keysOf([filter.sql, order, rows], filter.params);
    const kept = ways.of(this.#keys);
    const route = kept && routes[kept.isWalk ? "walks" : "narrow"].find(({ held }) => Bun.hash(held.sql) === kept.held);
    this.#known = route ? { ...kept, route } : null;
  }

  /** The page in one statement, where the last one was full along an index of its sort. */
  filled(): FilledPage | null {
    return this.#known?.by === "fills" ? this.#options.within(this.#known.route, this.#known.reach) : null;
  }

  /** Told that SQLite would not read by an index its statements named. */
  refuse() {
    this.#options.refuse(this.#options.routes);
  }

  /** Told of a kept way that led to another end than before. */
  forget() {
    if (this.#known?.by === "fills") this.#short = this.#known;
    this.#options.ways.forget(this.#keys);
    this.#known = null;
  }

  /** The statement to read the list with, or null where the list's own is to find the shorter way. */
  async settle(referee: ListReferee): Promise<SettledList | null> {
    try {
      return await this.#settled(referee);
    } catch (error) {
      if (!IndexRead.isRefused(error)) throw error;
      this.refuse();
      return null;
    }
  }

  async #settled(referee: ListReferee): Promise<SettledList | null> {
    if (this.#known && (await this.#holds(referee, this.#known))) return this.#listOf(this.#known);
    if (this.#known) this.forget();
    const way = await this.#race(referee);
    if (!way) return null;
    const { ways, looksOnce } = this.#options;
    const isOfShape = !!looksOnce || (way.by !== "small" && way.reach <= ListRace.#reachOfShape);
    const { route, ...found } = way;
    ways.keep(this.#keys, { ...found, held: Bun.hash(route.held.sql) }, isOfShape);
    return this.#listOf(way);
  }

  async #race(referee: ListReferee): Promise<SettledWay | null> {
    const { routes, rows, looksOnce } = this.#options;
    if (looksOnce) {
      const [[walk], [route]] = [routes.walks, routes.narrow];
      if (route && !(await this.#goesBeyond(referee, route, looksOnce)))
        return { isWalk: false, route, by: "ends", reach: looksOnce };
      const isFilled = await this.#isFilledWithin(referee, walk, looksOnce);
      return isFilled ? { isWalk: true, route: walk, by: "fills", reach: looksOnce } : null;
    }
    const narrow: IndexRoute[] = [];
    for (const route of routes.narrow) {
      const isTaken = route.isByWhere
        ? !!route.name && !(await this.#goesBeyond(referee, route, ListRace.#reachByWhere))
        : await this.#narrows(referee, route);
      if (isTaken) narrow.push(route);
    }
    if (!narrow.length) return null;
    const unsettled = new Set(routes.walks);
    for (let reach = ListRace.#firstReach; ; reach *= ListRace.#stride) {
      for (const route of narrow)
        if (!(await this.#goesBeyond(referee, route, reach))) return { isWalk: false, route, by: "ends", reach };
      if (!rows) {
        const passed = reach * ListRace.#passedPerFound;
        for (const route of routes.walks)
          if (!(await this.#goesBeyond(referee, route, passed)))
            return { isWalk: true, route, by: "ends", reach: passed };
        continue;
      }
      if (reach >= rows)
        for (const route of routes.walks)
          if (await this.#isFilledWithin(referee, route, reach)) return { isWalk: true, route, by: "fills", reach };
      for (const route of unsettled) {
        const further = reach * ListRace.#stride;
        const isShorter = await this.#passesFewer(referee, route, narrow, further);
        if (isShorter) return { isWalk: true, route, by: "small", reach: further };
        if (isShorter === false) unsettled.delete(route);
      }
    }
  }

  /** Whether the look that settled `way` finds the same again. */
  async #holds(referee: ListReferee, { isWalk, route, by, reach }: SettledWay): Promise<boolean> {
    if (by === "fills") return await this.#isFilledWithin(referee, route, reach);
    if (by === "small") return (await this.#lengthOf(referee, route, reach)) !== null;
    //? New statistics may lead SQLite another way, and a look along no index reads the whole table.
    if (!isWalk && !this.#options.looksOnce && !(await this.#narrows(referee, route))) return false;
    return !(await this.#goesBeyond(referee, route, reach));
  }

  async #narrows(referee: ListReferee, route: IndexRoute): Promise<boolean> {
    return !!route.name || (await referee.narrows(this.#beyond(route).sql));
  }

  #listOf({ isWalk, route }: SettledWay): SettledList {
    return { ...this.#options[isWalk ? "walk" : "through"](route), isWalk };
  }

  /**
   * Whether the walk passes fewer rows than any index finds even where all the matches are at its far end; null where
   * a look at `reach` rows costs less than the answer.
   */
  async #passesFewer(referee: ListReferee, walk: IndexRoute, narrow: IndexRoute[], reach: number) {
    const rows = await this.#lengthOf(referee, walk, reach);
    if (rows === null) return null;
    for (const route of narrow) if (!(await this.#goesBeyond(referee, route, Math.floor(rows / 2)))) return false;
    return true;
  }

  /** How many rows the walk has at most. The last rowid tells it of a whole table, removed rows among them. */
  async #lengthOf(referee: ListReferee, walk: IndexRoute, reach: number) {
    const { paths, held } = walk;
    if (!paths.size) {
      const all = `SELECT max(rowid) AS "rows" FROM ${quoteIdent(this.#options.table)}`;
      const last = await referee.first<{ rows: number | null }>(all, []);
      return last?.rows && last.rows <= reach * ListRace.#heldPerTested ? last.rows : null;
    }
    const most = reach * ListRace.#countedPerTested;
    const some = `SELECT 1 FROM ${this.#sourceOf(walk)} WHERE ${held.sql} LIMIT ?`;
    const counted = await referee.first<{ rows: number }>(`SELECT count(*) AS "rows" FROM (${some})`, [
      ...held.params,
      most + 1,
    ]);
    return counted && counted.rows <= most ? counted.rows : null;
  }

  //? Postgres expects the rows of a filter many match to come soon on a scan of the table. Where they are the newest it
  //? passes all the others first, so its look asks for the order of the index.
  #beyond(route: IndexRoute): SqlFrag {
    const { table, looksOnce } = this.#options;
    if (looksOnce) {
      const { sql, params } = ListRoutes.someOf(route, quoteIdent(table), looksOnce);
      return { sql: `SELECT 1 FROM (${sql}) AS "found" LIMIT 1 OFFSET ?`, params };
    }
    const { sql, params } = ListRoutes.rowsOf(route, quoteIdent(table), "1");
    return { sql: `${sql} LIMIT 1 OFFSET ?`, params };
  }

  #sourceOf(route: IndexRoute) {
    return ListRoutes.sourceOf(route, quoteIdent(this.#options.table));
  }

  async #goesBeyond(referee: ListReferee, route: IndexRoute, reach: number) {
    const { sql, params } = this.#beyond(route);
    return !!(await referee.first(sql, [...params, reach]));
  }

  async #isFilledWithin(referee: ListReferee, walk: IndexRoute, passed: number) {
    if (this.#short?.route === walk && passed <= this.#short.reach) return false;
    const { filter, order, rows } = this.#options;
    const { held } = walk;
    const walked = `SELECT * FROM ${this.#sourceOf(walk)} WHERE ${held.sql} ORDER BY ${order} LIMIT ${passed}`;
    return !!(await referee.first(`SELECT 1 FROM (${walked}) AS "walk" WHERE ${filter.sql} LIMIT 1 OFFSET ?`, [
      ...held.params,
      ...filter.params,
      rows - 1,
    ]));
  }
}
