import type { ListReferee, ListTail, SettledList } from "./ListRace";
import type { SqlFrag } from "./types";

/** A page by relevance that scores the newest matches alone, for a search with more of them than it is worth scoring. */
export class NewestMatches {
  readonly #beyond: SqlFrag;
  readonly #read: () => ListTail;

  constructor(beyond: SqlFrag, read: () => ListTail) {
    this.#beyond = beyond;
    this.#read = read;
  }

  /** The statement to read the page with, or null where every match is scored. */
  async settle(referee: ListReferee): Promise<SettledList | null> {
    const isBeyond = await referee.first(this.#beyond.sql, this.#beyond.params);
    return isBeyond ? { ...this.#read(), isWalk: false } : null;
  }
}
