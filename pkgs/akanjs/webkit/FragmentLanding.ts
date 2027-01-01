import type { Location } from "akanjs/client";
import { fragmentIdOf, personScrollEvents } from "../client/fragment";
import { CsrPageReadiness } from "./csrPageReadiness";

const sectionHoldMs = 10_000;
//* Shorter: a page that stands at its top may be read from there by now, by somebody who touches nothing.
const placeHoldMs = 4_000;

/**
 * Takes a page opened at `#section` there, as soon as the section is drawn, and keeps it there while late parts above it
 * come in: until somebody scrolls, or for ten seconds once the page itself is drawn. A page of this build scrolls in a
 * box that is drawn after the document has loaded, where a browser no longer looks for a fragment. A page read again at
 * the place it was left at is taken there in the same way, until it is long enough to be there, or for four seconds.
 */
export class FragmentLanding {
  static #held: FragmentLanding | null = null;

  static start(location: Location, scrollerOf: () => HTMLElement | null, top: number | null = null) {
    FragmentLanding.end();
    const scroller = scrollerOf();
    if (top === null) scroller?.scrollTo({ top: 0, behavior: "instant" });
    const held = new FragmentLanding(location, scrollerOf, top);
    FragmentLanding.#held = held;
    held.#land();
    if (top === null || !location.entryId || FragmentLanding.#held !== held) return;
    held.#unwatch = CsrPageReadiness.onceDrawn(location.entryId, () => held.#follow());
  }

  /** Whether the page is on its way to the place it was left at, which is then not where it stands. */
  static isShort({ entryId }: Location): boolean {
    const held = FragmentLanding.#held;
    return !!held && held.#top !== null && held.#location.entryId === entryId;
  }

  static end() {
    const held = FragmentLanding.#held;
    FragmentLanding.#held = null;
    if (held) held.#end();
  }

  /** Scrolls to the section once, where it is drawn already; `false` where it is not. */
  static scrollTo(scroller: HTMLElement, hash: string): boolean {
    const section = FragmentLanding.#sectionIn(scroller, fragmentIdOf(hash));
    if (!section) return false;
    const gap = FragmentLanding.#gapOf(scroller, section);
    if (Math.abs(gap) > 1) scroller.scrollTo({ top: scroller.scrollTop + gap, behavior: "instant" });
    return true;
  }

  readonly #location: Location;
  readonly #scrollerOf: () => HTMLElement | null;
  readonly #top: number | null;
  readonly #mutations = new MutationObserver(() => this.#follow());
  readonly #sizes = new ResizeObserver(() => this.#follow());
  readonly #watched = new WeakSet<Element>();
  #landed: { gap: number; height: number } | null = null;
  #timer: ReturnType<typeof setTimeout>;
  #unwatch: () => void = () => undefined;

  private constructor(location: Location, scrollerOf: () => HTMLElement | null, top: number | null) {
    this.#location = location;
    this.#scrollerOf = scrollerOf;
    this.#top = top;
    this.#timer = setTimeout(this.#endOnceDrawn, this.#holdMs);
    this.#mutations.observe(document.body, { childList: true, subtree: true });
    window.addEventListener("scroll", this.#hearScroll, true);
    for (const type of personScrollEvents)
      window.addEventListener(type, FragmentLanding.end, { capture: true, passive: true });
  }

  get #holdMs() {
    return this.#top === null ? sectionHoldMs : placeHoldMs;
  }

  #land() {
    const scroller = this.#scrollerOf();
    if (!scroller) return;
    for (const part of scroller.children) {
      //? Observed again, an element is reported again, which would land once a frame for good.
      if (this.#watched.has(part)) continue;
      this.#watched.add(part);
      this.#sizes.observe(part);
    }
    if (this.#top !== null) this.#scrollBack(scroller, this.#top);
    else if (FragmentLanding.scrollTo(scroller, this.#location.hash)) this.#landed = this.#placeIn(scroller);
  }

  #follow() {
    if (this.#isMovedOn()) FragmentLanding.end();
    else this.#land();
  }

  //? A chat goes to its end as its rows are drawn, before its page is heard to scroll. A page that grew shorter stands
  //? at its own end.
  #isMovedOn() {
    const scroller = this.#scrollerOf();
    if (this.#top === null || !this.#landed || !scroller || !CsrPageReadiness.isOnScreen(this.#location)) return false;
    const { scrollTop, scrollHeight, clientHeight } = scroller;
    const isAtEnd = scrollTop >= scrollHeight - clientHeight - 1;
    return scrollTop > this.#landed.gap + 1 || (scrollTop < this.#landed.gap - 1 && !isAtEnd);
  }

  #scrollBack(scroller: HTMLElement, top: number) {
    scroller.scrollTo({ top, behavior: "instant" });
    this.#landed = this.#placeIn(scroller);
    if (Math.abs(scroller.scrollTop - top) <= 1 && CsrPageReadiness.isOnScreen(this.#location)) FragmentLanding.end();
  }

  #placeIn(scroller: HTMLElement) {
    if (this.#top !== null) return { gap: scroller.scrollTop, height: scroller.scrollHeight };
    const section = FragmentLanding.#sectionIn(scroller, fragmentIdOf(this.#location.hash));
    return section ? { gap: FragmentLanding.#gapOf(scroller, section), height: scroller.scrollHeight } : null;
  }

  //? A screen reader, the browser's search and the app itself scroll with none of the events above. A part that grew
  //? above the section moves the page too, with another height.
  readonly #hearScroll = ({ target }: Event) => {
    const scroller = this.#scrollerOf();
    if (!scroller || target !== scroller) return;
    if (this.#top !== null) {
      if (this.#isMovedOn()) FragmentLanding.end();
      return;
    }
    const now = this.#landed ? this.#placeIn(scroller) : null;
    const isOwn = this.#landed
      ? !now || now.height !== this.#landed.height || Math.abs(now.gap - this.#landed.gap) <= 1
      : scroller.scrollTop === 0;
    if (!isOwn) FragmentLanding.end();
  };

  readonly #endOnceDrawn = () => {
    if (CsrPageReadiness.isSettled(this.#location)) FragmentLanding.end();
    else this.#timer = setTimeout(this.#endOnceDrawn, this.#holdMs);
  };

  #end() {
    clearTimeout(this.#timer);
    this.#unwatch();
    this.#mutations.disconnect();
    this.#sizes.disconnect();
    window.removeEventListener("scroll", this.#hearScroll, true);
    for (const type of personScrollEvents) window.removeEventListener(type, FragmentLanding.end, true);
  }

  //? Pages a kept layout holds for later, or slides out, have boxes of their own and may use the same id.
  static #sectionIn(scroller: HTMLElement, id: string): HTMLElement | null {
    if (!id) return null;
    const named = [...scroller.querySelectorAll<HTMLElement>(`[id="${CSS.escape(id)}"]`)];
    return (
      named.find((section) => {
        const page = section.closest<HTMLElement>("[data-akan-kept-page]");
        return section.getClientRects().length > 0 && (page?.dataset.akanKeptPage ?? "current") === "current";
      }) ?? null
    );
  }

  static #gapOf(scroller: HTMLElement, section: HTMLElement): number {
    const margin = Number.parseFloat(getComputedStyle(section).scrollMarginTop) || 0;
    return section.getBoundingClientRect().top - scroller.getBoundingClientRect().top - scroller.clientTop - margin;
  }
}
