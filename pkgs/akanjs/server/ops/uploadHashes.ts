import { Database } from "bun:sqlite";
import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { rm } from "node:fs/promises";
import { errorCodeOf } from "../../common/errorCodeOf";

interface FileStats {
  size: number;
  mtimeMs: number;
  ctimeMs: number;
}

export interface HashedFile {
  size: number;
  /** `null` when there was no time left to read it. */
  sha256: string | null;
}

//* Beside the database, what each upload hashed to: a file that has not changed is not read again, and one there was
//* no time for is read by a later run. The names in it are hashes themselves. It saves reading and nothing else, so a
//* disk too full for it, or another process that holds it, costs the list no upload.
export class UploadHashes {
  static readonly suffix = ".upload-hashes";
  static readonly #flushEvery = 500;
  static readonly #learnMs = 2_000;
  readonly #db: Database | null;
  readonly #until: number;
  readonly #run = Date.now();
  readonly #pending = new Map<string, string>();
  #isWritable = true;
  #readBytes = 0;
  #readMs = 0;

  private constructor(db: Database | null, until: number) {
    this.#db = db;
    this.#until = until;
  }

  static async open(main: string, until: number) {
    const file = `${main}${UploadHashes.suffix}`;
    try {
      return new UploadHashes(UploadHashes.#opened(file), until);
    } catch (error) {
      if (!/^SQLITE_(CORRUPT|NOTADB)/.test(errorCodeOf(error) ?? "")) return new UploadHashes(null, until);
    }
    try {
      await rm(file, { force: true });
      return new UploadHashes(UploadHashes.#opened(file), until);
    } catch {
      return new UploadHashes(null, until);
    }
  }

  static #opened(file: string) {
    const db = new Database(file, { create: true });
    try {
      db.run("PRAGMA busy_timeout = 5000");
      db.run(
        "CREATE TABLE IF NOT EXISTS upload (key TEXT PRIMARY KEY, sha256 TEXT NOT NULL, run INTEGER NOT NULL) WITHOUT ROWID",
      );
      return db;
    } catch (error) {
      db.close();
      throw error;
    }
  }

  async of(name: string, file: string, { size, mtimeMs, ctimeMs }: FileStats): Promise<HashedFile> {
    const key = createHash("sha256")
      .update(JSON.stringify([name, size, mtimeMs, ctimeMs]))
      .digest("base64url");
    const known = this.#known(key);
    const hashed = known ? { size, sha256: known.sha256 } : await this.#read(file, size);
    if (hashed.sha256 !== null && hashed.size === size) this.#pending.set(key, hashed.sha256);
    if (this.#pending.size >= UploadHashes.#flushEvery) this.#flush();
    return hashed;
  }

  /** After a walk to the end: what it did not come by is no upload any more. */
  finish() {
    this.#flush();
    this.#write((db) => db.run("DELETE FROM upload WHERE run < ?", [this.#run]));
  }

  [Symbol.dispose]() {
    this.#flush();
    this.#db?.close();
  }

  #known(key: string) {
    try {
      return this.#db?.query<{ sha256: string }, [string]>("SELECT sha256 FROM upload WHERE key = ?").get(key);
    } catch {
      return null;
    }
  }

  #write(act: (db: Database) => void) {
    if (!this.#db || !this.#isWritable) return;
    try {
      act(this.#db);
    } catch {
      this.#isWritable = false;
    }
  }

  #flush() {
    this.#write((db) => {
      const put = db.query("INSERT INTO upload VALUES (?, ?, ?) ON CONFLICT (key) DO UPDATE SET run = excluded.run");
      db.transaction(() => {
        for (const [key, sha256] of this.#pending) put.run(key, sha256, this.#run);
      })();
    });
    this.#pending.clear();
  }

  async #read(file: string, expected: number): Promise<HashedFile> {
    if (!this.#fits(expected)) return { size: expected, sha256: null };
    const hash = createHash("sha256");
    let size = 0;
    let since = performance.now();
    for await (const chunk of createReadStream(file, { highWaterMark: 1024 * 1024 })) {
      hash.update(chunk as Buffer);
      size += (chunk as Buffer).length;
      const now = performance.now();
      this.#readMs += now - since;
      this.#readBytes += (chunk as Buffer).length;
      since = now;
      if (!this.#fits(expected - size)) return { size: expected, sha256: null };
    }
    return { size, sha256: hash.digest("hex") };
  }

  //? By the speed of the reads so far: one file too large for the time that is left must not use it up at every run.
  #fits(bytes: number) {
    const left = this.#until - Date.now();
    if (left <= 0) return false;
    return this.#readMs < UploadHashes.#learnMs || (bytes * this.#readMs) / this.#readBytes <= left;
  }
}
