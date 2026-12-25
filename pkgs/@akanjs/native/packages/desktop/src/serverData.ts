// The carried server's database while a release that migrated it may still be taken back (akanjs
// `native.desktop.server.migrate`). Before it migrates, the server copies the database and writes
// <server data>/migration.json: the copy, the database and the run of the app that made it (akanjs
// server/migration/databaseCopy.ts). The updates plugin asks for the copy back when it rolls that run back, before it
// moves the older app into place, so the older server never opens rows a newer one wrote.

import { Database } from "bun:sqlite";
import { copyFileSync, existsSync, linkSync, readFileSync, renameSync, rmSync } from "node:fs";
import { join } from "node:path";

interface MigrationRecord {
  session: string;
  database: string;
  copy: string;
}

/** The server's env key that has it migrate at its start (devkit DesktopServerStage). */
export const MIGRATE_ENV_KEY = "AKAN_MIGRATE_AT_START";

/** For a server the last run of the app left behind: past REAP_GRACE, which ends it, and within a plugin's setup time. */
export const RELEASE_TIMEOUT = 2500;

const LOGS = ["-wal", "-journal", "-shm"];

const recordFile = (dataDir: string) => join(dataDir, "migration.json");

function readRecord(dataDir: string): MigrationRecord | null {
  try {
    return JSON.parse(readFileSync(recordFile(dataDir), "utf8")) as MigrationRecord;
  } catch {
    return null;
  }
}

//? Leaving WAL needs the only connection there is, and takes the log into the file: a server still at work would
//? remove the log by its name as it ends, which by then is the log of the database put back.
async function closeDatabase(database: string, timeout: number): Promise<void> {
  for (const started = performance.now(); ;) {
    try {
      const db = new Database(database, { readwrite: true });
      try {
        db.run("PRAGMA journal_mode = DELETE");
        return;
      } finally {
        db.close();
      }
    } catch (error) {
      const code = String((error as { code?: unknown }).code);
      //? A database too damaged to open is put aside as it is, with its log.
      if (!code.startsWith("SQLITE_BUSY") && !code.startsWith("SQLITE_LOCKED")) return;
      if (performance.now() - started > timeout)
        throw new Error(`${database} is still open in another process`, { cause: error });
      await Bun.sleep(100);
    }
  }
}

//? A volume without hard links (exFAT, some network shares) gets a copy.
function keepAs(database: string, kept: string): void {
  try {
    linkSync(database, kept);
  } catch {
    copyFileSync(database, kept);
  }
}

/**
 * Puts back the database as it was before run `session` of the app migrated it, and keeps the newer one beside it as
 * `<database>.pre-rollback`. False when that run migrated nothing. A call cut short is finished by the next one. The
 * server must have ended.
 */
export async function takeBackDatabase(
  dataDir: string,
  session: string | undefined,
  timeout = RELEASE_TIMEOUT,
): Promise<boolean> {
  const record = readRecord(dataDir);
  if (!session || record?.session !== session) return false;
  const { database, copy } = record;
  //? Without a copy the last call got as far as its rename: the database is the older one already.
  if (existsSync(copy)) {
    const kept = `${database}.pre-rollback`;
    for (const suffix of ["", ...LOGS]) rmSync(`${kept}${suffix}`, { force: true });
    if (existsSync(database)) {
      await closeDatabase(database, timeout);
      keepAs(database, kept);
    }
    for (const suffix of LOGS)
      if (existsSync(`${database}${suffix}`)) renameSync(`${database}${suffix}`, `${kept}${suffix}`);
    renameSync(copy, database);
  }
  rmSync(recordFile(dataDir), { force: true });
  return true;
}
