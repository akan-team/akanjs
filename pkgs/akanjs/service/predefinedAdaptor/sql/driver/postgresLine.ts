/** What the driver knows of the server process at the other end; it changes when the connection is made anew. */
export interface PostgresBackend {
  pid: number | null;
}

/** What one connection was asked and has not answered, and when it last answered anything. */
export class PostgresLine {
  static restMs = 30_000;
  #backend: PostgresBackend | null = null;
  #unanswered = 0;
  #silent = 0;
  #heardAt = 0;
  #seen: string | null = null;

  get pid() {
    return this.#backend?.pid ?? null;
  }

  /** How many steps of the watch it has owed an answer. */
  get silent() {
    return this.#silent;
  }

  /** It was in use and has not been for so long that what lies between may have forgotten it. */
  get rested() {
    return !!this.#heardAt && !this.#unanswered && performance.now() - this.#heardAt > PostgresLine.restMs;
  }

  on(backend: PostgresBackend) {
    this.#backend = backend;
  }

  sent() {
    this.#unanswered++;
  }

  heard() {
    this.#unanswered = Math.max(0, this.#unanswered - 1);
    this.#silent = 0;
    this.#seen = null;
    this.#heardAt = performance.now();
  }

  step() {
    if (this.#unanswered) this.#silent++;
  }

  /** Whether `resting`, what its process was last seen doing instead of answering, is what it was the time before. */
  stillAt(resting: string | null) {
    const still = resting !== null && resting === this.#seen;
    this.#seen = resting;
    return still;
  }
}
