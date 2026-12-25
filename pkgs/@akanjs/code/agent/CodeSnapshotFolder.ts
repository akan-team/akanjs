import { createHash, randomBytes } from "node:crypto";
import { mkdirSync } from "node:fs";
import { lstat, readdir, rename, rm } from "node:fs/promises";
import { hostname } from "node:os";
import path from "node:path";

const dayMs = 24 * 60 * 60_000;
const digest = (text: string, chars: number) => createHash("sha256").update(text).digest("hex").slice(0, chars);

/** The folder one session keeps its checkpoints in: the list of them is in its memory, so nobody reads them after it. */
export class CodeSnapshotFolder {
  static readonly #owned = /^[0-9a-f]{16}-([0-9a-f]{8})-(\d+)-[0-9a-f]{8}$/;
  //? Up to 4.0.0 all sessions of a workspace shared one folder, which names no session.
  static readonly #shared = /^[0-9a-f]{16}$/;
  //? A process id says nothing about a session in another container that has this home folder mounted.
  static readonly #unusedMs = { endedProcess: dayMs, unknownProcess: 14 * dayMs };
  static readonly #host = digest(hostname(), 8);
  static readonly #open = new Set<string>();

  static open(root: string, workTree: string) {
    const name = CodeSnapshotFolder.#nameOf(digest(workTree, 16));
    mkdirSync(path.join(root, name), { recursive: true, mode: 0o700 });
    CodeSnapshotFolder.#open.add(name);
    return path.join(root, name);
  }

  static async close(dir: string) {
    CodeSnapshotFolder.#open.delete(path.basename(dir));
    await CodeSnapshotFolder.#remove(path.dirname(dir), path.basename(dir));
  }

  static async sweep(root: string, signal?: AbortSignal) {
    if (!(await CodeSnapshotFolder.#isFolder(root))) return;
    for (const name of await readdir(root).catch(() => [])) {
      if (signal?.aborted) return;
      if (await CodeSnapshotFolder.#isLeft(path.join(root, name), name)) await CodeSnapshotFolder.#remove(root, name);
    }
  }

  static #nameOf(hash: string) {
    return [hash, CodeSnapshotFolder.#host, process.pid, randomBytes(4).toString("hex")].join("-");
  }

  static async #isLeft(dir: string, name: string) {
    const [, host, pid] = CodeSnapshotFolder.#owned.exec(name) ?? [];
    if (!host && !CodeSnapshotFolder.#shared.test(name)) return false;
    if (!(await CodeSnapshotFolder.#isFolder(dir))) return false;
    if (host === CodeSnapshotFolder.#host && CodeSnapshotFolder.#isRunning(Number(pid), name)) return false;
    if (!host && !(await CodeSnapshotFolder.#isGitFolder(dir))) return false;
    const { endedProcess, unknownProcess } = CodeSnapshotFolder.#unusedMs;
    const unusedMs = host === CodeSnapshotFolder.#host ? endedProcess : unknownProcess;
    return Date.now() - (await CodeSnapshotFolder.#usedAt(dir)) > unusedMs;
  }

  static #isRunning(pid: number, name: string) {
    if (pid === process.pid) return CodeSnapshotFolder.#open.has(name);
    try {
      process.kill(pid, 0);
      return true;
    } catch (error) {
      return (error as NodeJS.ErrnoException).code !== "ESRCH";
    }
  }

  // `lstat`, so a link is never taken for a folder of ours.
  static async #isFolder(dir: string) {
    return !!(await lstat(dir).catch(() => null))?.isDirectory();
  }

  static async #isGitFolder(dir: string) {
    const head = await lstat(path.join(dir, "HEAD")).catch(() => null);
    return !!head?.isFile() && (await CodeSnapshotFolder.#isFolder(path.join(dir, "objects")));
  }

  //? git writes `shadow-index.lock` beside the index at every checkpoint, which touches the folder.
  static async #usedAt(dir: string) {
    const stats = await Promise.all([dir, path.join(dir, "shadow-index")].map((at) => lstat(at).catch(() => null)));
    return Math.max(...stats.map((stat) => stat?.mtimeMs ?? 0));
  }

  // Renamed first: a removal cut short leaves a name the next sweep still knows, whatever is left inside.
  static async #remove(root: string, name: string) {
    if (!(await CodeSnapshotFolder.#isFolder(root)) || !(await CodeSnapshotFolder.#isFolder(path.join(root, name))))
      return;
    const doomed = path.join(root, CodeSnapshotFolder.#nameOf(name.slice(0, 16)));
    try {
      await rename(path.join(root, name), doomed);
      await rm(doomed, { recursive: true, force: true });
    } catch {
      // Another session's sweep took it first, or a file in it is still held open: the next sweep tries again.
    }
  }
}
