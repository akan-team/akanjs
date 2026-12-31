interface LateCodeState {
  count: number;
  listeners: Set<() => void>;
}

//* The pieces of the page in front whose code is still on its way. Counted, as an element that marks one would be an
//* error where a piece is drawn by another renderer than the page's, such as a canvas's.
export class LateCode {
  static readonly #key = Symbol.for("akanjs.client.lateCode");

  //? On the global, as the piece and whoever waits for it may be in two bundles.
  static get #state(): LateCodeState {
    const holder = globalThis as { [slot: symbol]: LateCodeState | undefined };
    return (holder[LateCode.#key] ??= { count: 0, listeners: new Set() });
  }

  static get isAwaited(): boolean {
    return LateCode.#state.count > 0;
  }

  /** Counts one piece in until the returned function is called. */
  static hold(): () => void {
    LateCode.#change(1);
    return () => LateCode.#change(-1);
  }

  static subscribe(listener: () => void): () => void {
    const { listeners } = LateCode.#state;
    listeners.add(listener);
    return () => void listeners.delete(listener);
  }

  static #change(by: 1 | -1) {
    const state = LateCode.#state;
    state.count += by;
    for (const listener of state.listeners) listener();
  }
}
