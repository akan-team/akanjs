import { flushSync } from "react-dom";
import { isScroller, scrollerOf, sizeAround, topOf } from "./listScroll";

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
  static readonly #watched = { childList: true, characterData: true, attributeFilter: ["style"], subtree: true };
  readonly #sentinel: Element;
  //? As React is done with a change: what scrolled before it counted without the new rows, and what scrolls after, with.
  readonly #changes = new MutationObserver(() => this.#follow(true));
  #seen: Seen | null = null;
  /** Whether somebody has pressed something since the last frame, which draws what it opens before the next. */
  #isPressed = false;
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
    if (this.#sentinel.parentElement) this.#changes.observe(this.#sentinel.parentElement, ReadingPlace.#watched);
    document.addEventListener("scroll", this.#onScroll, { capture: true, passive: true });
    document.addEventListener("click", this.#onClick, { capture: true });
    this.#follow(true);
    this.#frame = requestAnimationFrame(this.#onFrame);
  }

  /** Nothing runs on for a page that is left; what was in sight is still known if it comes back. */
  pause() {
    cancelAnimationFrame(this.#frame);
    this.#frame = 0;
    this.#isPressed = false;
    this.#changes.disconnect();
    document.removeEventListener("scroll", this.#onScroll, { capture: true });
    document.removeEventListener("click", this.#onClick, { capture: true });
    this.#giveBack?.();
    this.#giveBack = null;
  }

  //? Before the app hears of it, so that what the person scrolled is told from what the app scrolls in answer.
  readonly #onScroll = () => this.#follow();

  readonly #onClick = () => {
    this.#isPressed = true;
  };

  readonly #onFrame = () => {
    this.#follow();
    this.#isPressed = false;
    if (!this.#show) {
      this.#frame = requestAnimationFrame(this.#onFrame);
      return;
    }
    const scroller = this.#seen?.scroller;
    const isOffTop = !!scroller && scroller.scrollTop > 0;
    flushSync(this.#show);
    this.#follow(true);
    //? Rows that take no more room than the spinner did would leave the list at its top, to ask for page after page.
    if (isOffTop && scroller.scrollTop <= 0) scroller.scrollTop = 1;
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
    const size = sizeAround(this.#sentinel);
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
    const isLonger = size > last.size && !this.#isPressed;
    const growth = isSame && !last.isAhead ? scrollHeight - last.scrollHeight : 0;
    const placeOf = (el: Element) => places.of(el) - moved;
    const isBlank = last.rows.every(({ text }) => !text);
    const shift = isBlank
      ? this.#shiftOfBlank(last.rows, placeOf, growth)
      : (this.#shiftOf(last.rows, placeOf, isLonger) ?? growth);
    const spinner = sentinel - last.sentinel;
    //? At the very top the spinner has to be seen, and so has what says that the load failed.
    if (Math.abs(shift) < 1 || (Math.abs(shift - spinner) < 1 && scrollTop <= 0) || this.#isPinnedIn(scroller))
      return 0;
    //? As what it holds becomes shorter, the browser itself takes back a box that stood at its end.
    const isCut = isSame && last.scrollTop > scrollTop && scrollTop >= scrollHeight - clientHeight - 1;
    //? An app may put its reader back by itself as the rows come, and a list that draws only those in sight does so to
    //? the pixel, as it measures one.
    const above = shift - spinner;
    const isHeld = !isCut && Math.abs(scrollTop - before - above) < (isLonger ? Math.min(100, Math.abs(above) / 4) : 2);
    return (isHeld ? spinner : shift) + (isCut ? last.scrollTop - scrollTop : 0);
  }

  /** Whether the list is in a panel pinned over what scrolls, which has room for all the rows and stays where it is. */
  #isPinnedIn(scroller: Element) {
    for (let el = this.#sentinel.parentElement; el && el !== scroller; el = el.parentElement)
      if (pinned.has(getComputedStyle(el).position)) return true;
    return false;
  }

  /** An empty box may be the room that a list leaves for rows it does not draw, which moves as it draws them. */
  #shiftOfBlank(rows: RowInSight[], placeOf: (el: Element) => number, growth: number) {
    const drawn = rows.find(({ el }) => isDrawn(el));
    const shift = drawn ? placeOf(drawn.el) - drawn.at : growth;
    return Math.abs(shift) < Math.abs(growth) ? shift : growth;
  }

  /** `null` where too few rows are known again, as in a list that draws only those in sight. */
  #shiftOf(rows: RowInSight[], placeOf: (el: Element) => number, isLonger: boolean) {
    const drawn = rows.find(({ el }) => isDrawn(el));
    const same = new Set(rows.filter(({ el, text }) => isDrawn(el) && textOf(el) === text));
    if (drawn && !isLonger && same.size === rows.length) return placeOf(drawn.el) - drawn.at;
    //? The name or the time beside one message is beside others as well, and tells none of them.
    const times = new Map<string, number>();
    for (const { text } of rows) times.set(text, (times.get(text) ?? 0) + 1);
    const telling = rows.filter(({ text }) => !!text && times.get(text) === 1);
    const gone = telling.filter((row) => !same.has(row));
    const isLost = !drawn || (gone.length > 1 && gone.length * 2 >= telling.length);
    if (!isLonger && !isLost) return placeOf(drawn.el) - drawn.at;
    const votes = new Map<number, number[]>();
    const vote = (shift: number) => {
      const agreed = votes.get(Math.round(shift));
      if (agreed) agreed.push(shift);
      else votes.set(Math.round(shift), [shift]);
    };
    for (const row of isLost ? telling : rows) if (same.has(row)) vote(placeOf(row.el) - row.at);
    const placed = new Map(gone.map(({ text }) => [text, [] as number[]]));
    if (gone.length) for (const el of this.#leaves()) placed.get(textOf(el))?.push(placeOf(el));
    for (const { text, at } of gone) for (const place of placed.get(text) ?? []) vote(place - at);
    const [most = []] = [...votes.values()].toSorted((a, b) => b.length - a.length);
    if (isLost) return most.length * 2 > telling.length ? most[0] : null;
    return most.length ? most[0] : placeOf(drawn.el) - drawn.at;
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
      //? What a box inside a row holds moves as that box is scrolled.
      const isWhole = !el.childElementCount || el.localName === "svg" || isScroller(el);
      if (!isWhole) for (const child of el.children) look(child);
      else if (!isBoxless) rows.push({ el, text: textOf(el), at: places.of(el) });
    };
    for (const row of this.#rows) look(row);
    const first = rows.length ? null : this.#rows.find(isDrawn);
    const telling = rows.filter(({ text }) => !!text);
    return { rows: telling.length ? telling : rows, isAhead: !!first && first.getBoundingClientRect().top >= top };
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
