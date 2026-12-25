import { existsSync } from "node:fs";
import { open, readdir, readFile, rename, rm, writeFile } from "node:fs/promises";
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
    return `${this.#database}.before-migration`;
  }

  /** The copy from before a run that failed halfway. No shell puts it back: rows may have been written since. */
  get beforeFailure() {
    return `${this.#database}.before-failed-migration`;
  }

  /** Keeps the copy this run of the app took already: a server its shell restarted may have migrated a part since. */
  async take() {
    const recorded = await this.#recorded();
    if (recorded?.session === this.#session) return;
    //? First, so that no record ever names a copy another run took.
    await rm(this.#record, { force: true });
    await this.#removeStaged();
    if (recorded?.finished) await rm(this.beforeFailure, { force: true });
    else if (recorded) await this.#setAside();
    //? Named after this run: a server the last one left behind may still be at its own.
    const staged = `${this.path}.${this.#session}.tmp`;
    SqliteSnapshot.vacuumInto(this.#database, staged);
    await DatabaseCopy.#place(staged, this.path);
    await this.#write({ session: this.#session, database: this.#database, copy: this.path });
  }

  async finish() {
    const recorded = await this.#recorded();
    if (recorded?.session === this.#session) await this.#write({ ...recorded, finished: true });
  }

  /** Once a later run of the app has nothing left to migrate, the release that migrated was kept. */
  async drop() {
    await this.#removeStaged();
    const recorded = await this.#recorded();
    if (!recorded || recorded.session === this.#session) return;
    for (const file of [this.path, this.beforeFailure, `${this.#database}.rolled-back`, this.#record])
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

  /** What a copy cut short left behind, as large as the database. */
  async #removeStaged() {
    const dir = path.dirname(this.path);
    const staged = `${path.basename(this.path)}.`;
    for (const file of await readdir(dir))
      if (file.startsWith(staged) && file.endsWith(".tmp")) await rm(path.join(dir, file), { force: true });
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
