import { Database } from "bun:sqlite";
import { AsyncLocalStorage } from "node:async_hooks";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import type { App } from "../command";
import { SqliteFileLock } from "./sqliteFileLock";

/** One build at a time of an app into one output folder: each empties the folder first and reads it back to the end. */
export class BuildLock {
  static readonly #pollMs = 200;
  static readonly #held = new AsyncLocalStorage<ReadonlySet<string>>();

  static pathOf(app: App) {
    const { workspaceRoot } = app.workspace;
    const output = path.relative(path.join(workspaceRoot, "dist"), app.dist.cwdPath).split(path.sep).join("-");
    return path.join(workspaceRoot, "local", ".akan", `build-${output}.lock.sqlite`);
  }

  /** Runs `fn` with the lock, after any other build is done; inside a run that has it already, at once. */
  static async run<T>(app: App, fn: () => Promise<T>): Promise<T> {
    const lockPath = BuildLock.pathOf(app);
    if (BuildLock.#held.getStore()?.has(lockPath)) return await fn();
    let isWaiting = false;
    for (;;) {
      const taken = await BuildLock.#take(app, lockPath);
      if (taken !== "held") return await BuildLock.#runWith(lockPath, taken, fn);
      if (!isWaiting) {
        isWaiting = true;
        app.logger.info(
          `Another build of ${app.name}${await BuildLock.#holderOf(lockPath)} is running; waiting for it`,
        );
      }
      await Bun.sleep(BuildLock.#pollMs);
    }
  }

  /** Runs `fn` with the lock, or not at all while a build has it. */
  static async runIfFree(app: App, fn: () => Promise<void>): Promise<boolean> {
    const lockPath = BuildLock.pathOf(app);
    const taken = await BuildLock.#take(app, lockPath);
    if (taken === "held") return false;
    await BuildLock.#runWith(lockPath, taken, fn);
    return true;
  }

  static async #take(app: App, lockPath: string): Promise<Database | "held" | null> {
    await mkdir(path.dirname(lockPath), { recursive: true }).catch(() => undefined);
    const taken = SqliteFileLock.tryTake(lockPath);
    if (taken instanceof Database) return taken;
    if (SqliteFileLock.isHeldElsewhere(taken)) return "held";
    app.logger.warn(`build lock at ${lockPath} cannot be taken (${taken.message}); continuing without it`);
    return null;
  }

  static async #runWith<T>(lockPath: string, lock: Database | null, fn: () => Promise<T>): Promise<T> {
    const holderPath = `${lockPath}.holder`;
    try {
      if (lock) await writeFile(holderPath, String(process.pid)).catch(() => undefined);
      return await BuildLock.#held.run(new Set([...(BuildLock.#held.getStore() ?? []), lockPath]), fn);
    } finally {
      if (lock) await rm(holderPath, { force: true }).catch(() => undefined);
      lock?.close();
    }
  }

  static async #holderOf(lockPath: string) {
    const pid = await readFile(`${lockPath}.holder`, "utf8").catch(() => "");
    return pid ? ` (process ${pid})` : "";
  }
}
