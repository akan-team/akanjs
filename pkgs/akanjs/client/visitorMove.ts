import type { PendingNavigationEntry } from "./pendingNavigation";

//? A press alone: a page's own timer, answer or transition runs under none of them.
const PRESSES = new Set(["click", "submit", "pointerdown", "pointerup", "touchend", "keydown", "keyup"]);

/**
 * A press on a link or a back button of the framework's, or a link the system hands the app: the kinds of move that are
 * surely not a route guard's, which a CSR app cannot tell from any other once the guard has awaited.
 */
export class VisitorMove {
  static #isMade = false;
  /** Told of a move held back until now, `null` for a page's own, whatever is pressed as it is made. */
  static #press: object | null | undefined;

  static get isMade(): boolean {
    return VisitorMove.#isMade;
  }

  /**
   * Whether the visitor asks for the move being made, the app's own press handlers included. Weaker than `isMade`: a
   * guard whose wait ends within a press's event reads as pressed too.
   */
  static get isPressed(): boolean {
    return VisitorMove.press !== null;
  }

  /** What tells that press from another, or `null`. An effect React runs within the event of a press has that press. */
  static get press(): object | null {
    if (VisitorMove.#press !== undefined) return VisitorMove.#press;
    const event = globalThis.window?.event;
    return event?.isTrusted && PRESSES.has(event.type) ? event : null;
  }

  /** Of two presses the later one wins; what a page does by itself, or within the press of `move`, is none. */
  static isLater(press: object | null | undefined, move: Pick<PendingNavigationEntry, "press"> | null): boolean {
    return !!press && press !== move?.press;
  }

  static make<Result>(move: () => Result): Result {
    const outer = { isMade: VisitorMove.#isMade, press: VisitorMove.#press };
    VisitorMove.#press = VisitorMove.press ?? {};
    VisitorMove.#isMade = true;
    try {
      return move();
    } finally {
      VisitorMove.#isMade = outer.isMade;
      VisitorMove.#press = outer.press;
    }
  }

  /** Makes a move held back until now as what it was when it was asked for. */
  static as<Result>(press: object | null, move: () => Result): Result {
    const outer = VisitorMove.#press;
    VisitorMove.#press = press;
    try {
      return move();
    } finally {
      VisitorMove.#press = outer;
    }
  }
}
