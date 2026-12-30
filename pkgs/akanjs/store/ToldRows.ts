/**
 * What a live room last told of each row: that it is in the list or that it left. One's own write and its event tell
 * the same thing, in either order, so only the first of them may move the count.
 */
export class ToldRows {
  static readonly #most = 1_000;
  readonly #isIn = new Map<string, boolean>();

  /** Whether it is news. */
  tell(id: string, isIn: boolean): boolean {
    const isNews = this.#isIn.get(id) !== isIn;
    this.#isIn.delete(id);
    this.#isIn.set(id, isIn);
    if (this.#isIn.size > ToldRows.#most) this.forget([...this.#isIn.keys()][0]);
    return isNews;
  }

  forget(id?: string) {
    if (id === undefined) this.#isIn.clear();
    else this.#isIn.delete(id);
  }
}
