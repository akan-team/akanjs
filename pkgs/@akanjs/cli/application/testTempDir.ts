import { mkdtemp, readdir, rm, stat } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

/** A temp folder one test run owns, so what its tests leave behind goes with the run. */
export class TestTempDir {
  //? Short, for a browser's socket under macOS' own long temp path nears the 104 bytes a socket path may have.
  static readonly #prefix = "akt-";
  static readonly #staleMs = 24 * 60 * 60_000;

  static async use(run: (env: NodeJS.ProcessEnv) => Promise<unknown>, root = os.tmpdir()) {
    await TestTempDir.#sweep(root);
    const dir = await mkdtemp(path.join(root, TestTempDir.#prefix));
    try {
      await run({ TMPDIR: dir, TMP: dir, TEMP: dir });
    } finally {
      await TestTempDir.#remove(dir);
    }
  }

  //? A run that was killed removed nothing.
  static async #sweep(root: string) {
    const names = (await readdir(root).catch(() => [])).filter((name) => /^akt-[A-Za-z0-9]{6}$/.test(name));
    const isStale = async (dir: string) =>
      Date.now() - ((await stat(dir).catch(() => null))?.mtimeMs ?? Date.now()) > TestTempDir.#staleMs;
    for (const dir of names.map((name) => path.join(root, name)))
      if (await isStale(dir)) await TestTempDir.#remove(dir);
  }

  //? A process a test left running can still hold or write a file; the next day's run takes what stays.
  static async #remove(dir: string) {
    await rm(dir, { recursive: true, force: true, maxRetries: 3 }).catch(() => undefined);
  }
}
