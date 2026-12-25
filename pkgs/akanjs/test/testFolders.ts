import { afterAll } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

const signals = ["SIGTERM", "SIGINT", "SIGHUP", "SIGALRM"] as const;

//* Folders under the system's temp folder that go when their test file ends, or the process, however either does.
export class TestFolders {
  static readonly #left = new Set<string>();
  static readonly #ends = new Set<() => Promise<void>>();
  static #holds = 0;
  static #isFileOver = false;
  static #isWatching = false;

  static make(prefix: string) {
    const dir = mkdtempSync(path.join(tmpdir(), `${prefix}-`));
    TestFolders.#left.add(dir);
    TestFolders.#isFileOver = false;
    TestFolders.#watch();
    return { dir, remove: async () => await TestFolders.remove(dir), removeNow: () => TestFolders.#tryRemoveNow(dir) };
  }

  /** Has `end` run as the test file ends. The returned function takes that back, and says whether it was still to come. */
  static atFileEnd(end: () => Promise<void>) {
    TestFolders.#ends.add(end);
    return () => TestFolders.#ends.delete(end);
  }

  /** Keeps every folder until the returned function is called: the hook that stops a server runs after this one's. */
  static hold() {
    TestFolders.#holds += 1;
    TestFolders.#isFileOver = false;
    let isHeld = true;
    return async () => {
      if (!isHeld) return;
      isHeld = false;
      TestFolders.#holds -= 1;
      if (TestFolders.#isFileOver) await TestFolders.#removeUnheld();
    };
  }

  static async clear() {
    for (const end of [...TestFolders.#ends].reverse()) {
      TestFolders.#ends.delete(end);
      //? A backend that is gone may never answer, and a hook that waits for it fails a file whose tests passed.
      await Promise.race([end().catch(() => undefined), Bun.sleep(2_000)]);
    }
    TestFolders.#isFileOver = true;
    await TestFolders.#removeUnheld();
  }

  static async #removeUnheld() {
    if (TestFolders.#holds > 0) return;
    for (const dir of TestFolders.#left) await TestFolders.remove(dir).catch(() => undefined);
  }

  /** Removes a folder that a process, a server or a database of the test used, once they let go of it. */
  static async remove(dir: string) {
    for (let attempt = 1; ; attempt++) {
      try {
        await rm(dir, { recursive: true, force: true });
        TestFolders.#left.delete(dir);
        return;
      } catch (error) {
        if (!TestFolders.#isHeld(error, attempt)) throw error;
        await Bun.sleep(100);
      }
    }
  }

  /** The same for a hook that cannot wait. */
  static removeNow(dir: string) {
    for (let attempt = 1; ; attempt++) {
      try {
        rmSync(dir, { recursive: true, force: true });
        TestFolders.#left.delete(dir);
        return;
      } catch (error) {
        if (!TestFolders.#isHeld(error, attempt)) throw error;
        Bun.sleepSync(100);
      }
    }
  }

  static #tryRemoveNow(dir: string) {
    try {
      TestFolders.removeNow(dir);
    } catch {
      TestFolders.#left.delete(dir);
    }
  }

  //? Windows keeps what a stopped process had open, and the folder it ran in, for a moment after it exits, and answers
  //? any of the three meanwhile. Bun's `rm` ignores `maxRetries`.
  static #isHeld(error: unknown, attempt: number) {
    return attempt < 30 && ["EBUSY", "EPERM", "ENOTEMPTY"].includes((error as NodeJS.ErrnoException).code ?? "");
  }

  //? `bun test` runs no `exit` listener, so a file that ends clears its folders in a hook; a script has only `exit`.
  static #watch() {
    if (TestFolders.#isWatching) return;
    TestFolders.#isWatching = true;
    const removeAll = () => {
      for (const dir of TestFolders.#left) TestFolders.#tryRemoveNow(dir);
    };
    process.once("exit", removeAll);
    for (const signal of signals) {
      const stop = (_: string, code?: number) => {
        //? Only a signal the system sent brings its number: one a test emits stops nothing, and its folders stay in use.
        if (code === undefined) return;
        process.off(signal, stop);
        removeAll();
        if (process.listenerCount(signal) === 0) process.kill(process.pid, signal);
      };
      process.on(signal, stop);
    }
  }
}

//? Registered as the file loads: from inside a test or a hook, `afterAll` runs as soon as that one is over.
try {
  afterAll(async () => await TestFolders.clear());
} catch {
  // Outside `bun test` there is no hook to register.
}
