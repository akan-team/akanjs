export interface WatchedDatabase {
  /** Known to be away, or not known to be there: a connection to it ended since it last answered. */
  readonly isDoubted: boolean;
  answers: () => Promise<boolean>;
}

/** Has work nobody waits for, such as a job, begin once the database is there: begun before, it would only fail. */
export class DatabaseAway {
  static askEveryMs = 500;
  static readonly #watched = new Set<WatchedDatabase>();

  static watch(database: WatchedDatabase): () => void {
    DatabaseAway.#watched.add(database);
    return () => {
      DatabaseAway.#watched.delete(database);
    };
  }

  static over(signal: AbortSignal): Promise<boolean> | null {
    const doubted = [...DatabaseAway.#watched].filter(({ isDoubted }) => isDoubted);
    return doubted.length ? DatabaseAway.#wait(doubted, signal) : null;
  }

  static async #wait(databases: WatchedDatabase[], signal: AbortSignal) {
    const { promise: ended, resolve } = Promise.withResolvers<false>();
    const end = () => resolve(false);
    signal.addEventListener("abort", end, { once: true });
    try {
      for (const database of databases)
        while (!signal.aborted && !(await Promise.race([database.answers(), ended])))
          await Promise.race([Bun.sleep(DatabaseAway.askEveryMs), ended]);
      return !signal.aborted;
    } finally {
      signal.removeEventListener("abort", end);
    }
  }
}
