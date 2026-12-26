import fs from "node:fs/promises";

//* What was worked out from a file, kept until the file is another one: its content may be large and is read often.
export class FileMemo<T> {
  readonly #entries = new Map<string, { version: string; value: T }>();
  readonly #maxFiles: number;

  constructor(maxFiles = 2_000) {
    this.#maxFiles = maxFiles;
  }

  async of(file: string, work: () => Promise<T>): Promise<T> {
    //? Read before the work: a file written meanwhile has another version at the next call.
    const { size, mtimeMs, ctimeMs, ino } = await fs.stat(file);
    const version = [size, mtimeMs, ctimeMs, ino].join(":");
    const known = this.#entries.get(file);
    const value = known?.version === version ? known.value : await work();
    this.#entries.delete(file);
    this.#entries.set(file, { version, value });
    const oldest = this.#entries.keys().next().value;
    if (this.#entries.size > this.#maxFiles && oldest !== undefined) this.#entries.delete(oldest);
    return value;
  }
}
