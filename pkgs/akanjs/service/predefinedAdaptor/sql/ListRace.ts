import { type IndexRoute, ListRoutes, type Routes } from "./ListRoutes";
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
}

export interface SettledList extends ListTail {
  isWalk: boolean;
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
  readonly #options: ListRaceOptions;
  readonly #from: string;

  constructor(options: ListRaceOptions) {
    this.#options = options;
    this.#from = `FROM ${quoteIdent(options.table)}`;
  }

  /** The statement to read the list with, or null where the list's own is to find the shorter way. */
  async settle(referee: ListReferee): Promise<SettledList | null> {
    const { routes, rows, looksOnce } = this.#options;
    if (looksOnce) {
      const [[walk], [route]] = [routes.walks, routes.narrow];
      if (route && !(await this.#goesBeyond(referee, route, looksOnce))) return this.#through(route);
      return (await this.#isFilledWithin(referee, walk, looksOnce)) ? this.#walk(walk) : null;
    }
    const narrow: IndexRoute[] = [];
    for (const route of routes.narrow) if (await referee.narrows(this.#beyond(route).sql)) narrow.push(route);
    if (!narrow.length) return null;
    for (let reach = ListRace.#firstReach; ; reach *= ListRace.#stride) {
      for (const route of narrow) if (!(await this.#goesBeyond(referee, route, reach))) return this.#through(route);
      if (reach < rows) continue;
      const passed = rows ? reach : reach * ListRace.#passedPerFound;
      for (const walk of routes.walks) if (!(await this.#goesBeyond(referee, walk, passed))) return this.#walk(walk);
      if (!rows) continue;
      for (const walk of routes.walks) if (await this.#isFilledWithin(referee, walk, reach)) return this.#walk(walk);
    }
  }

  #walk(route: IndexRoute): SettledList {
    return { ...this.#options.walk(route), isWalk: true };
  }

  #through(route: IndexRoute): SettledList {
    return { ...this.#options.through(route), isWalk: false };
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

  async #goesBeyond(referee: ListReferee, route: IndexRoute, reach: number) {
    const { sql, params } = this.#beyond(route);
    return !!(await referee.first(sql, [...params, reach]));
  }

  async #isFilledWithin(referee: ListReferee, { held }: IndexRoute, passed: number) {
    const { filter, order, rows } = this.#options;
    const walked = `SELECT * ${this.#from} WHERE ${held.sql} ORDER BY ${order} LIMIT ${passed}`;
    return !!(await referee.first(`SELECT 1 FROM (${walked}) AS "walk" WHERE ${filter.sql} LIMIT 1 OFFSET ?`, [
      ...held.params,
      ...filter.params,
      rows - 1,
    ]));
  }
}
