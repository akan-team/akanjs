/**
 * A press on a link or a back button of the framework's: the one kind of move that is surely not a route guard's, which
 * a CSR app cannot tell from any other once the guard has awaited.
 */
export class VisitorMove {
  static #isMade = false;

  static get isMade(): boolean {
    return VisitorMove.#isMade;
  }

  static make(move: () => void) {
    VisitorMove.#isMade = true;
    try {
      move();
    } finally {
      VisitorMove.#isMade = false;
    }
  }
}
