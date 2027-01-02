import { csrLocation } from "../../client/csrLocation";
import { fragmentIdOf, personScrollEvents } from "../../client/fragment";
import { PageArrival } from "../../client/pageArrival";
import { keepRecent } from "../../common/keepRecent";

const RESTORE_WINDOW_MS = 2000;
const FRAGMENT_WAIT_MS = 10_000;
const PERSIST_DELAY_MS = 200;
//? No browser goes back further: Chrome and Firefox keep 50 entries of a tab, WebKit 100.
const KEPT_POSITIONS = 100;

export interface ScrollRequest {
  scrollY: number;
  hash?: string;
  staysInPlace?: boolean;
  /** The end of a page that is still arriving. */
  streamed?: PromiseLike<void>;
}

interface AkanEntryState {
  key?: unknown;
  idx?: unknown;
  scrollY?: unknown;
}

// The browser restores after `popstate`, so an engine that kept a stale offset for a pushed entry (WebKit saves none
// once the page has loaded) or skips the step after a user scroll leaves a shorter page clamped to its bottom.
export class RscScrollRestoration {
  #positions = new Map<string, number>();
  #key: string;
  #idx: number;
  #shownIdx: number;
  #isReturning: boolean = false;
  #manual: boolean = false;
  #persistTimer: ReturnType<typeof setTimeout> | null = null;
  #cancelPending: (() => void) | null = null;

  constructor() {
    const entry = RscScrollRestoration.#entryOf(window.history.state);
    this.#key = entry.key ?? RscScrollRestoration.#mintKey();
    this.#idx = entry.idx ?? 0;
    this.#shownIdx = this.#idx;
    PageArrival.watch(window.location.pathname);
    //? The browser restores no manual entry, so a reload or a document load back into one reads the offset from its state.
    window.addEventListener("scroll", () => this.#schedulePersist(), { passive: true });
    window.addEventListener("pagehide", () => {
      if (this.#persistTimer) this.#persist();
    });
  }

  //? `router.canGoBack()` reads the index off the entry, so a push records one step past the entry it leaves.
  pushEntry(): { key: string; idx: number } {
    this.#settle();
    PageArrival.leave(this.#key);
    this.#manual = true;
    window.history.scrollRestoration = "manual";
    keepRecent(this.#positions, this.#key, window.scrollY, KEPT_POSITIONS);
    this.#persist();
    this.#key = RscScrollRestoration.#mintKey();
    this.#idx = this.#liveIdx() + 1;
    return { key: this.#key, idx: this.#idx };
  }

  replaceEntry(): { key: string; idx: number; scrollY?: number } {
    const { scrollY } = RscScrollRestoration.#entryOf(window.history.state);
    this.#idx = this.#liveIdx();
    PageArrival.leave();
    return { key: this.#key, idx: this.#idx, ...(scrollY === undefined ? {} : { scrollY }) };
  }

  get entryIdx() {
    return this.#liveIdx();
  }

  /** Whether the address is on its way back to the page on screen. */
  get isReturning() {
    return this.#isReturning;
  }

  /** A move drew the page of the entry it wrote. */
  arrived() {
    PageArrival.arrive(window.location.pathname, this.#key);
    PageArrival.say();
  }

  /** The page on screen is the one of the entry at `idx`. */
  shownAt(idx = this.#liveIdx()) {
    this.#shownIdx = idx;
    this.#isReturning = false;
  }

  /** Takes the address back to the page still on screen, after a move whose page did not come; `false` once there. */
  returnToShown(): boolean {
    const steps = this.#shownIdx - this.#liveIdx();
    //? An index another script wrote may lead to a third entry, whose page does not come either.
    const isGoing = !!steps && !this.#isReturning;
    this.#isReturning = isGoing;
    if (!isGoing) return false;
    csrLocation.go(steps);
    return true;
  }

  offsetOf(state: unknown): number | undefined {
    const { key, scrollY } = RscScrollRestoration.#entryOf(state);
    return key ? (this.#positions.get(key) ?? scrollY) : undefined;
  }

  traverseTo(state: unknown): number | undefined {
    this.#settle();
    PageArrival.leave(this.#key);
    keepRecent(this.#positions, this.#key, window.scrollY, KEPT_POSITIONS);
    const entry = RscScrollRestoration.#entryOf(state);
    if (entry.key) {
      this.#key = entry.key;
      this.#idx = entry.idx ?? 0;
      return this.offsetOf(state);
    }
    //? A fragment link pushes an entry with no state, one step past the entry it left, and the entry a document opened
    //? on holds only the index the router stamped; keyed now, a later move back to either restores.
    this.#key = RscScrollRestoration.#mintKey();
    this.#idx = entry.idx ?? this.#idx + 1;
    RscScrollRestoration.#writeEntry({ key: this.#key, idx: this.#idx });
    return undefined;
  }

  /** Holds the offset as the page grows; a document that is still arriving passes `streamed`, its end. */
  scrollTo(scrollY: number, streamed?: PromiseLike<void>) {
    this.#cancelPending?.();
    window.scrollTo(0, scrollY);
    if (scrollY === 0 || typeof ResizeObserver === "undefined") return;
    //? Images and streamed sections size themselves after the commit, and scroll anchoring would carry the offset along.
    const observer = new ResizeObserver(() => {
      if (Math.abs(window.scrollY - scrollY) > 1) window.scrollTo(0, scrollY);
    });
    observer.observe(document.body);
    this.#holdWhile(observer, RESTORE_WINDOW_MS, streamed);
  }

  /** Leaves the page where the browser keeps it, by the offset or by the paragraph on screen, and takes one that was cut
   * off at its end, as a loading view is, back there as it grows. */
  stayAt(scrollY: number, streamed?: PromiseLike<void>) {
    this.#cancelPending?.();
    if (typeof ResizeObserver === "undefined") return;
    let isCutOff = false;
    const observer = new ResizeObserver(() => {
      if (isCutOff) return window.scrollTo(0, scrollY);
      const { scrollHeight, clientHeight } = document.documentElement;
      //? Chrome on Android leaves `clientHeight` as it is while its address bar is away, and the page then ends sooner.
      const end = scrollHeight - Math.max(clientHeight, window.innerHeight);
      isCutOff = end < scrollY && window.scrollY >= end - 1;
      if (!isCutOff) cancel();
    });
    observer.observe(document.body);
    const cancel = this.#holdWhile(observer, RESTORE_WINDOW_MS, streamed);
  }

  //? The browser looks for a fragment's target only while the document loads, so one that a `.loading()` boundary or a
  //? navigation brings in later is scrolled to when it appears; React parks a segment it has not revealed in `[hidden]`.
  scrollToHash(hash: string, fallbackScrollY = 0, streamed?: PromiseLike<void>) {
    this.#cancelPending?.();
    const id = fragmentIdOf(hash);
    const shownTarget = () => {
      const target = id ? document.getElementById(id) : null;
      return target?.closest("[hidden]") ? null : target;
    };
    const target = shownTarget();
    if (target) {
      target.scrollIntoView();
      return;
    }
    window.scrollTo(0, fallbackScrollY);
    if (!id || typeof MutationObserver === "undefined") return;
    const observer = new MutationObserver(() => {
      const appeared = shownTarget();
      if (!appeared) return;
      cancel();
      appeared.scrollIntoView();
    });
    observer.observe(document.documentElement, { childList: true, subtree: true });
    const cancel = this.#holdWhile(observer, FRAGMENT_WAIT_MS, streamed);
  }

  restoreDocumentLoad(streamed?: PromiseLike<void>) {
    if (window.history.scrollRestoration === "manual") {
      this.#manual = true;
      const { scrollY } = RscScrollRestoration.#entryOf(window.history.state);
      if (scrollY !== undefined) {
        this.scrollTo(scrollY, streamed);
        return;
      }
    }
    //? A reload or history visit keeps its restored offset; off the top, the target is reached or the visitor scrolled.
    if (window.location.hash && window.scrollY === 0 && !RscScrollRestoration.#isRevisit())
      this.scrollToHash(window.location.hash, 0, streamed);
  }

  static #isRevisit(): boolean {
    const [entry] = (performance.getEntriesByType?.("navigation") ?? []) as PerformanceNavigationTiming[];
    return entry?.type === "reload" || entry?.type === "back_forward";
  }

  #holdWhile(observer: { disconnect: () => void }, windowMs: number, streamed?: PromiseLike<void>): () => void {
    let timer: ReturnType<typeof setTimeout> | undefined;
    let isHeld = true;
    const cancel = () => {
      isHeld = false;
      observer.disconnect();
      clearTimeout(timer);
      for (const type of personScrollEvents) window.removeEventListener(type, cancel, true);
      if (this.#cancelPending === cancel) this.#cancelPending = null;
    };
    const countDown = () => {
      if (isHeld) timer = setTimeout(cancel, windowMs);
    };
    if (streamed) void streamed.then(countDown, countDown);
    else countDown();
    for (const type of personScrollEvents) window.addEventListener(type, cancel, { capture: true, passive: true });
    this.#cancelPending = cancel;
    return cancel;
  }

  #schedulePersist() {
    if (!this.#manual) return;
    if (this.#persistTimer) clearTimeout(this.#persistTimer);
    this.#persistTimer = setTimeout(() => this.#persist(), PERSIST_DELAY_MS);
  }

  #persist() {
    if (this.#persistTimer) clearTimeout(this.#persistTimer);
    this.#persistTimer = null;
    RscScrollRestoration.#writeEntry({ key: this.#key, scrollY: window.scrollY });
  }

  #liveIdx(): number {
    return RscScrollRestoration.#entryOf(window.history.state).idx ?? this.#idx;
  }

  #settle() {
    this.#cancelPending?.();
    if (this.#persistTimer) clearTimeout(this.#persistTimer);
    this.#persistTimer = null;
  }

  static #entryOf(state: unknown): { key?: string; idx?: number; scrollY?: number } {
    const entry = (state as { __akanRouter?: AkanEntryState } | null)?.__akanRouter;
    return {
      key: typeof entry?.key === "string" ? entry.key : undefined,
      idx: Number.isInteger(entry?.idx) ? (entry?.idx as number) : undefined,
      scrollY: typeof entry?.scrollY === "number" && Number.isFinite(entry.scrollY) ? entry.scrollY : undefined,
    };
  }

  static #writeEntry(fields: AkanEntryState) {
    const state = (window.history.state ?? {}) as { __akanRouter?: object };
    window.history.replaceState({ ...state, __akanRouter: { ...state.__akanRouter, ...fields } }, "");
  }

  static #mintKey() {
    return `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`;
  }
}
