import { readdir, rm, stat } from "node:fs/promises";
import path from "node:path";
import { SqliteSnapshot } from "./sqliteSnapshot";

interface LeftFile {
  path: string;
  sizeBytes: number;
  writtenAt: Date;
}

/** What restores leave beside a database: one cut off its unfinished copy, one that ended the database it replaced. */
export class RestoreLeftovers {
  static readonly #logs = "(?:-wal|-shm|-journal)?";
  static readonly #time = String.raw`\d{4}-\d\d-\d\dT\d\d-\d\d-\d\d-\d{3}Z`;
  static readonly #owner = String.raw`[0-9a-f]{8}\.\d+\.[0-9a-z]+-`;
  //? 4.0.2 and before wrote `.restore-<time>.tmp` and `.pre-restore-<time>.tmp`, which name no owner.
  static readonly #unfinished = new RegExp(
    `^\\.(?:restore-(?:${RestoreLeftovers.#owner})?|pre-restore-)${RestoreLeftovers.#time}\\.tmp(?:\\.old)?${RestoreLeftovers.#logs}$`,
  );
  static readonly #earlier = new RegExp(`^\\.pre-restore-(${RestoreLeftovers.#time})${RestoreLeftovers.#logs}$`);

  static unfinishedPath(target: string, stamp: string) {
    return `${target}.restore-${SqliteSnapshot.owner()}-${stamp}.tmp`;
  }

  static async clear(target: string, print: (line: string) => void) {
    const removed: LeftFile[] = [];
    for (const file of await RestoreLeftovers.#beside(target, RestoreLeftovers.#unfinished)) {
      if ((await SqliteSnapshot.isAbandoned(file.path)) && (await RestoreLeftovers.#remove(file.path)))
        removed.push(file);
      else
        print(
          `left alone: ${file.path}, ${RestoreLeftovers.#sizeOf([file])}, last written ${file.writtenAt.toISOString()}: another restore may be writing it. Delete it if none is running`,
        );
    }
    if (removed.length)
      print(
        `removed what interrupted restores left: ${removed.length} ${removed.length === 1 ? "file" : "files"}, ${RestoreLeftovers.#sizeOf(removed)}`,
      );
  }

  static async printEarlier(target: string, print: (line: string) => void) {
    const { count, text } = await RestoreLeftovers.earlier(target);
    if (count > 1) print(text);
  }

  static async earlier(target: string) {
    const files = await RestoreLeftovers.#beside(target, RestoreLeftovers.#earlier);
    const times = files.map((file) => RestoreLeftovers.#earlier.exec(file.path.slice(target.length))?.[1]);
    const count = new Set(times).size;
    const what = count === 1 ? "1 earlier database is" : `${count} earlier databases are`;
    const text = `${what} kept beside it, ${RestoreLeftovers.#sizeOf(files)}: ${target}.pre-restore-<time>`;
    return { count, text };
  }

  static async #beside(target: string, pattern: RegExp) {
    const base = path.basename(target);
    const names = await readdir(path.dirname(target)).catch(() => []);
    const files: LeftFile[] = [];
    for (const name of names) {
      if (!name.startsWith(base) || !pattern.test(name.slice(base.length))) continue;
      const file = path.join(path.dirname(target), name);
      const stats = await stat(file).catch(() => null);
      if (stats) files.push({ path: file, sizeBytes: stats.size, writtenAt: stats.mtime });
    }
    return files;
  }

  static async #remove(file: string) {
    return await rm(file, { force: true }).then(
      () => true,
      () => false,
    );
  }

  static #sizeOf(files: LeftFile[]) {
    return `${(files.reduce((sum, file) => sum + file.sizeBytes, 0) / 1_000_000).toFixed(1)} MB`;
  }
}
