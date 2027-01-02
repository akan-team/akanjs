import { Backoff, type BackoffPolicy } from "./backoff";
import { timerMs } from "./timerMs";

/** Runs what a failed line left undone: after a growing wait, and at once when the line is back or the tab is shown. */
export class LineReturn {
  #attempts = 0;
  #cancel: (() => void) | null = null;
  readonly #run: () => void;
  readonly #backoff: BackoffPolicy;
  readonly #timedAttempts: number;

  /** After `timedAttempts` failures in a row only the line's return or the tab's asks again. */
  constructor(run: () => void, { timedAttempts = 10, ...backoff }: BackoffPolicy & { timedAttempts?: number } = {}) {
    this.#run = run;
    this.#backoff = backoff;
    this.#timedAttempts = timedAttempts;
  }

  get owed() {
    return this.#cancel !== null;
  }

  owe() {
    this.hold();
    this.#attempts += 1;
    const ms = this.#attempts > this.#timedAttempts ? null : Backoff.delay(this.#attempts, this.#backoff);
    this.#cancel = LineReturn.after(ms, (isBack) => {
      this.#cancel = null;
      if (isBack) this.#attempts = 0;
      this.#run();
    });
  }

  /** Calls the wait off and keeps its count, as what is owed is being tried. */
  hold() {
    this.#cancel?.();
    this.#cancel = null;
  }

  settle() {
    this.hold();
    this.#attempts = 0;
  }

  /** Calls `run` once, `isBack` when an event of the browser's came before the wait was over; answers what calls it off. */
  static after(ms: number | null, run: (isBack: boolean) => void): () => void {
    const hasEvents = typeof window !== "undefined" && typeof document !== "undefined";
    const end = (isBack: boolean) => {
      cancel();
      run(isBack);
    };
    const timer = ms === null ? undefined : setTimeout(() => end(false), timerMs(ms));
    const onOnline = () => end(true);
    const onShown = () => {
      if (document.visibilityState === "visible") end(true);
    };
    const cancel = () => {
      clearTimeout(timer);
      if (!hasEvents) return;
      window.removeEventListener("online", onOnline);
      document.removeEventListener("visibilitychange", onShown);
    };
    if (hasEvents) {
      window.addEventListener("online", onOnline);
      document.addEventListener("visibilitychange", onShown);
    }
    return cancel;
  }
}
