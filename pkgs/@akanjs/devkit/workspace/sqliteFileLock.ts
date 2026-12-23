import { Database, SQLiteError } from "bun:sqlite";

/**
 * A lock across processes: an empty SQLite file, for its lock alone, which the system drops with the process that holds
 * it. A file naming its holder outlives a killed one, and of two waiters removing it the second removed the lock the
 * first had just taken.
 */
export class SqliteFileLock {
  static tryTake(lockPath: string): Database | SQLiteError {
    let database: Database | undefined;
    try {
      database = new Database(lockPath);
      database.run("BEGIN EXCLUSIVE");
      return database;
    } catch (error) {
      database?.close();
      if (error instanceof SQLiteError) return error;
      throw error;
    }
  }
  static isHeldElsewhere(taken: Database | SQLiteError) {
    return taken instanceof SQLiteError && taken.code === "SQLITE_BUSY";
  }
}
