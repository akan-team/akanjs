//? Counted, not timed: a page's rows carry the server's clock, and a device's own is wrong or set right meanwhile.
/** The reads of one thing on screen, in the order they began. */
export class ReadOrder {
  #begun = 0;
  #landed = 0;

  /** How many have begun; a later one holds what was written up to now. */
  get begun() {
    return this.#begun;
  }

  begin() {
    this.#begun += 1;
    return this.#begun;
  }

  landed(read: number) {
    this.#landed = read;
  }

  /** Whether what a read that began after the first `begun` ones brought is on screen. */
  hasReadSince(begun: number) {
    return this.#landed > begun;
  }
}
