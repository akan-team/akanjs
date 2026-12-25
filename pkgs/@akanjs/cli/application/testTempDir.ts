import { mkdtemp, readdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { errorCodeOf } from "@akanjs/devkit/util/errorCodeOf";

/** A temp folder one test run owns, so what its tests leave behind goes with the run. */
export class TestTempDir {
  //? Short, for a browser's socket under macOS' own long temp path nears the 104 bytes a socket path may have.
  static readonly #prefix = "akt-";
  static readonly #staleMs = 24 * 60 * 60_000;
  static readonly #ownerFile = ".akt-owner";

  static async use(run: (env: NodeJS.ProcessEnv) => Promise<unknown>, root = os.tmpdir()) {
    await TestTempDir.#sweep(root);
    const dir = await mkdtemp(path.join(root, TestTempDir.#prefix));
    await writeFile(path.join(dir, TestTempDir.#ownerFile), `${process.pid} ${os.hostname()}`);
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
      if ((await TestTempDir.#isOwnerGone(dir)) || (await isStale(dir))) await TestTempDir.#remove(dir);
  }

  //? Containers sharing one temp folder count their processes apart, so only this host's owner can be asked after.
  static async #isOwnerGone(dir: string) {
    const owner = await readFile(path.join(dir, TestTempDir.#ownerFile), "utf8").catch(() => "");
    const [pid, host] = owner.split(" ");
    if (host !== os.hostname()) return false;
    try {
      process.kill(Number(pid), 0);
      return false;
    } catch (error) {
      return errorCodeOf(error) === "ESRCH";
    }
  }

  //? A process a test left running can still hold or write a file; the next run takes what stays.
  static async #remove(dir: string) {
    await rm(dir, { recursive: true, force: true, maxRetries: 3 }).catch(() => undefined);
  }
}
