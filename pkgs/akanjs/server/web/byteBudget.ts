interface Waiter {
  bytes: number;
  start: () => void;
}

/** Runs as many tasks at once as `limit` bytes hold, in the order they came. One that needs more than all runs alone. */
export class ByteBudget {
  readonly #limit: number;
  readonly #waiting: Waiter[] = [];
  #free: number;

  constructor(limit: number) {
    this.#limit = limit;
    this.#free = limit;
  }

  async run<T>(needed: number, task: () => Promise<T>): Promise<T> {
    const bytes = Math.min(needed, this.#limit);
    await new Promise<void>((start) => {
      this.#waiting.push({ bytes, start });
      this.#startNext();
    });
    try {
      return await task();
    } finally {
      this.#free += bytes;
      this.#startNext();
    }
  }

  #startNext() {
    for (let next = this.#waiting[0]; next && next.bytes <= this.#free; next = this.#waiting[0]) {
      this.#waiting.shift();
      this.#free -= next.bytes;
      next.start();
    }
  }
}
