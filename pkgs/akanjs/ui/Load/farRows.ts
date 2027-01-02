import { isAtEnd, type ListScroll, scrollerOf } from "../listScroll";

const topOf = (scroller: Element) =>
  scroller === document.scrollingElement ? 0 : scroller.getBoundingClientRect().top;

//* A heading pinned to the top, or one that is not drawn, says nothing of how far the rows beside it were scrolled.
const isScrolled = (row: Element) => {
  const { display, position } = getComputedStyle(row);
  return !["none", "contents"].includes(display) && !["sticky", "fixed", "absolute"].includes(position);
};

interface FarRowsProps {
  scroll: ListScroll;
  /** The element whose children are the rows, maybe beside others. */
  box: () => Element | null;
  hasNews: () => boolean;
  /** How many rows the list holds; drawn as fewer elements, they are in groups, and no share of those is one of them. */
  held: () => number;
  /** Keeps this share of the rows, counted from where new ones come in. */
  keep: (share: number) => void;
}

/** Lets the rows far from the person go, once they stand still where new ones come in, and some came. */
export class FarRows {
  static readonly #restMs = 500;
  //? A flung page glides on with no hand on it, by scroll events that follow one another this closely.
  static readonly #glideMs = 150;
  static readonly #hands = ["wheel", "touchstart", "touchmove", "touchend", "touchcancel"];
  readonly #props: FarRowsProps;
  readonly #left = new AbortController();
  readonly #typed = new Set<Element>();
  #timer: ReturnType<typeof setTimeout> | undefined;
  #movedAt = Number.NEGATIVE_INFINITY;
  #isHeld = false;

  constructor(props: FarRowsProps) {
    this.#props = props;
    const options = { capture: true, passive: true, signal: this.#left.signal };
    for (const type of FarRows.#hands) document.addEventListener(type, this.#onHand, options);
    document.addEventListener("scroll", this.#onScroll, options);
    document.addEventListener("input", this.#onInput, options);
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

  readonly #onInput = ({ target }: Event) => {
    if (this.#props.box()?.contains(target as Element)) this.#typed.add(target as Element);
  };

  /** The box that scrolls, if it stands where new rows come in. */
  #standing() {
    const box = this.#props.box();
    const scroller = box?.firstElementChild ? scrollerOf(box.firstElementChild) : null;
    if (!box || !scroller) return null;
    if (!this.#props.scroll.reverse) {
      const first = [...box.children].find(isScrolled);
      return first && first.getBoundingClientRect().top >= topOf(scroller) - 1 ? scroller : null;
    }
    const { scrollTop, scrollHeight, clientHeight } = scroller;
    //? Bouncing past its end, as a flung page does on iOS, it is not there yet.
    return isAtEnd(scroller) && scrollTop <= scrollHeight - clientHeight + 1 ? scroller : null;
  }

  #come() {
    this.#timer = undefined;
    const { scroll, box, hasNews, held, keep } = this.#props;
    const scroller = hasNews() ? this.#standing() : null;
    if (!scroller) return;
    const isMoving = this.#isHeld || performance.now() - this.#movedAt < FarRows.#restMs;
    //? Words marked from there to here would lose their mark with the row it begins in.
    if (isMoving || scroll.isFetching.current || getSelection()?.type === "Range") return this.ask();
    const rows = [...(box()?.children ?? [])];
    const near = FarRows.#near(scroller, rows);
    if (rows.length < held() || this.#isInUse(rows.filter((row) => !near.has(row)))) return;
    const below = scroller.scrollHeight - scroller.scrollTop;
    keep(near.size / rows.length);
    if (!scroll.reverse) return;
    requestAnimationFrame(() => {
      scroller.scrollTop = scroller.scrollHeight - below;
    });
  }

  /** Whether the focus, a text the person typed or something that plays is in one of `rows`, and would go with it. */
  #isInUse(rows: Element[]) {
    const playing = [...document.querySelectorAll<HTMLMediaElement>("audio, video")].filter(({ paused }) => !paused);
    const typed = [...this.#typed].filter((field) => !!((field as HTMLInputElement).value ?? field.textContent));
    return [document.activeElement, ...typed, ...playing].some((used) => rows.some((row) => row.contains(used)));
  }

  /** Those of `rows` on screen, or within one more screen of it. */
  static #near(scroller: Element, rows: Element[]) {
    const height = scroller.clientHeight;
    const top = topOf(scroller);
    const isNear = (row: Element) => {
      const at = row.getBoundingClientRect();
      return at.bottom > top - height && at.top < top + 2 * height;
    };
    return new Set(rows.filter(isNear));
  }
}
