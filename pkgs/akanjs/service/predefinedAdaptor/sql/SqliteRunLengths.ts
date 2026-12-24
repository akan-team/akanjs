interface Runs {
  rows: number;
  groups: number;
  /** Groups longer than what was read of them. */
  wide: number;
}

/**
 * How many entries of an index share a value of its first column, of its first two, and so on, from pieces read in its
 * order: entries that share a value lie side by side. A group wider than a piece, such as the empty value of a field few
 * rows have, says nothing of the others and is left out as long as enough others were read to their end.
 */
export class SqliteRunLengths {
  static readonly #groupsPerWide = 3;
  readonly #levels: Runs[];
  readonly #values = new Set<unknown>();

  constructor(columns: number) {
    this.#levels = Array.from({ length: columns }, () => ({ rows: 0, groups: 0, wide: 0 }));
  }

  /** `isLast` where the index ends with this piece, and its last group with it. */
  add(piece: unknown[][], isLast: boolean) {
    const starts = this.#levels.map(() => 0);
    if (piece.length) this.#values.add(piece[0]?.[0]);
    for (let at = 1; at < piece.length; at++) {
      const from = this.#levels.findIndex((_, level) => piece[at]?.[level] !== piece[at - 1]?.[level]);
      if (from < 0) continue;
      if (!from) this.#values.add(piece[at]?.[0]);
      for (let level = from; level < this.#levels.length; level++) {
        this.#close(level, at - (starts[level] ?? 0));
        starts[level] = at;
      }
    }
    for (const [level, runs] of this.#levels.entries()) {
      const length = piece.length - (starts[level] ?? 0);
      if (isLast) this.#close(level, length);
      else if (length * 4 >= piece.length) runs.wide++;
    }
  }

  /** Whether enough groups of the first column were read to their end to go by them. */
  get isTold() {
    const [first] = this.#levels;
    return !first || (first.groups >= SqliteRunLengths.#groupsPerWide && SqliteRunLengths.#outweighs(first));
  }

  /** `entries` is how many the whole index has, which its values share where no group could be read to its end. */
  matchesOf(entries: number): number[] {
    const [first] = this.#levels;
    let most =
      first && SqliteRunLengths.#outweighs(first) ? Number.POSITIVE_INFINITY : entries / Math.max(1, this.#values.size);
    return this.#levels.map((runs) => {
      if (SqliteRunLengths.#outweighs(runs)) most = Math.min(most, runs.rows / Math.max(1, runs.groups));
      return Math.max(1, Math.ceil(most));
    });
  }

  #close(level: number, length: number) {
    const runs = this.#levels[level];
    if (!runs || !length) return;
    runs.rows += length;
    runs.groups++;
  }

  static #outweighs({ groups, wide }: Runs) {
    return groups >= wide * SqliteRunLengths.#groupsPerWide;
  }
}
