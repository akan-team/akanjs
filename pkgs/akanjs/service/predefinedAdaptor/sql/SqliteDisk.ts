import type { Database } from "bun:sqlite";
import { statfsSync, type StatsFs } from "node:fs";
import { mainFileOf } from "./sqliteMain";

/** The file system that holds a SQLite file, and the `-wal` beside it. */
export class SqliteDisk {
  /** What it has free, what the file takes of it and what of that holds nothing, in bytes; null where it does not tell. */
  static of(db: Database) {
    const file = mainFileOf(db);
    if (!file) return null;
    const { held, spare } = db
      .query(
        `SELECT "page_count" * "page_size" AS "held", "freelist_count" * "page_size" AS "spare"
         FROM pragma_page_count, pragma_page_size, pragma_freelist_count`,
      )
      .get() as { held: number; spare: number };
    const answer = SqliteDisk.#ask(file);
    return answer && SqliteDisk.isSound(answer, held) ? { free: answer.bavail * answer.bsize, held, spare } : null;
  }

  //? On this thread, as SQLite reads the file: an answer that comes back over the event loop takes 50 ms where that is busy.
  static #ask(file: string) {
    try {
      return statfsSync(file);
    } catch {
      return null;
    }
  }

  //? Some network volumes answer with zeros, or with a size that the very file on them would not fit in.
  static isSound({ blocks, bavail, bsize }: Pick<StatsFs, "blocks" | "bavail" | "bsize">, held: number) {
    return blocks > 0 && blocks * bsize >= held && bavail <= blocks;
  }
}
