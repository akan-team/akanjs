import type { Database } from "bun:sqlite";
import type { Logger } from "akanjs/common";
import { quoteIdent } from "./values";

//? SQLite answers an empty string for a database in memory.
export const mainFileOf = (db: Database) =>
  db.query<{ file: string }, []>(`SELECT "file" FROM pragma_database_list WHERE "name" = 'main'`).get()?.file;

export const isWal = (db: Database) => db.query("PRAGMA journal_mode").values().at(0)?.at(0) === "wal";

/** Renames a table whatever else the file holds. */
export const renameTable = (db: Database, from: string, to: string) => {
  //? Off, SQLite refuses any rename while a view or a trigger of the app's own names what is gone; macOS has it on.
  const isOn = db.query("PRAGMA legacy_alter_table").values().at(0)?.at(0) === 1;
  if (!isOn) db.run("PRAGMA legacy_alter_table = ON");
  try {
    db.run(`ALTER TABLE ${quoteIdent(from)} RENAME TO ${quoteIdent(to)}`);
  } finally {
    if (!isOn) db.run("PRAGMA legacy_alter_table = OFF");
  }
};

//? `TRUNCATE` keeps every other server from writing until the disk has all of it, seconds on a busy one; `PASSIVE` keeps
//? nobody, and leaves `TRUNCATE` nothing to write. Where another server wrote meanwhile the log is that one's to empty.
const emptyLog = (db: Database) => {
  const seen = () => db.query("PRAGMA data_version").values().at(0)?.at(0);
  const before = seen();
  const [, held, moved] = db.query("PRAGMA wal_checkpoint(PASSIVE)").values().at(0) ?? [];
  if (held === moved && seen() === before) db.run("PRAGMA wal_checkpoint(TRUNCATE)");
};

/** Writes what the log holds into the file and closes it, with the log left beside it where the disk refuses that. */
export const closeFile = (db: Database, logger: Pick<Logger, "warn">) => {
  try {
    emptyLog(db);
  } catch (error) {
    logger.warn(
      `The last writes stay in ${db.filename}-wal, which the next start reads: ${error instanceof Error ? error.message : error}`,
    );
  } finally {
    db.close();
  }
};
