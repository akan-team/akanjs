/** Cuts what a backfill writes into steps that each take about as long, however long a row's text is. */
export class BackfillPace {
  //? On SQLite a step also holds the thread that answers every request of this server.
  static readonly #aimMs = 50;
  //? A slower server, or rows whose text costs more, take a few times what the step before them told.
  static readonly #sizes = { first: 256 * 1024, most: 4 * 1024 * 1024 };
  //? A short row costs its lookups, not its text.
  static readonly #rowSize = 1024;
  static readonly #pages = { least: 4, steps: 2 };
  /** So many rows are never one step, however short they are. */
  static readonly tooManyRows = BackfillPace.#sizes.first / BackfillPace.#rowSize + 1;
  readonly #restMs: number;
  #size = BackfillPace.#sizes.first;
  #heldMs = 0;
  #page = BackfillPace.#pages.least;

  /** `restMs` is how long others get the database after some steps. */
  constructor(restMs: number) {
    this.#restMs = restMs;
  }

  /** Whether writing them all takes about one step. */
  static isOneStep(sizes: number[]) {
    return sizes.reduce((sum, size) => sum + size + BackfillPace.#rowSize, 0) <= BackfillPace.#sizes.first;
  }

  /** How many rows to read the sizes of: what the next steps take, as far as the last one tells. */
  get page() {
    return this.#page;
  }

  /** How many of `sizes`, from `at` on, the next step takes: one at least. */
  next(sizes: number[], at: number) {
    let rows = 0;
    for (let size = 0; at + rows < sizes.length; rows++) {
      size += sizes[at + rows] + BackfillPace.#rowSize;
      if (rows && size > this.#size) break;
    }
    return rows;
  }

  /** Notes what a step over `sizes` took, and returns how long to rest after it. */
  took(ms: number, sizes: number[]) {
    const size = sizes.reduce((sum, each) => sum + each + BackfillPace.#rowSize, 0);
    if (size) {
      const fits = (size * BackfillPace.#aimMs) / Math.max(1, ms);
      this.#size = Math.min(fits, this.#size * 2, BackfillPace.#sizes.most);
    }
    const { least, steps } = BackfillPace.#pages;
    this.#page = Math.max(least, sizes.length * steps);
    this.#heldMs += ms;
    if (this.#heldMs < BackfillPace.#aimMs / 2) return 0;
    this.#heldMs = 0;
    return this.#restMs;
  }
}
