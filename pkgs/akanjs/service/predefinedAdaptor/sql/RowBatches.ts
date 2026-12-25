interface RowBatchesOptions {
  write: (ids: string[]) => Promise<number>;
  /** Called after each batch that wrote a row: what is stored stays so when a later batch fails. */
  stored: () => Promise<void>;
}

/** Writes the rows a look found a batch at a time, and lets this process's other requests in between two of them. */
export class RowBatches {
  static readonly #rows = 1000;
  readonly #options: RowBatchesOptions;
  #waiting: string[] = [];
  #isBegun = false;
  written = 0;

  constructor(options: RowBatchesOptions) {
    this.#options = options;
  }

  /** Writes as many whole batches as `ids` fills up. */
  async add(ids: string[]) {
    this.#waiting = this.#waiting.concat(ids);
    while (this.#waiting.length >= RowBatches.#rows) await this.#writeNext();
  }

  async finish() {
    if (this.#waiting.length) await this.#writeNext();
  }

  async #writeNext() {
    //* bun:sqlite writes synchronously: a timer turn between batches lets this process's other requests write.
    if (this.#isBegun) await new Promise((resolve) => setTimeout(resolve, 0));
    this.#isBegun = true;
    const written = await this.#options.write(this.#waiting.slice(0, RowBatches.#rows));
    this.#waiting = this.#waiting.slice(RowBatches.#rows);
    this.written += written;
    if (written) await this.#options.stored();
  }
}
