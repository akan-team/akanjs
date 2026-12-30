import type { BaseObject } from "akanjs/constant";

/** What the list and its count were as the store last wrote them, and the arguments they are of. */
export interface ShownRows {
  window: unknown[];
  rows: BaseObject[];
  count: number;
}

interface ToldRow {
  isIn: boolean;
  /** How many reads of the list had begun by then. */
  begun: number;
  /** The event of one's own write is still to come, unless a read began since and it is lost. */
  isAwaited: boolean;
}

/**
 * What a live room last told of each row: that it is in the list or that it left. One's own write and its event tell
 * the same thing, in either order, so only the first of them may move the count.
 */
export class ToldRows {
  static readonly #most = 1_000;
  readonly #rows = new Map<string, ToldRow>();
  /** Each row on screen as it was when the store last put it in its place; the app may have set another since. */
  #placed = new Map<string, BaseObject>();
  #shown: Omit<ShownRows, "rows"> | null = null;

  /** Whether it is news. */
  tell(id: string, isIn: boolean, { begun = 0, isOwn = false } = {}): boolean {
    const isNews = this.#rows.get(id)?.isIn !== isIn;
    this.#rows.delete(id);
    this.#rows.set(id, { isIn, begun, isAwaited: isOwn && isNews });
    if (this.#rows.size > ToldRows.#most) this.#rows.delete([...this.#rows.keys()][0]);
    return isNews;
  }

  forget() {
    this.#rows.clear();
    this.#placed.clear();
    this.#shown = null;
  }

  /** A read with its count is on screen: what was told before it began says nothing of a row that comes or goes now. */
  counted(read: number) {
    for (const [id, { begun, isAwaited }] of this.#rows) if (begun < read - (isAwaited ? 1 : 0)) this.#rows.delete(id);
  }

  placed(id: string) {
    return this.#placed.get(id);
  }

  /** What is on screen after a load, or after the event of one row. */
  show({ rows, ...shown }: ShownRows, id?: string) {
    const kept = id !== undefined && this.#isOf(shown.window) ? this.#placed : null;
    this.#placed = new Map(rows.map((row) => [row.id, (row.id !== id && kept?.get(row.id)) || row]));
    this.#shown = shown;
  }

  /** Rows the app took out of the list or put in by itself, and counted, are told by that. */
  follow({ window, rows, count }: ShownRows, begun: number) {
    const was = this.#shown;
    if (!was || was.count === count || !this.#isOf(window)) return;
    const now = new Set(rows.map(({ id }) => id));
    const left = [...this.#placed.keys()].filter((id) => !now.has(id));
    const came = [...now].filter((id) => !this.#placed.has(id));
    if (came.length - left.length !== count - was.count) return;
    for (const id of left) this.tell(id, false, { begun });
    for (const id of came) this.tell(id, true, { begun });
  }

  #isOf(window: unknown[]) {
    return !!this.#shown?.window.every((part, idx) => part === window[idx]);
  }
}
