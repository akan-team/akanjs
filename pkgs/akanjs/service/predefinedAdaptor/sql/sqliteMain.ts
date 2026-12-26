import type { Database } from "bun:sqlite";
import type { Logger } from "akanjs/common";

//? SQLite answers an empty string for a database in memory.
export const mainFileOf = (db: Database) =>
  db.query<{ file: string }, []>(`SELECT "file" FROM pragma_database_list WHERE "name" = 'main'`).get()?.file;

export const isWal = (db: Database) => db.query("PRAGMA journal_mode").values().at(0)?.at(0) === "wal";

/** Writes what the log holds into the file and closes it, with the log left beside it where the disk refuses that. */
export const closeFile = (db: Database, logger: Pick<Logger, "warn">) => {
  try {
    db.run("PRAGMA wal_checkpoint(TRUNCATE)");
  } catch (error) {
    logger.warn(
      `The last writes stay in ${db.filename}-wal, which the next start reads: ${error instanceof Error ? error.message : error}`,
    );
  } finally {
    db.close();
  }
};
