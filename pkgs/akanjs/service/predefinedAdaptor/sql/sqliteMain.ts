import type { Database } from "bun:sqlite";

//? SQLite answers an empty string for a database in memory.
export const mainFileOf = (db: Database) =>
  db.query<{ file: string }, []>(`SELECT "file" FROM pragma_database_list WHERE "name" = 'main'`).get()?.file;

export const isWal = (db: Database) => db.query("PRAGMA journal_mode").values().at(0)?.at(0) === "wal";
