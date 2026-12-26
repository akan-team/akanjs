/** Holds back a line that comes again with every try, and lets it through again later: a fault mended and back is heard. */
export class OnceAMinute {
  readonly #lastAt = new Map<string, number>();

  allows(what: string): boolean {
    const now = performance.now();
    if (now - (this.#lastAt.get(what) ?? Number.NEGATIVE_INFINITY) < 60_000) return false;
    this.#lastAt.set(what, now);
    return true;
  }
}
