export class ParkedCall<Pending, Answer> {
  readonly #changed: () => void;
  #pending: Pending | null = null;

  constructor(changed: () => void) {
    this.#changed = changed;
  }

  get pending(): Pending | null {
    return this.#pending;
  }

  hold(pending: Pending) {
    this.#pending = pending;
  }

  clear() {
    this.#pending = null;
  }

  park(signal: AbortSignal, stopped: Answer, ask: (settle: (answer: Answer) => void) => Pending): Promise<Answer> {
    return new Promise((resolve) => {
      const settle = (answer: Answer) => {
        this.clear();
        signal.removeEventListener("abort", onAbort);
        this.#changed();
        resolve(answer);
      };
      const onAbort = () => settle(stopped);
      signal.addEventListener("abort", onAbort);
      this.hold(ask(settle));
      this.#changed();
    });
  }
}
