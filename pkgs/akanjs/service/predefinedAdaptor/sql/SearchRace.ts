import type { ListReferee, ListTail, SettledList } from "./ListRace";
import type { IndexRoute } from "./ListRoutes";
import type { SearchHits, SqlFrag } from "./types";
import { quoteIdent } from "./values";

export interface SearchRaceOptions {
  table: string;
  hits: SearchHits;
  /** The index in the order of the sort. */
  route: IndexRoute;
  /** The whole filter, the search as a test of each row included. */
  filter: SqlFrag;
  order: string;
  /** The matches up to the end of the page. */
  rows: number;
  walk: () => ListTail;
}

//? A search joined to its rows scores, reads and sorts every hit for one page. A word many rows have fills the page
//? within a few of the newest, read along the sort and looked up among the hits; one few have would pass every row.
//? Measured on SQLite: joining a hit takes as long as passing four to seven rows. So the walk may pass as many rows as
//? there are hits, and a page it does not fill by then costs two fifths more than without the look.
export class SearchRace {
  static readonly #leastHits = 500;
  readonly #options: SearchRaceOptions;

  constructor(options: SearchRaceOptions) {
    this.#options = options;
  }

  /** The statement to read the page along the sort with, or null where the hits are the shorter way. */
  async settle(referee: ListReferee): Promise<SettledList | null> {
    const { hits, walk } = this.#options;
    const found = await referee.first<{ hits: number }>(hits.count.sql, hits.count.params);
    const count = Number(found?.hits ?? 0);
    if (count < SearchRace.#leastHits) return null;
    //? Written into the statement, so only its powers of two are kept prepared.
    const reach = 2 ** Math.floor(Math.log2(count));
    return (await this.#endsWithin(referee, reach)) || (await this.#isFilledWithin(referee, reach))
      ? { ...walk(), isWalk: true }
      : null;
  }

  async #endsWithin(referee: ListReferee, reach: number) {
    const { table, route } = this.#options;
    const beyond = `SELECT 1 FROM ${quoteIdent(table)} WHERE ${route.held.sql} LIMIT 1 OFFSET ?`;
    return !(await referee.first(beyond, [...route.held.params, reach]));
  }

  async #isFilledWithin(referee: ListReferee, reach: number) {
    const { table, route, filter, order, rows } = this.#options;
    if (rows > reach) return false;
    const passed = `SELECT * FROM ${quoteIdent(table)} WHERE ${route.held.sql} ORDER BY ${order} LIMIT ${reach}`;
    return !!(await referee.first(
      `SELECT 1 FROM (${passed}) AS ${quoteIdent(table)} WHERE ${filter.sql} LIMIT 1 OFFSET ?`,
      [...route.held.params, ...filter.params, rows - 1],
    ));
  }
}
