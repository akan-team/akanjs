type Write = () => Promise<void>;

/** Writes the work of a transaction holds back. They go before any other statement of it, so none can tell. */
export class HeldWrites {
  readonly #within: (write: Write) => Promise<void>;
  readonly #writes: Write[] = [];
  #sending: Promise<void> | null = null;

  /** `within` runs a write where its own statements do not wait for it. */
  constructor(within: (write: Write) => Promise<void>) {
    this.#within = within;
  }

  add(write: Write) {
    this.#writes.push(write);
  }

  async send() {
    while (this.#sending || this.#writes.length) {
      this.#sending ??= this.#sendAll();
      await this.#sending;
    }
  }

  //* After a refused one `#sending` stays: whatever is asked next is refused as well, as those behind it were not done.
  async #sendAll() {
    for (const write of this.#writes.splice(0)) await this.#within(write);
    this.#sending = null;
  }
}
