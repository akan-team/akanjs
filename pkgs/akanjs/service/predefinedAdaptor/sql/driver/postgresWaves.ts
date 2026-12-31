/**
 * Lets the statements of one transaction onto its connection a wave at a time, in the order they were asked. Past
 * `max_pipeline` postgres.js holds them itself, and sends one for each answer until none waits any more: 5,000 saves
 * asked at once would each cost a round trip.
 */
export class PostgresWaves {
  static readonly size = 100;
  readonly #waiting: (() => void)[] = [];
  #unanswered = 0;
  #isFull = false;

  /** Takes a place in the wave, or answers with what to wait for until there is one. */
  enter(): Promise<void> | null {
    if (this.#isFull) return new Promise((resolve) => this.#waiting.push(resolve));
    this.#unanswered++;
    this.#isFull = this.#unanswered === PostgresWaves.size;
    return null;
  }

  leave() {
    if (--this.#unanswered) return;
    const next = this.#waiting.splice(0, PostgresWaves.size);
    this.#unanswered = next.length;
    //? Closed to who asks now: those let in have yet to send, and would be overtaken.
    this.#isFull = !!next.length;
    for (const go of next) go();
  }

  /** Resolves once all that was asked before is sent. */
  async allSent() {
    const turn = this.enter();
    if (turn) await turn;
    this.leave();
  }
}
