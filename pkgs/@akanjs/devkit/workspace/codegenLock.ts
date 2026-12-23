import { Database, SQLiteError } from "bun:sqlite";
import { mkdir } from "node:fs/promises";
import path from "node:path";
import { Logger } from "akanjs/common";

// Two dev servers sharing a lib both regenerate its barrels, and a mid-scan watcher reads a half-written one as a user
// edit. An expired wait proceeds unlocked: stalling the watcher is worse than the torn read `writeTextAtomic` prevents.
export class CodegenLock {
  //? An empty SQLite file, for its lock alone: the system drops it with the process that holds it. A file naming its
  //? holder outlives a killed one, and of two waiters removing it the second removed the lock the first had just taken.
  static readonly fileName = "codegen.lock.sqlite";
  static readonly waitTimeoutMs = 10_000;
  static readonly #pollMs = 25;
  static readonly #logger = new Logger("CodegenLock");
  /** Serializes callers inside this process, in the order they came. */
  static #queue: Promise<void> = Promise.resolve();

  static pathIn(workspaceRoot: string) {
    return path.join(workspaceRoot, "local", ".akan", CodegenLock.fileName);
  }

  static async run<T>(workspaceRoot: string, label: string, fn: () => Promise<T>): Promise<T> {
    const ahead = CodegenLock.#queue;
    let done!: () => void;
    CodegenLock.#queue = new Promise<void>((resolve) => {
      done = resolve;
    });
    try {
      await CodegenLock.#waitForQueue(ahead, label);
      return await CodegenLock.#withFileLock(workspaceRoot, label, fn);
    } finally {
      done();
    }
  }

  static async #waitForQueue(ahead: Promise<void>, label: string) {
    let timer: ReturnType<typeof setTimeout> | null = null;
    const expired = new Promise<"expired">((resolve) => {
      timer = setTimeout(() => resolve("expired"), CodegenLock.waitTimeoutMs);
    });
    try {
      if ((await Promise.race([ahead.then(() => "done" as const), expired])) === "expired")
        CodegenLock.#logger.warn(
          `codegen lock queued past ${CodegenLock.waitTimeoutMs}ms in this process; continuing without waiting (${label})`,
        );
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  static async #withFileLock<T>(workspaceRoot: string, label: string, fn: () => Promise<T>): Promise<T> {
    const lock = await CodegenLock.#acquire(CodegenLock.pathIn(workspaceRoot), label);
    try {
      return await fn();
    } finally {
      lock?.close();
    }
  }

  static async #acquire(lockPath: string, label: string): Promise<Database | null> {
    const deadline = Date.now() + CodegenLock.waitTimeoutMs;
    await mkdir(path.dirname(lockPath), { recursive: true }).catch(() => undefined);
    for (;;) {
      const taken = CodegenLock.#tryLock(lockPath);
      if (taken instanceof Database) return taken;
      if (taken.code !== "SQLITE_BUSY") {
        CodegenLock.#logger.warn(
          `codegen lock at ${lockPath} cannot be taken (${taken.message}); continuing without it`,
        );
        return null;
      }
      if (Date.now() >= deadline) {
        CodegenLock.#logger.warn(
          `codegen lock at ${lockPath} held past ${CodegenLock.waitTimeoutMs}ms; continuing without it (${label})`,
        );
        return null;
      }
      await Bun.sleep(CodegenLock.#pollMs);
    }
  }

  static #tryLock(lockPath: string): Database | SQLiteError {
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
}
