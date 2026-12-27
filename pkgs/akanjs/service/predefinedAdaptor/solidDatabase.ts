import { Database } from "bun:sqlite";
import { mkdir } from "node:fs/promises";
import path from "node:path";
import { Logger } from "akanjs/common";
import { LoopTurn } from "../loopTurn";
import { DirectoryNotWritableError } from "./directoryNotWritableError";
import type { SolidConfig } from "./solidSqlite";
import { SqliteFailure } from "./sql/driver/sqliteFailure";
import { SqliteWriteLine } from "./sql/driver/sqliteWriteLine";
import { SqliteCheckpoints } from "./sql/SqliteCheckpoints";
import { closeFile } from "./sql/sqliteMain";

/** Runs on the file's connection; `now` is when this try of it began. */
export type SolidAttempt<T> = (db: Database, now: number) => T;

/** The SQLite file a single app's cache and queue share with its other processes, on a connection of their own. */
export class SolidDatabase {
  //? In `busyTimeoutMs`: replicas that start together prepare the file one after another.
  static readonly #openPatience = 8;
  static readonly #closeWaitMs = 1000;
  static readonly #logger = new Logger("SolidDatabase");
  readonly #db: Database;
  readonly #line: SqliteWriteLine;
  readonly #checkpoints: SqliteCheckpoints | null;

  private constructor(db: Database, line: SqliteWriteLine) {
    this.#db = db;
    this.#line = line;
    this.#checkpoints = SqliteCheckpoints.of(db, SolidDatabase.#logger);
  }

  static async open(config: Required<SolidConfig>, schema: readonly string[] = []) {
    // Resolved first: Bun on Windows fails a recursive mkdir of "." (":memory:", a bare file name) with EEXIST.
    await mkdir(path.dirname(path.resolve(config.filePath)), { recursive: true });
    DirectoryNotWritableError.assertFileDir(config.filePath);
    const db = new Database(config.filePath, { strict: true, create: true });
    const line = new SqliteWriteLine({ patienceMs: config.busyTimeoutMs });
    const patienceMs = config.busyTimeoutMs * SolidDatabase.#openPatience;
    try {
      for (const statement of [
        `PRAGMA journal_mode = ${config.journalMode}`,
        `PRAGMA synchronous = ${config.synchronous}`,
        ...schema,
      ])
        await line.outwait(() => db.run(statement), { askedAt: performance.now(), patienceMs });
    } catch (error) {
      db.close();
      throw error;
    }
    return new SolidDatabase(db, line);
  }

  /** Runs `attempt` now, or again once another process's lock is free: SQLite refused it whole until then. */
  async write<T>(attempt: SolidAttempt<T>, patienceMs?: number): Promise<T> {
    const write = () => {
      const written = attempt(this.#db, Date.now());
      this.#checkpoints?.wrote();
      return written;
    };
    const loopTurn = LoopTurn.before("write");
    if (loopTurn) await loopTurn;
    const askedAt = performance.now();
    for (let turn = this.#line.turn(); turn; turn = this.#line.turn()) await turn;
    try {
      return write();
    } catch (error) {
      if (!SqliteWriteLine.isLocked(error)) throw SqliteFailure.of(error);
    }
    try {
      return await this.#line.outwait(write, { askedAt, patienceMs });
    } catch (error) {
      throw SqliteFailure.of(error);
    }
  }

  /** A read waits only under a rollback journal, while another process commits. */
  async read<T>(attempt: SolidAttempt<T>): Promise<T> {
    const read = () => attempt(this.#db, Date.now());
    const loopTurn = LoopTurn.before("read");
    if (loopTurn) await loopTurn;
    try {
      return read();
    } catch (error) {
      if (!SqliteWriteLine.isLocked(error)) throw error;
      return await this.#line.outwaitRead(read);
    }
  }

  /** Runs what only tidies up, which may be left for another time while another process writes. */
  tidy(attempt: SolidAttempt<unknown>) {
    if (this.#line.turn()) return;
    try {
      attempt(this.#db, Date.now());
    } catch (error) {
      if (!SqliteWriteLine.isLocked(error)) throw error;
    }
  }

  async close() {
    await LoopTurn.quiet(SolidDatabase.#closeWaitMs);
    await this.#checkpoints?.close();
    closeFile(this.#db, SolidDatabase.#logger);
  }
}
