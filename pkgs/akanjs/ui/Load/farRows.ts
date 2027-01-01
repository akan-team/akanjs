import { isAtEnd, type ListScroll, scrollerOf } from "../listScroll";

interface FarRowsProps {
  scroll: ListScroll;
  /** The element whose children are the rows, maybe beside others. */
  box: () => Element | null;
  hasNews: () => boolean;
  /** Keeps this share of the rows, counted from where new ones come in. */
  keep: (share: number) => void;
}

/** Lets the rows far from the person go, once they stand still where new ones come in and some came. */
export class FarRows {
  static readonly #restMs = 500;
  //? A flung page glides on with no hand on it, by scroll events that follow one another this closely.
  static readonly #glideMs = 150;
  static readonly #hands = ["wheel", "touchstart", "touchmove", "touchend", "touchcancel"];
  readonly #props: FarRowsProps;
  readonly #left = new AbortController();
  #timer: ReturnType<typeof setTimeout> | undefined;
  #movedAt = Number.NEGATIVE_INFINITY;
  #isHeld = false;

  constructor(props: FarRowsProps) {
    this.#props = props;
    const options = { capture: true, passive: true, signal: this.#left.signal };
    for (const type of FarRows.#hands) document.addEventListener(type, this.#onHand, options);
    document.addEventListener("scroll", this.#onScroll, options);
  }

  ask() {
    this.#timer ??= setTimeout(() => this.#come(), FarRows.#restMs);
  }

  stop() {
    this.#left.abort();
    clearTimeout(this.#timer);
  }

  readonly #onHand = (event: Event) => {
    this.#movedAt = performance.now();
    this.#isHeld = !!(event as TouchEvent).touches?.length;
  };

  readonly #onScroll = () => {
    const now = performance.now();
    if (now - this.#movedAt < FarRows.#glideMs && !this.#standing()) this.#movedAt = now;
    this.ask();
  };

  /** The box that scrolls, if it stands where new rows come in. */
  #standing() {
    const { box, scroll } = this.#props;
    const row = box()?.firstElementChild;
    const scroller = row ? scrollerOf(row) : null;
    if (!scroller) return null;
    const { scrollTop, scrollHeight, clientHeight } = scroller;
    //? Bouncing past its end, as a flung page does on iOS, it is not there yet.
    const isThere = scroll.reverse
      ? isAtEnd(scroller) && scrollTop <= scrollHeight - clientHeight + 1
      : Math.abs(scrollTop) <= 1;
    return isThere ? scroller : null;
  }

  #come() {
    this.#timer = undefined;
    const { scroll, box, hasNews, keep } = this.#props;
    const scroller = hasNews() ? this.#standing() : null;
    if (!scroller) return;
    const isMoving = this.#isHeld || performance.now() - this.#movedAt < FarRows.#restMs;
    //? Words marked from there to here would lose their mark with the row it begins in.
    if (isMoving || scroll.isFetching.current || getSelection()?.type === "Range") return this.ask();
    const below = scroller.scrollHeight - scroller.scrollTop;
    keep(FarRows.#nearShare(scroller, [...(box()?.children ?? [])]));
    if (!scroll.reverse) return;
    requestAnimationFrame(() => {
      scroller.scrollTop = scroller.scrollHeight - below;
    });
  }

  /** How many of `rows` are on screen, or within one more screen of it. */
  static #nearShare(scroller: Element, rows: Element[]) {
    const height = scroller.clientHeight;
    const top = scroller === document.scrollingElement ? 0 : scroller.getBoundingClientRect().top;
    const near = rows.filter((row) => {
      const at = row.getBoundingClientRect();
      return at.bottom > top - height && at.top < top + 2 * height;
    });
    return near.length / rows.length;
  }
}
