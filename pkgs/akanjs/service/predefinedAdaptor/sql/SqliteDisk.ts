import type { Database } from "bun:sqlite";
import type { StatsFs } from "node:fs";
import { statfs } from "node:fs/promises";
import { mainFileOf } from "./sqliteMain";

/** The file system that holds a SQLite file, and the `-wal` beside it. */
export class SqliteDisk {
  /** What it has free, what the file takes of it and what of that holds nothing, in bytes; null where it does not tell. */
  static async of(db: Database) {
    const file = mainFileOf(db);
    if (!file) return null;
    const { held, spare } = db
      .query(
        `SELECT "page_count" * "page_size" AS "held", "freelist_count" * "page_size" AS "spare"
         FROM pragma_page_count, pragma_page_size, pragma_freelist_count`,
      )
      .get() as { held: number; spare: number };
    const answer = await statfs(file).catch(() => null);
    return answer && SqliteDisk.isSound(answer, held) ? { free: answer.bavail * answer.bsize, held, spare } : null;
  }

  //? Some network volumes answer with zeros, or with a size that the very file on them would not fit in.
  static isSound({ blocks, bavail, bsize }: Pick<StatsFs, "blocks" | "bavail" | "bsize">, held: number) {
    return blocks > 0 && blocks * bsize >= held && bavail <= blocks;
  }
}
