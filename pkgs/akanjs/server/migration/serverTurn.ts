import { Database } from "bun:sqlite";
import path from "node:path";
import { MigrationError } from "./migrationError";
import { MigrationLock } from "./migrationLock";

/**
 * One desktop server at a time copies and migrates the database: one the last run of the app left behind may still be
 * at it, and a copy taken meanwhile holds half a migration. The lease of a run cannot keep them apart, as the copy
 * would hold it too; this lock is the system's, and ends with the process.
 */
export class ServerTurn {
  static readonly fileName = "migration.lock";

  /** Waits for its turn in `dir`, and returns what ends it. */
  static async take(dir: string, waitMs = 2 * MigrationLock.ttlMs) {
    const lock = new Database(path.join(dir, ServerTurn.fileName));
    const startedAt = performance.now();
    for (;;) {
      try {
        lock.run("BEGIN EXCLUSIVE");
        return () => lock.close();
      } catch (error) {
        const isHeld = String((error as { code?: unknown }).code).startsWith("SQLITE_BUSY");
        if (isHeld && performance.now() - startedAt < waitMs) {
          await Bun.sleep(100);
          continue;
        }
        lock.close();
        if (!isHeld) throw error;
        throw new MigrationError("locked", "Another server of this app is still migrating the database");
      }
    }
  }
}
