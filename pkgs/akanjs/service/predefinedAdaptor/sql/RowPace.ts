interface RowPaceOptions {
  most: number;
  least: number;
}

/** How many rows one piece of work takes that holds the event loop: fewer after a slow one, more after a quick one. */
export class RowPace {
  static readonly #slowMs = 200;
  static readonly #quickMs = 100;
  readonly #options: RowPaceOptions;
  rows: number;

  constructor(options: RowPaceOptions) {
    this.#options = options;
    this.rows = Math.max(options.least, RowPace.first(options.most));
  }

  //? Nothing tells beforehand how long the rows are, so the first piece is a small one.
  static first(most: number) {
    return Math.ceil(most / 10);
  }

  took(heldMs = 0) {
    const { most, least } = this.#options;
    if (heldMs > RowPace.#slowMs) this.rows = Math.max(least, Math.floor(this.rows / 2));
    else if (heldMs < RowPace.#quickMs) this.rows = Math.min(most, this.rows * 2);
  }
}
