import { Backoff } from "akanjs/common";

interface LiveRereadTarget {
  /** Reads the list again, and answers for its own failure. */
  read: () => Promise<void>;
  /** When the load that brought the rows on screen began. */
  readAt: () => number;
  /** A load of the list is on its way, which another one would cut off. */
  isLoading: () => boolean;
}

/** Reads a live list again for events that do not tell where their row goes: one read for all that come before it. */
export class LiveReread {
  static readonly #quietMs = 500;
  static readonly #heldMs = 10_000;
  static readonly #msPerViewer = 10;
  static readonly #handEvents = ["scroll", "keydown", "input", "pointermove", "dragover"];
  readonly #target: LiveRereadTarget;
  readonly #left = new AbortController();
  #askedAt = 0;
  /** How many the last event was told to, which a read that follows a slow one is spread over too. */
  #viewers = 1;
  #movedAt = 0;
  #dueAt = 0;
  #attempts = 0;
  #ceiling = 0;
  #endedAt = 0;
  #isReading = false;
  #letGo: (() => void) | null = null;

  constructor(target: LiveRereadTarget) {
    this.#target = target;
  }

  /** Ends the read on its way once nobody watches the list. */
  get signal() {
    return this.#left.signal;
  }

  /** `viewers` were told at once, so each waits up to ten milliseconds per viewer; one's own row does not wait. */
  ask({ viewers = 1, isOwn = false }: { viewers?: number; isOwn?: boolean } = {}) {
    this.#askedAt = Date.now();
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
    if (Date.now() - this.#endedAt > 2 * this.#ceiling) this.#attempts = 0;
    this.#attempts += 1;
    const crowdMs = Math.min(this.#viewers * LiveReread.#msPerViewer, 60_000);
    const policy = { min: Math.max(1_000, crowdMs), max: Math.max(5_000, crowdMs), jitter: 0.8 };
    this.#ceiling = Backoff.delay(this.#attempts, { ...policy, jitter: 0 });
    const waitMs = Backoff.delay(this.#attempts, policy);
    this.#dueAt = Date.now() + waitMs;
    this.#wait(waitMs);
  }

  #wait(ms: number) {
    this.#letGo?.();
    const onHand = (event: Event) => {
      if (event.type !== "pointermove" || (event as PointerEvent).buttons) this.#movedAt = Date.now();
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
    const now = Date.now();
    if (typeof document !== "undefined" && document.visibilityState === "hidden") return this.#waitUntilShown();
    const isHandOn = now - this.#movedAt < LiveReread.#quietMs && now - this.#dueAt < LiveReread.#heldMs;
    if (isHandOn || this.#target.isLoading()) return this.#wait(LiveReread.#quietMs / 2);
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
    if (this.#target.readAt() >= this.#askedAt) return;
    const startedAt = Date.now();
    this.#isReading = true;
    try {
      await this.#target.read();
    } finally {
      this.#isReading = false;
      this.#endedAt = Date.now();
    }
    const readAt = this.#target.readAt();
    if (!this.signal.aborted && readAt >= startedAt && this.#askedAt > readAt) this.#plan();
  }
}
