/**
 * Counts the redirects a client follows one after the other. A browser ends a circle of them after 20 with an error
 * page, but never sees the ones the router of a CSR app or the RSC client makes.
 */
export class RedirectCircle {
  static readonly limit = 20;
  //? A page that draws and only then sends the visitor on, from an effect, takes part in a circle all the same.
  static readonly #stayMs = 10_000;
  static #turns = 0;
  static #acts = 0;
  static #drawn: { since: number } | null = null;
  static #isListening = false;

  /** Notes that the page in front is drawn, until the call it answers or the next page's. */
  static drawn(): () => void {
    const page = { since: Date.now() };
    RedirectCircle.#drawn = page;
    return () => {
      if (RedirectCircle.#drawn === page) RedirectCircle.#drawn = null;
    };
  }

  /** Another number once the visitor has acted. */
  static get acts(): number {
    RedirectCircle.#listen();
    return RedirectCircle.#acts;
  }

  static sentOn() {
    RedirectCircle.#listen();
    RedirectCircle.#forgetOnceStanding();
    if (RedirectCircle.#drawn) RedirectCircle.#drawn.since = Date.now();
    RedirectCircle.#turns += 1;
  }

  /**
   * Whether the visitor has gone round for too long, which stays so until they act or a page has stood: the first page
   * told may be on its way out itself, sent on by another of its layers.
   */
  static ends(): boolean {
    RedirectCircle.#forgetOnceStanding();
    return RedirectCircle.#turns >= RedirectCircle.limit;
  }

  static #forgetOnceStanding() {
    const { since } = RedirectCircle.#drawn ?? {};
    if (since !== undefined && Date.now() - since >= RedirectCircle.#stayMs) RedirectCircle.#turns = 0;
  }

  //? A circle turns without the visitor: twenty links pressed one after the other that each redirect are none. A screen
  //? reader's press is a `click` alone, which a page may also send itself.
  static #listen() {
    if (RedirectCircle.#isListening || typeof window === "undefined") return;
    RedirectCircle.#isListening = true;
    const start = ({ type, isTrusted }: Event) => {
      if (type === "click" && !isTrusted) return;
      RedirectCircle.#turns = 0;
      RedirectCircle.#acts += 1;
    };
    for (const type of ["pointerdown", "keydown", "click"])
      window.addEventListener(type, start, { capture: true, passive: true });
  }
}
