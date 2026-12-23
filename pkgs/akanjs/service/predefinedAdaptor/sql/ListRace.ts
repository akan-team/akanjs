import type { IndexRoute, Routes } from "./ListRoutes";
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
  /** Whether the database knows by a histogram how to read the matches that are too few for the walk. */
  isPlannerTrusted?: boolean;
  /** Reads the list along the index of its sort. */
  walk: () => ListTail;
  /** Reads every row `route` narrows the filter to, and sorts them. */
  through: (route: IndexRoute) => ListTail;
}

export interface SettledList extends ListTail {
  isWalk: boolean;
}

//? SQLite has no histogram: it takes a quarter of the rows for any range, and an average for any value, so it walks the
//? whole table along the sort for a filter that matches nothing. Both ways are tried a little further each time until one
//? of them ends, so the price is within a few times that of the shorter one, whatever the rows are: an index entry costs
//? about a sixteenth of a row passed on the walk. Postgres knows how many rows match and not where they lie: it is sent
//? along the sort only where the page fills soon.
export class ListRace {
  static readonly #firstReach = 64;
  static readonly #stride = 4;
  //? Measured on SQLite: a row found through an index and sorted costs two passed on the walk, and four in a list read
  //? whole, whose sort holds every one of them.
  static readonly #passedPerFound = 2;
  static readonly #listedPerFound = 4;
  static readonly #passedOnce = 1024;
  readonly #options: ListRaceOptions;
  readonly #from: string;

  constructor(options: ListRaceOptions) {
    this.#options = options;
    this.#from = `FROM ${quoteIdent(options.table)}`;
  }

  /** The statement to read the list with, or null where no index answers how many rows it would find. */
  async settle(referee: ListReferee): Promise<SettledList | null> {
    const { routes, rows, isPlannerTrusted } = this.#options;
    if (isPlannerTrusted) {
      let passed = ListRace.#passedOnce;
      while (passed < rows * ListRace.#passedPerFound) passed *= 2;
      return (await this.#isFilledWithin(referee, passed)) ? this.#walk() : this.#through(routes.narrow[0]);
    }
    const narrow: IndexRoute[] = [];
    for (const route of routes.narrow) if (await referee.narrows(this.#beyond(route))) narrow.push(route);
    if (!narrow.length) return null;
    for (let reach = ListRace.#firstReach; ; reach *= ListRace.#stride) {
      for (const route of narrow) {
        if (await this.#goesBeyond(referee, route, reach)) continue;
        const isWhole = !rows && reach > ListRace.#firstReach;
        return isWhole && (await this.#isWalkShorter(referee, route)) ? this.#walk() : this.#through(route);
      }
      if (!rows || reach < rows) continue;
      const passed = reach * ListRace.#passedPerFound;
      if (await this.#isFilledWithin(referee, passed)) return this.#walk();
      if (!(await this.#goesBeyond(referee, routes.walk, passed))) return this.#walk();
    }
  }

  #walk(): SettledList {
    return { ...this.#options.walk(), isWalk: true };
  }

  #through(route: IndexRoute): SettledList {
    return { ...this.#options.through(route), isWalk: false };
  }

  #beyond({ held }: IndexRoute) {
    return `SELECT 1 ${this.#from} WHERE ${held.sql} LIMIT 1 OFFSET ?`;
  }

  async #goesBeyond(referee: ListReferee, route: IndexRoute, reach: number) {
    return !!(await referee.first(this.#beyond(route), [...route.held.params, reach]));
  }

  async #isFilledWithin(referee: ListReferee, passed: number) {
    const { routes, filter, order, rows } = this.#options;
    const { held } = routes.walk;
    const walked = `SELECT * ${this.#from} WHERE ${held.sql} ORDER BY ${order} LIMIT ${passed}`;
    return !!(await referee.first(`SELECT 1 FROM (${walked}) AS "walk" WHERE ${filter.sql} LIMIT 1 OFFSET ?`, [
      ...held.params,
      ...filter.params,
      rows - 1,
    ]));
  }

  async #isWalkShorter(referee: ListReferee, { held }: IndexRoute) {
    const counted = await referee.first<{ found: number }>(
      `SELECT count(*) AS "found" ${this.#from} WHERE ${held.sql}`,
      held.params,
    );
    const found = Number(counted?.found ?? 0);
    return !(await this.#goesBeyond(referee, this.#options.routes.walk, found * ListRace.#listedPerFound));
  }
}
