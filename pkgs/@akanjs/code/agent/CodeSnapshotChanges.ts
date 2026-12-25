export interface CodeSnapshotChange {
  file: string;
  /** git's id of the content before and after; empty for a file that is not there. */
  from: string;
  to: string;
}

/** In place of the id of a file that is there, and in no tree. */
export const leftOutContent = "left out";

export class CodeSnapshotChanges {
  readonly #steps: CodeSnapshotChange[] = [];

  get length() {
    return this.#steps.length;
  }

  add(change: CodeSnapshotChange) {
    this.#steps.push(change);
  }

  clear() {
    this.#steps.length = 0;
  }

  since(mark: number): Map<string, CodeSnapshotChange[]> {
    return Map.groupBy(this.#steps.slice(mark), ({ file }) => file);
  }

  //? An edit by anybody else breaks the chain, also one made before or between the session's own, so no undo loses it.
  static isOwnWork(steps: CodeSnapshotChange[] | undefined, from: string, to: string): boolean {
    if (!steps) return false;
    const made = new Set([from]);
    for (const step of steps) if (made.has(step.from)) made.add(step.to);
    return made.has(to);
  }
}
