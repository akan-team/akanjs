//? A press alone: a page's own effect or timer runs under none of them.
const PRESSES = new Set(["click", "submit", "pointerdown", "pointerup", "touchend", "keydown", "keyup"]);

/**
 * A press on a link or a back button of the framework's, or a link the system hands the app: the kinds of move that are
 * surely not a route guard's, which a CSR app cannot tell from any other once the guard has awaited.
 */
export class VisitorMove {
  static #isMade = false;
  /** Told of a move held back until now, whatever goes on as it is made. */
  static #isPressed: boolean | null = null;

  static get isMade(): boolean {
    return VisitorMove.#isMade;
  }

  /**
   * Whether the visitor asks for the move being made, the app's own press handlers included. Weaker than `isMade`: a
   * guard whose wait ends within a press's event reads as pressed too.
   */
  static get isPressed(): boolean {
    if (VisitorMove.#isPressed !== null) return VisitorMove.#isPressed;
    if (VisitorMove.#isMade) return true;
    const event = globalThis.window?.event;
    return !!event?.isTrusted && PRESSES.has(event.type);
  }

  static make<Result>(move: () => Result): Result {
    const outer = VisitorMove.#isMade;
    VisitorMove.#isMade = true;
    try {
      return move();
    } finally {
      VisitorMove.#isMade = outer;
    }
  }

  /** Makes a move held back until now as what it was when it was asked for. */
  static as<Result>(isPressed: boolean, move: () => Result): Result {
    const outer = VisitorMove.#isPressed;
    VisitorMove.#isPressed = isPressed;
    try {
      return move();
    } finally {
      VisitorMove.#isPressed = outer;
    }
  }
}
