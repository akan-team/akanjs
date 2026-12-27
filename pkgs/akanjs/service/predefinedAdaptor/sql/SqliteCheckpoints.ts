import type { Database } from "bun:sqlite";
import { statSync } from "node:fs";
import { type Logger, toError } from "akanjs/common";
import { type CheckpointTask, checkpointThreadCode } from "./checkpointThreadCode";
import { isWal, mainFileOf } from "./sqliteMain";

/**
 * Copies the log of a SQLite file into it on a thread of its own. SQLite has the commit that fills the log do so, which
 * writes 4 MB and waits for the disk twice while every request of the process waits for it.
 */
export class SqliteCheckpoints {
  static readonly #pages = 1000;
  //? Past it a commit does the copying again: the thread does not keep up, or a single transaction was this long.
  static readonly #mostPages = 32_000;
  static readonly #lookEvery = 16;
  static readonly #closeWaitMs = 2000;
  readonly #db: Database;
  readonly #file: string;
  readonly #logger: Pick<Logger, "warn">;
  readonly #flags = new Int32Array(new SharedArrayBuffer(2 * Int32Array.BYTES_PER_ELEMENT));
  readonly #over = Promise.withResolvers<void>();
  #thread: Worker | null = null;
  #writes = 0;
  #isClosed = false;

  private constructor(db: Database, file: string, logger: Pick<Logger, "warn">) {
    this.#db = db;
    this.#file = file;
    this.#logger = logger;
  }

  static of(db: Database, logger: Pick<Logger, "warn">) {
    const file = mainFileOf(db);
    return file && isWal(db) ? new SqliteCheckpoints(db, file, logger) : null;
  }

  /** Called after each commit. The thread is started once the log was half full for the first time. */
  wrote() {
    if (this.#thread) {
      Atomics.add(this.#flags, 0, 1);
      Atomics.notify(this.#flags, 0);
    } else if (!this.#isClosed && ++this.#writes % SqliteCheckpoints.#lookEvery === 0) {
      try {
        if (this.#isHalfFull()) this.#start();
      } catch (error) {
        this.#giveUp(toError(error).message);
      }
    }
  }

  async close() {
    this.#isClosed = true;
    if (!this.#thread) return;
    Atomics.store(this.#flags, 1, 1);
    Atomics.notify(this.#flags, 1);
    this.wrote();
    let timer: Timer | undefined;
    const late = new Promise<void>((resolve) => {
      timer = setTimeout(resolve, SqliteCheckpoints.#closeWaitMs);
    });
    await Promise.race([this.#over.promise, late]);
    clearTimeout(timer);
    this.#end();
  }

  #numberOf(pragma: string) {
    return Number(this.#db.query(`PRAGMA ${pragma}`).values()[0]?.[0]);
  }

  //? The SQLite of macOS cuts the file back when the log starts over, so the whole length is seldom seen.
  #isHalfFull() {
    const size = statSync(`${this.#file}-wal`, { throwIfNoEntry: false })?.size ?? 0;
    return size >= (SqliteCheckpoints.#pages / 2) * this.#numberOf("page_size");
  }

  #start() {
    const url = URL.createObjectURL(new Blob([checkpointThreadCode]));
    const thread = new Worker(url, { name: "sqlite-checkpoint", ref: false, smol: true, env: {} });
    this.#thread = thread;
    thread.onmessage = ({ data }: MessageEvent<"ready" | "over">) => {
      URL.revokeObjectURL(url);
      if (data === "over") this.#over.resolve();
      else if (!this.#isClosed) this.#db.run(`PRAGMA wal_autocheckpoint = ${SqliteCheckpoints.#mostPages}`);
    };
    thread.onerror = ({ message }) => {
      this.#over.resolve();
      if (!this.#isClosed) this.#giveUp(message);
    };
    const synchronous = String(this.#numberOf("synchronous"));
    thread.postMessage({
      file: this.#file,
      flags: this.#flags,
      synchronous,
      pages: SqliteCheckpoints.#pages,
    } satisfies CheckpointTask);
  }

  #giveUp(reason: string) {
    this.#isClosed = true;
    this.#end();
    this.#db.run(`PRAGMA wal_autocheckpoint = ${SqliteCheckpoints.#pages}`);
    this.#logger.warn(
      `The writes that fill the log of ${this.#file} copy it themselves, as its thread ended: ${reason}`,
    );
  }

  #end() {
    this.#thread?.terminate();
    this.#thread = null;
  }
}
