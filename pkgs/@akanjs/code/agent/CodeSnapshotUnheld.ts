import { lstatSync, type Stats } from "node:fs";
import path from "node:path";

/** What was in the workspace at a checkpoint and is not in its tree, so an undo can neither restore it nor call it new. */
export class CodeSnapshotUnheld {
  readonly #workTree: string;
  readonly #files = new Map<string, { stamp: string; size: number; ignored: boolean }>();

  constructor(workTree: string) {
    this.#workTree = workTree;
  }

  static statOf(workTree: string, file: string): Stats | undefined {
    try {
      return lstatSync(path.join(workTree, file), { throwIfNoEntry: false });
    } catch {
      return undefined;
    }
  }

  //? git names a folder it does not look into, an ignored one or another repository, with a slash at its end.
  add(listed: string, ignored = false) {
    const file = listed.replace(/\/$/, "");
    const stat = CodeSnapshotUnheld.statOf(this.#workTree, file);
    this.#files.set(file, { stamp: this.#stampOf(file), size: stat?.isFile() ? stat.size : 0, ignored });
  }

  get names(): string[] {
    return [...this.#files.keys()];
  }

  covers(file: string): boolean {
    for (let at = file; at !== "."; at = path.posix.dirname(at)) if (this.#files.has(at)) return true;
    return false;
  }

  isUnchanged(file: string): boolean {
    return this.#files.get(file)?.stamp === this.#stampOf(file);
  }

  /** The sizes of the files that are no longer there; a copy of one has the same. */
  sizesGone(): Set<number> {
    return new Set(
      [...this.#files].filter(([file, { size }]) => size && !this.#stampOf(file)).map(([, { size }]) => size),
    );
  }

  //? Builds and logs change all the time, so what git ignores is not named here.
  changedUntil(now: CodeSnapshotUnheld): string[] {
    return [
      ...this.#shown.filter((file) => !this.isUnchanged(file)),
      ...now.#shown.filter((file) => !this.covers(file)),
    ];
  }

  get #shown() {
    return this.names.filter((file) => !this.#files.get(file)?.ignored);
  }

  #stampOf(file: string) {
    const stat = CodeSnapshotUnheld.statOf(this.#workTree, file);
    return stat ? `${stat.ino} ${stat.size} ${stat.mtimeMs}` : "";
  }
}
