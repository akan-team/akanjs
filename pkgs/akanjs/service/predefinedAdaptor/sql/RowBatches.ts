import { RowPace } from "./RowPace";

interface WrittenBatch {
  rows: number;
  heldMs?: number;
}

export interface RowBatchesOptions {
  write: (ids: string[]) => Promise<WrittenBatch>;
  /** Called after each batch that wrote a row: what is stored stays so when a later batch fails. */
  stored: () => Promise<void>;
  /** Whether a batch holds this process's event loop, and is made smaller where one takes long. */
  holdsLoop: boolean;
}

/** Writes the rows a look found a batch at a time, and lets this process's other requests in between two of them. */
export class RowBatches {
  static readonly #mostRows = 1000;
  static readonly #leastRows = 50;
  readonly #options: RowBatchesOptions;
  readonly #pace: RowPace;
  #found: string[] = [];
  #passed = 0;
  #isBegun = false;
  written = 0;

  constructor(options: RowBatchesOptions) {
    this.#options = options;
    //? The cost is in the bytes: 1,000 rows of 20,000 searched characters take SQLite over two seconds.
    const least = options.holdsLoop ? RowBatches.#leastRows : RowBatches.#mostRows;
    this.#pace = new RowPace({ most: RowBatches.#mostRows, least });
  }

  /** Writes as many whole batches as `ids` fills up. */
  async add(ids: string[]) {
    this.#found = this.#found.slice(this.#passed).concat(ids);
    this.#passed = 0;
    while (this.#waiting >= this.#pace.rows) await this.#writeNext();
  }

  async finish() {
    while (this.#waiting) await this.#writeNext();
  }

  get #waiting() {
    return this.#found.length - this.#passed;
  }

  /** Runs what adds the rows; an error out of it tells as `writtenRows` how many were stored before. */
  async during(work: () => Promise<void>) {
    try {
      await work();
    } catch (error) {
      if (this.written && error instanceof Error) Object.assign(error, { writtenRows: this.written });
      throw error;
    }
  }

  async #writeNext() {
    //* bun:sqlite writes synchronously: a timer turn between batches lets this process's other requests write.
    if (this.#isBegun) await new Promise((resolve) => setTimeout(resolve, 0));
    this.#isBegun = true;
    const ids = this.#found.slice(this.#passed, this.#passed + this.#pace.rows);
    const { rows, heldMs } = await this.#options.write(ids);
    this.#pace.took(heldMs);
    this.#passed += ids.length;
    this.written += rows;
    if (rows) await this.#options.stored();
  }
}
