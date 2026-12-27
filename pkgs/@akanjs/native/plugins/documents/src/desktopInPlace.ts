// Writing into the file itself, for one that nothing may be put beside: a folder that is not the person's, a sandboxed
// app, a file with a second name. The old and the new content wait in the app's folder until the write is through, so a
// file that a kill left half written is made whole at the next start.

import { randomBytes } from "node:crypto";
import { mkdir, readdir, readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { writeWhole } from "./desktopSwap.ts";

const KEPT_MS = 7 * 24 * 60 * 60 * 1000;
const NEXT = "next";
/** `next` after a write that failed: the page was told so, and the old content comes back. */
const FAILED = "failed";

const readOrNull = (path: string) => readFile(path).catch(() => null);

/** @internal Whether a write of `content` stopped halfway and left `now`. */
export const isTorn = (now: Uint8Array, content: Uint8Array) =>
  now.length < content.length && Buffer.compare(now, content.subarray(0, now.length)) === 0;

export class DesktopInPlace {
  readonly #folder: string;
  readonly #writeWhole: typeof writeWhole;

  constructor(folder: string, write = writeWhole) {
    this.#folder = folder;
    this.#writeWhole = write;
  }

  /** Null when `isSame` says that the file is another one by now. */
  async write(path: string, content: Uint8Array, isSame: () => Promise<boolean>): Promise<string | null> {
    const waiting = join(this.#folder, randomBytes(6).toString("hex"));
    const old = await readFile(path);
    await mkdir(waiting, { recursive: true, mode: 0o700 });
    try {
      await writeFile(join(waiting, "path"), path);
      await writeFile(join(waiting, "old"), old, { flush: true });
      if (!(await isSame())) return await this.#drop(waiting, null);
      await writeFile(join(waiting, NEXT), content, { flush: true });
    } catch (error) {
      await this.#drop(waiting, null);
      throw error;
    }
    try {
      return await this.#drop(waiting, await this.#writeWhole(path, content));
    } catch (error) {
      await rename(join(waiting, NEXT), join(waiting, FAILED)).catch(() => undefined);
      await this.#putBack(path, old).then(
        () => this.#drop(waiting, null),
        (failure: unknown) => console.error(`[akan-native] documents: ${path} waits for its old content`, failure),
      );
      throw error;
    }
  }

  /** What a run of the app before this one did not end, each with the file it is about. */
  async left(): Promise<{ path: string; settle: () => Promise<void> }[]> {
    const names = await readdir(this.#folder).catch(() => []);
    const left = await Promise.all(
      names.map(async (name) => {
        const waiting = join(this.#folder, name);
        const path = (await readOrNull(join(waiting, "path")))?.toString("utf8");
        if (path) return { path, settle: () => this.#settle(waiting, path) };
        await this.#drop(waiting, null);
        return null;
      }),
    );
    return left.filter((one) => one !== null);
  }

  async #settle(waiting: string, path: string) {
    try {
      await this.#makeWhole(waiting, path);
    } catch (error) {
      //? A drive that is not there now may be at a later start.
      if (Date.now() - (await stat(waiting)).mtimeMs < KEPT_MS) throw error;
    }
    await this.#drop(waiting, null);
  }

  async #makeWhole(waiting: string, path: string) {
    const [old, next, failed] = await Promise.all(["old", NEXT, FAILED].map((name) => readOrNull(join(waiting, name))));
    const content = next ?? failed;
    if (!old || !content) return;
    const now = await readFile(path);
    if (Buffer.compare(now, old) === 0) return;
    if (failed && (isTorn(now, failed) || isTorn(now, old))) await this.#writeWhole(path, old);
    else if (next && isTorn(now, next)) await this.#writeWhole(path, next);
  }

  async #putBack(path: string, old: Uint8Array) {
    const now = await readOrNull(path);
    if (!now || Buffer.compare(now, old) !== 0) await this.#writeWhole(path, old);
  }

  async #drop<T>(waiting: string, answer: T): Promise<T> {
    await rm(waiting, { recursive: true, force: true }).catch((error: unknown) =>
      console.warn(`[akan-native] documents: ${waiting} was not removed`, error),
    );
    return answer;
  }
}
