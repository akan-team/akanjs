import { flushSync } from "react-dom";
import { drawnAround, scrollerOf, topOf } from "./listScroll";

interface RowInSight {
  el: Element;
  /** What it says, by which it is known again where rows are keyed by their index and hand on what they show. */
  text: string;
  /** Where it is in what the scroller holds, which no scrolling changes. */
  at: number;
}

interface Seen {
  scroller: Element;
  scrollTop: number;
  scrollHeight: number;
  /** How high the sentinel is, with its spinner or without. */
  sentinel: number;
  /** How many elements the list is made of. */
  size: number;
  rows: RowInSight[];
  /** Whether none is in sight, as all of them are further down. */
  isAhead: boolean;
}

const pinned = new Set(["sticky", "fixed"]);

const isDrawn = (el: Element) => el.getClientRects().length > 0;

const textOf = (el: Element) => el.textContent || el.getAttribute("src") || "";

/** Where an element is in what `scroller` holds. A dialog that opens may still be drawn smaller than it is. */
const placesIn = (scroller: Element, scrollTop = scroller.scrollTop) => {
  const { offsetHeight } = scroller as HTMLElement;
  const drawn = scroller === document.scrollingElement ? offsetHeight : scroller.getBoundingClientRect().height;
  const scale = Math.abs(drawn - offsetHeight) < 1 ? 1 : drawn / offsetHeight;
  const origin = topOf(scroller) - scrollTop * scale;
  return { scale, origin, of: (el: Element) => (el.getBoundingClientRect().top - origin) / scale };
};

/** Keeps the text under a reader's eyes where it is while earlier rows are loaded above it, wherever they scroll then. */
export class ReadingPlace {
  readonly #sentinel: Element;
  //? As React is done with a change: what scrolled before it counted without the new rows, and what scrolls after, with.
  readonly #changes = new MutationObserver(() => this.#follow(true));
  #seen: Seen | null = null;
  #frame = 0;
  #giveBack: (() => void) | null = null;
  #show: (() => void) | null = null;
  #placed: (() => void) | null = null;
  #isOver = false;

  constructor(sentinel: Element) {
    this.#sentinel = sentinel;
    this.resume();
  }

  /** The load has ended: what `show` changes is put in its place with the rows, before the next paint. */
  async end(show: () => void) {
    this.#show = show;
    await new Promise<void>((resolve) => {
      this.#placed = resolve;
      //? A tab in the background gets no frame, and a failed load has to be told before it is shown, as that asks again.
      if (document.hidden && this.#frame) this.#onFrame();
    });
  }

  resume() {
    if (this.#isOver) return;
    if (this.#sentinel.parentElement)
      this.#changes.observe(this.#sentinel.parentElement, { childList: true, subtree: true });
    this.#follow(true);
    this.#frame = requestAnimationFrame(this.#onFrame);
  }

  /** Nothing runs on for a page that is left; what was in sight is still known if it comes back. */
  pause() {
    cancelAnimationFrame(this.#frame);
    this.#frame = 0;
    this.#changes.disconnect();
    this.#giveBack?.();
    this.#giveBack = null;
  }

  readonly #onFrame = () => {
    this.#follow();
    if (!this.#show) {
      this.#frame = requestAnimationFrame(this.#onFrame);
      return;
    }
    flushSync(this.#show);
    this.#follow(true);
    this.#isOver = true;
    this.pause();
    this.#placed?.();
  };

  get #rows() {
    const rows: Element[] = [];
    for (let el = this.#sentinel.nextElementSibling; el; el = el.nextElementSibling) rows.push(el);
    return rows;
  }

  #follow(hasChanged = false) {
    const last = this.#seen;
    const scroller = scrollerOf(this.#sentinel);
    const isShown = isDrawn(this.#sentinel) || !!last?.rows.some(({ el }) => isDrawn(el)) || this.#rows.some(isDrawn);
    if (!scroller || !isShown) return;
    this.#anchorAlone(scroller);
    const size = drawnAround(this.#sentinel);
    const sentinel = this.#sentinel.getBoundingClientRect().height / placesIn(scroller).scale;
    const by = last ? this.#owed(last, { scroller, size, sentinel }) : 0;
    if (by) scroller.scrollBy({ top: by, behavior: "instant" });
    const { scrollTop, scrollHeight } = scroller;
    const now = { scroller, scrollTop, scrollHeight, sentinel, size };
    const isAsSeen = !by && !hasChanged && last?.scrollTop === scrollTop && last.scrollHeight === scrollHeight;
    this.#seen = isAsSeen && last.scroller === scroller ? { ...last, ...now } : { ...now, ...this.#look(scroller) };
  }

  /** How far to scroll for what was in sight to stay where it was seen last, but for what the person scrolled since. */
  #owed(last: Seen, { scroller, size, sentinel }: Pick<Seen, "scroller" | "size" | "sentinel">) {
    const { scrollTop, scrollHeight, clientHeight } = scroller;
    const isSame = last.scroller === scroller;
    //? A box that has only now become too small for its rows was not scrolled yet.
    const before = isSame ? last.scrollTop : scroller === document.scrollingElement ? scrollTop : 0;
    const moved = isSame ? 0 : placesIn(last.scroller).origin - placesIn(scroller, before).origin;
    const places = placesIn(scroller);
    const isLonger = size > last.size;
    const growth = isSame && !last.isAhead ? scrollHeight - last.scrollHeight : 0;
    const shift = last.rows.length ? this.#shiftOf(last.rows, (el) => places.of(el) - moved, isLonger) : growth;
    const spinner = sentinel - last.sentinel;
    //? At the very top the spinner has to be seen, and so has what says that the load failed.
    if (Math.abs(shift) < 1 || (Math.abs(shift - spinner) < 1 && scrollTop <= 0)) return 0;
    //? As what it holds becomes shorter, the browser itself takes back a box that stood at its end.
    const isCut = isSame && last.scrollTop > scrollTop && scrollTop >= scrollHeight - clientHeight - 1;
    //? An app may put its reader back by itself as the rows come.
    const above = shift - spinner;
    const isHeld = isLonger && Math.abs(scrollTop - before - above) < Math.min(100, above / 4);
    return (isHeld ? spinner : shift) + (isCut ? last.scrollTop - scrollTop : 0);
  }

  #shiftOf(rows: RowInSight[], placeOf: (el: Element) => number, isLonger: boolean) {
    const votes = new Map<number, number[]>();
    const vote = (shift: number) => {
      const same = votes.get(Math.round(shift));
      if (same) same.push(shift);
      else votes.set(Math.round(shift), [shift]);
    };
    const drawn = rows.filter(({ el }) => isDrawn(el));
    const same = isLonger ? drawn.filter(({ el, text }) => textOf(el) === text) : [];
    for (const { el, at } of same) vote(placeOf(el) - at);
    const isOther = isLonger && same.length < rows.length;
    const leaves = isOther ? this.#leaves().map((el) => ({ el, text: textOf(el), at: placeOf(el) })) : [];
    for (const row of rows)
      for (const { el, text, at } of leaves) if (text && text === row.text && el !== row.el) vote(at - row.at);
    const [most] = [...votes.values()].toSorted((a, b) => b.length - a.length);
    return most?.[0] ?? (drawn.length ? placeOf(drawn[0].el) - drawn[0].at : 0);
  }

  #leaves() {
    return this.#rows
      .flatMap((row) => [row, ...row.querySelectorAll("*")])
      .filter((el) => !el.childElementCount && isDrawn(el));
  }

  /** The innermost elements on screen. A heading stays where it is as rows come in under it, so one is not enough. */
  #look(scroller: Element): Pick<Seen, "rows" | "isAhead"> {
    const places = placesIn(scroller);
    const top = topOf(scroller);
    const bottom = top + scroller.clientHeight * places.scale;
    const rows: RowInSight[] = [];
    const look = (el: Element) => {
      const at = el.getBoundingClientRect();
      const isBoxless = !at.height && !isDrawn(el);
      if (!isBoxless && (at.bottom <= top || at.top >= bottom)) return;
      const { display, position } = getComputedStyle(el);
      if (display === "none" || pinned.has(position)) return;
      if (el.childElementCount && el.localName !== "svg") for (const child of el.children) look(child);
      else if (!isBoxless) rows.push({ el, text: textOf(el), at: places.of(el) });
    };
    for (const row of this.#rows) look(row);
    const first = rows.length ? null : this.#rows.find(isDrawn);
    return { rows, isAhead: !!first && first.getBoundingClientRect().top >= top };
  }

  //? Of a browser that anchors by itself, whether and by what it did is not known; it gives way until the load has ended.
  #anchorAlone(scroller: Element) {
    const { style } = scroller as HTMLElement;
    if (style.overflowAnchor === "none") return;
    this.#giveBack?.();
    const { overflowAnchor } = style;
    style.overflowAnchor = "none";
    this.#giveBack = () => void (style.overflowAnchor = overflowAnchor);
  }
}
