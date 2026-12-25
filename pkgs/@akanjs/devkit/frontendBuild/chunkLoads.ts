import { BitSet } from "./bitSet";

export interface ChunkLoadsInput {
  files: readonly string[];
  /** The files that load each entry along with its own, by the entry. */
  closures: ReadonlyMap<string, ReadonlySet<string>>;
  /** The entries each file opens with `import()`. */
  opensOf: (file: string) => readonly string[];
  /** Whether a page or a worker can start from the entry, so that nothing is there before it. */
  isStart: (entry: string) => boolean;
}

//* Which entries load a chunk, and which have it by the time they run. The two differ for a file opened with
//* `import()`: where every file opening it has a module already, Bun may leave it out of that module's entries, to
//* write one chunk fewer. So the entries loading a chunk say what a page fetches; whether a chunk may be asked to run
//* first is a question for `isThereFor`.
export class ChunkLoads {
  readonly #indexOf: ReadonlyMap<string, number>;
  readonly #loaders: ReadonlyMap<string, Set<string>>;
  readonly #there = new Map<string, BitSet>();

  constructor({ files, closures, opensOf, isStart }: ChunkLoadsInput) {
    this.#indexOf = new Map(files.map((file, index) => [file, index]));
    this.#loaders = new Map(files.map((file) => [file, new Set<string>()]));
    const openersOf = new Map<string, Set<string>>();
    for (const [entry, closure] of closures) {
      this.#there.set(entry, this.#setOf(closure));
      for (const file of closure) {
        this.#loaders.get(file)?.add(entry);
        for (const opened of opensOf(file)) openersOf.getOrInsertComputed(opened, () => new Set()).add(entry);
      }
    }
    this.#findThere(new Map([...openersOf].filter(([opened]) => closures.has(opened) && !isStart(opened))));
  }

  /** The entries whose own files the chunk is one of. */
  loadersOf(chunk: string): Set<string> {
    return this.#loaders.get(chunk) ?? new Set();
  }

  /** Whether each entry has the chunk by the time it runs: among its own files, or loaded by whichever opened it. */
  isThereFor(chunk: string, entries: Iterable<string>): boolean {
    const index = this.#indexOf.get(chunk);
    return index !== undefined && [...entries].every((entry) => this.#there.get(entry)?.has(index));
  }

  //? Files open each other in circles, so each opened one starts from having everything and loses what one of its
  //? openers lacks, until nothing changes.
  #findThere(openersOf: ReadonlyMap<string, ReadonlySet<string>>): void {
    const own = new Map([...openersOf.keys()].map((opened) => [opened, this.#there.get(opened) ?? this.#setOf([])]));
    for (const opened of openersOf.keys()) this.#there.set(opened, this.#setOf(this.#indexOf.keys()));
    for (let isSettled = false; !isSettled;) {
      isSettled = true;
      for (const [opened, openers] of openersOf) {
        const known = this.#there.get(opened);
        const next = this.#setOf(this.#indexOf.keys());
        for (const opener of openers) next.keepShared(this.#there.get(opener) ?? this.#setOf([]));
        next.addAll(own.get(opened) ?? this.#setOf([]));
        if (next.size === known?.size) continue;
        this.#there.set(opened, next);
        isSettled = false;
      }
    }
  }

  #setOf(files: Iterable<string>): BitSet {
    return new BitSet(
      this.#indexOf.size,
      [...files].flatMap((file) => this.#indexOf.get(file) ?? []),
    );
  }
}
