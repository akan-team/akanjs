import { existsSync } from "node:fs";
import { open, readFile, rename, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { SqliteSnapshot } from "../ops/sqliteSnapshot";

interface CopyRecord {
  /** The run of the app whose server took the copy. */
  session: string;
  database: string;
  copy: string;
  /** Every migration that run had left was applied. */
  finished?: boolean;
}

/**
 * The database as it was before a desktop app's server migrated it. The app's shell reads the record, and puts the copy
 * back when it takes the release back (@akanjs/native desktop/src/serverData.ts).
 */
export class DatabaseCopy {
  static readonly recordName = "migration.json";
  readonly #database: string;
  readonly #record: string;
  readonly #session: string;

  constructor(database: string, dir: string, session: string) {
    this.#database = path.resolve(database);
    this.#record = path.join(path.resolve(dir), DatabaseCopy.recordName);
    this.#session = session;
  }

  get path() {
    return `${this.#database}.pre-migration`;
  }

  /** The copy from before a run that failed halfway. No shell puts it back: rows may have been written since. */
  get beforeFailure() {
    return `${this.#database}.pre-failed-migration`;
  }

  /** A copy being made: what one cut short left behind is as large as the database. */
  get #staged() {
    return `${this.path}.tmp`;
  }

  /** Keeps the copy this run of the app took already: a server its shell restarted may have migrated a part since. */
  async take() {
    const recorded = await this.#recorded();
    if (recorded?.session === this.#session) return;
    if (recorded && !recorded.finished) await this.#setAside();
    else {
      //? An outdated copy goes before the new one is made: the disk has room for the database twice, not three times.
      await rm(this.path, { force: true });
      if (recorded) await rm(this.beforeFailure, { force: true });
    }
    //? Only now: a start cut off before this reads it again, and keeps the copy from before a failure.
    await rm(this.#record, { force: true });
    await rm(this.#staged, { force: true });
    SqliteSnapshot.vacuumInto(this.#database, this.#staged);
    await DatabaseCopy.#place(this.#staged, this.path);
    await this.#write({ session: this.#session, database: this.#database, copy: this.path });
  }

  async finish() {
    const recorded = await this.#recorded();
    if (recorded?.session === this.#session) await this.#write({ ...recorded, finished: true });
  }

  /** Nothing is left to migrate: this run's copy is finished, and a later run's start says the release was kept. */
  async drop() {
    await rm(this.#staged, { force: true });
    const recorded = await this.#recorded();
    //? A copy without a record is one whose run was cut off before it migrated anything.
    if (!recorded) return await rm(this.path, { force: true });
    if (recorded.session === this.#session) return await this.finish();
    //? An older release put back by hand after a failure has nothing to migrate either: only this copy mends its rows.
    if (!recorded.finished) return;
    for (const file of [this.path, this.beforeFailure, `${this.#database}.pre-rollback`, this.#record])
      await rm(file, { force: true });
  }

  //? The first one stays: each later start copies a database that is migrated in part already.
  async #setAside() {
    if (!existsSync(this.path)) return;
    if (existsSync(this.beforeFailure)) await rm(this.path);
    else await rename(this.path, this.beforeFailure);
  }

  async #write(record: CopyRecord) {
    await writeFile(`${this.#record}.tmp`, JSON.stringify(record));
    await DatabaseCopy.#place(`${this.#record}.tmp`, this.#record);
  }

  async #recorded(): Promise<CopyRecord | null> {
    try {
      return JSON.parse(await readFile(this.#record, "utf8")) as CopyRecord;
    } catch {
      return null;
    }
  }

  //? VACUUM INTO leaves the file to the system's cache: on disk before a migration writes, or a power cut takes both.
  static async #place(staged: string, target: string) {
    await DatabaseCopy.#sync(staged, "r+");
    await rename(staged, target);
    if (process.platform !== "win32") await DatabaseCopy.#sync(path.dirname(target), "r");
  }

  static async #sync(file: string, flags: string) {
    const handle = await open(file, flags);
    try {
      await handle.sync();
    } finally {
      await handle.close();
    }
  }
}
