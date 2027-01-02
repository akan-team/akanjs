import { Backoff } from "akanjs/common";
import { askingToken } from "../client/sessionIdentity";
import type { ReadOrder } from "./ReadOrder";

interface LiveRereadPace {
  /** The longest wait while events keep coming, in a room of few. */
  longestMs: number;
  /** In a room of many the wait is this long for each of them. */
  msPerViewer: number;
}

interface LiveRereadTarget {
  /** Reads again, and answers for its own failure. */
  read: () => Promise<void>;
  order: Pick<ReadOrder, "begun" | "hasReadSince">;
  /** A load is on its way, which this one would cut off or which may bring what it would. */
  isLoading: () => boolean;
  /** Asked before each wait; five seconds and ten milliseconds where there is none. */
  paceOf?: () => LiveRereadPace | null;
  /** What is read moves no row, so a hand on the page is not waited for. */
  isStill?: boolean;
  /** When a server that refused the last one takes another, by `performance.now()`. */
  heldUntil?: () => number;
}

/** Reads a live list, or its counters, again for events that do not tell all: one read for all that come before it. */
export class LiveReread {
  static readonly #pace: LiveRereadPace = { longestMs: 5_000, msPerViewer: 10 };
  static readonly #quietMs = 500;
  static readonly #heldMs = 10_000;
  static readonly #longestMs = 60_000;
  static readonly #handEvents = ["scroll", "keydown", "input", "pointermove", "dragover"];
  /** With whose token the page asked as its room was opened. */
  readonly askedAs = askingToken();
  readonly #target: LiveRereadTarget;
  readonly #left = new AbortController();
  /** The reads that had begun by the last event, which none of them is sure to hold. */
  #begunBefore = 0;
  /** How many the last event was told to, which a read that follows a slow one is spread over too. */
  #viewers = 1;
  #movedAt = Number.NEGATIVE_INFINITY;
  #dueAt = 0;
  #attempts = 0;
  #ceiling = 0;
  #endedAt = Number.NEGATIVE_INFINITY;
  #tookMs = 0;
  /** How many had begun before the last read here, so that one since shows whether it brought anything. */
  #lastAfter = -1;
  #isReading = false;
  #letGo: (() => void) | null = null;

  constructor(target: LiveRereadTarget) {
    this.#target = target;
  }

  /** Ends the read on its way once nobody watches the list. */
  get signal() {
    return this.#left.signal;
  }

  /** Waits to read, so what is owed will be read from now on. */
  get isPlanned() {
    return !!this.#letGo;
  }

  /** `viewers` were told at once, so each waits the longer the more they are; one's own row does not wait. */
  ask({ viewers = 1, isOwn = false }: { viewers?: number; isOwn?: boolean } = {}) {
    this.#begunBefore = this.#target.order.begun;
    if (!isOwn) this.#viewers = viewers;
    if (this.signal.aborted || this.#isReading) return;
    if (isOwn && !this.#target.isLoading()) void this.#read();
    else if (!this.#letGo) this.#plan();
  }

  stop() {
    this.#left.abort();
    this.#letGo?.();
  }

  #plan() {
    if (performance.now() - this.#endedAt > 2 * this.#ceiling) this.#attempts = 0;
    this.#attempts += 1;
    const { longestMs, msPerViewer } = this.#target.paceOf?.() ?? LiveReread.#pace;
    const crowdMs = Math.min(this.#viewers * msPerViewer, LiveReread.#longestMs);
    const policy = { min: Math.max(1_000, crowdMs), max: Math.max(longestMs, crowdMs, this.#strainMs()), jitter: 0.8 };
    this.#ceiling = Backoff.delay(this.#attempts, { ...policy, jitter: 0 });
    const waitMs = Backoff.delay(this.#attempts, policy);
    this.#dueAt = performance.now() + waitMs;
    this.#wait(waitMs);
  }

  //? A viewer whose access ended is told of every write until its room closes, and a server short of time is asked by all.
  #strainMs() {
    const hasFailed = !this.#target.order.hasReadSince(this.#lastAfter);
    return hasFailed ? LiveReread.#longestMs : Math.min(4 * this.#tookMs, LiveReread.#longestMs);
  }

  #wait(ms: number) {
    this.#letGo?.();
    const onHand = (event: Event) => {
      if (event.type !== "pointermove" || (event as PointerEvent).buttons) this.#movedAt = performance.now();
    };
    const timer = setTimeout(() => this.#come(), ms);
    const page = typeof document === "undefined" ? null : document;
    for (const type of LiveReread.#handEvents) page?.addEventListener(type, onHand, { capture: true, passive: true });
    this.#letGo = () => {
      this.#letGo = null;
      clearTimeout(timer);
      for (const type of LiveReread.#handEvents) page?.removeEventListener(type, onHand, { capture: true });
    };
  }

  //? Rows that move under a finger or a cursor are pressed by mistake, so a hand on the page is waited for, not for ever.
  #come() {
    const now = performance.now();
    if (typeof document !== "undefined" && document.visibilityState === "hidden") return this.#waitUntilShown();
    const heldMs = (this.#target.heldUntil?.() ?? now) - now;
    if (heldMs > 0) return this.#wait(Math.min(heldMs, LiveReread.#pace.longestMs));
    const isHandOn = now - this.#movedAt < LiveReread.#quietMs && now - this.#dueAt < LiveReread.#heldMs;
    if ((isHandOn && !this.#target.isStill) || this.#target.isLoading()) return this.#wait(LiveReread.#quietMs / 2);
    void this.#read();
  }

  #waitUntilShown() {
    this.#letGo?.();
    const onShown = () => {
      if (document.visibilityState !== "hidden") this.#wait(0);
    };
    document.addEventListener("visibilitychange", onShown);
    this.#letGo = () => {
      this.#letGo = null;
      document.removeEventListener("visibilitychange", onShown);
    };
  }

  async #read() {
    this.#letGo?.();
    const { order, read, isLoading } = this.#target;
    if (order.hasReadSince(this.#begunBefore)) return;
    const startedAt = performance.now();
    this.#lastAfter = order.begun;
    this.#isReading = true;
    try {
      await read();
    } finally {
      this.#isReading = false;
      this.#endedAt = performance.now();
      this.#tookMs = this.#endedAt - startedAt;
    }
    if (this.signal.aborted || order.hasReadSince(this.#begunBefore)) return;
    if (order.hasReadSince(this.#lastAfter)) this.#plan();
    //? Another load cut this one off, and where that one fails no event is told again.
    else if (isLoading()) this.#wait(LiveReread.#quietMs / 2);
  }
}
