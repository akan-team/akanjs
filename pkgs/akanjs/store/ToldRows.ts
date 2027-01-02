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
  /** It came, and the count waits for a read to hold it. */
  isUncounted?: boolean;
}

/**
 * What a live room last told of each row: that it is in the list or that it left. One's own write and its event tell
 * the same thing, in either order, so only the first of them may move the count.
 */
export class ToldRows {
  static readonly #most = 1_000;
  readonly #rows = new Map<string, ToldRow>();
  /** Rows the room has told of, though a read has counted them since: the late answer to one's own create is no news. */
  readonly #heard = new Set<string>();
  /** Each row on screen as it was when the store last put it in its place; the app may have set another since. */
  #placed = new Map<string, BaseObject>();
  /** Rows at the end of a page that may stand there before others the server holds: one fell there, or came beside it. */
  readonly #unsure = new Set<string>();
  #shown: Omit<ShownRows, "rows"> | null = null;

  /** Whether it is news. */
  tell(id: string, isIn: boolean, { begun = 0, isOwn = false } = {}): boolean {
    if (isOwn && isIn && this.#heard.has(id)) return false;
    if (!isOwn) this.#heard.add(id);
    if (this.#heard.size > ToldRows.#most) this.#heard.delete([...this.#heard][0]);
    const last = this.#rows.get(id);
    const isNews = last?.isIn !== isIn && !last?.isUncounted;
    this.#rows.delete(id);
    const isUncounted = last?.isIn === isIn && last.isUncounted;
    this.#rows.set(id, { isIn, begun, isAwaited: isOwn && (isNews || !!last?.isAwaited), isUncounted });
    if (this.#rows.size > ToldRows.#most) this.#rows.delete([...this.#rows.keys()][0]);
    return isNews;
  }

  /** A row that came and was left for a read: it leaves as it came, unless that read counts it before. */
  uncounted(id: string) {
    const last = this.#rows.get(id);
    if (last) last.isUncounted = true;
  }

  forget() {
    this.#rows.clear();
    this.#heard.clear();
    this.#placed.clear();
    this.#unsure.clear();
    this.#shown = null;
  }

  /** A read with its count is on screen: what was told before it began says nothing of a row that comes or goes now. */
  counted(read: number) {
    for (const [id, row] of this.#rows) {
      if (row.begun < read - (row.isAwaited ? 1 : 0)) this.#rows.delete(id);
      else if (row.begun < read) row.isUncounted = false;
    }
  }

  placed(id: string) {
    return this.#placed.get(id);
  }

  stands(id: string, isSure: boolean) {
    if (isSure) this.#unsure.delete(id);
    else this.#unsure.add(id);
  }

  isSure(id: string) {
    return this.#placed.has(id) && !this.#unsure.has(id);
  }

  /** Those at the front, which stand where a read would bring them. */
  sureOf<Row extends BaseObject>(rows: Row[]) {
    return rows.filter(({ id }) => !this.#unsure.has(id));
  }

  /** What a load put on screen. */
  loaded(shown: ShownRows) {
    this.#shown = null;
    this.show(shown);
  }

  /** What is on screen after the event of one row, or as another component begins to watch. */
  show({ rows, ...shown }: ShownRows, id?: string) {
    const kept = this.#isOf(shown.window) ? this.#placed : null;
    this.#placed = new Map(rows.map((row) => [row.id, (row.id !== id && kept?.get(row.id)) || row]));
    for (const unsure of this.#unsure) if (!kept || !this.#placed.has(unsure)) this.#unsure.delete(unsure);
    this.#shown = shown;
  }

  /** Rows the app took out of the list or put in by itself, and counted, are told by that. */
  follow({ window, rows, count }: ShownRows, begun: number, own?: string) {
    const was = this.#shown;
    if (!was || was.count === count || !this.#isOf(window)) return;
    const now = new Set(rows.map(({ id }) => id));
    const left = [...this.#placed.keys()].filter((id) => !now.has(id));
    const came = [...now].filter((id) => !this.#placed.has(id));
    if (came.length - left.length !== count - was.count) return;
    for (const id of left) this.tell(id, false, { begun, isOwn: id === own });
    for (const id of came) this.tell(id, true, { begun });
  }

  #isOf(window: unknown[]) {
    return !!this.#shown?.window.every((part, idx) => part === window[idx]);
  }
}
