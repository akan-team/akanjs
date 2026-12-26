import { type RateCounter, RateLimiter } from "akanjs/service";

export type McpSharedCounter = RateCounter;

export interface McpRateLimitOption {
  /** Per caller per window; `0` turns the counter off. */
  calls?: number;
  windowMs?: number;
  /** Per caller at once; `0` turns the cap off. */
  concurrent?: number;
}

export type McpRateLimitVerdict =
  | { ok: true; release: () => void }
  | { ok: false; reason: "calls" | "concurrent" | "running"; retryAfterMs: number };

// In-flight stays per process even with the app's cache: a crashed process never returns its slot.
export class McpRateLimiter {
  static readonly defaults = { calls: 120, windowMs: 60_000, concurrent: 8 } as const;
  /** Handlers one caller may have running, as a multiple of `concurrent`: those whose client hung up count here alone. */
  static readonly runningFactor = 4;
  //? No handler can be stopped from outside, so one that never ends must stop counting, or it shuts its caller out.
  static readonly abandonedMs = 5 * 60_000;

  readonly calls: number;
  readonly windowMs: number;
  readonly concurrent: number;
  readonly running: number;
  readonly #limiter: RateLimiter;
  readonly #inFlight = new Map<string, number>();
  readonly #abandoned = new Map<string, number>();

  constructor(
    {
      calls = McpRateLimiter.defaults.calls,
      windowMs = McpRateLimiter.defaults.windowMs,
      concurrent = McpRateLimiter.defaults.concurrent,
    }: McpRateLimitOption = {},
    shared: McpSharedCounter | null = null,
  ) {
    this.calls = Math.max(0, Math.floor(calls));
    this.windowMs = Math.max(1, Math.floor(windowMs));
    this.concurrent = Math.max(0, Math.floor(concurrent));
    this.running = this.concurrent * McpRateLimiter.runningFactor;
    this.#limiter = new RateLimiter(shared, { topic: "mcpRate" });
  }

  /** `client` aborts when the caller hangs up: the place is free again then, while the handler still counts as running. */
  async acquire(key: string, now = Date.now(), client?: AbortSignal): Promise<McpRateLimitVerdict> {
    const held = this.#inFlight.get(key) ?? 0;
    if (this.concurrent && held >= this.concurrent) return { ok: false, reason: "concurrent", retryAfterMs: 1_000 };
    if (this.concurrent && held + (this.#abandoned.get(key) ?? 0) >= this.running)
      return { ok: false, reason: "running", retryAfterMs: 10_000 };
    // Held before the count is awaited, so calls arriving together cannot all pass the in-flight check.
    const release = this.#hold(key, client);
    if (!this.calls) return { ok: true, release };
    const verdict = await this.#limiter.consume(key, { calls: this.calls, windowMs: this.windowMs }, now);
    if (verdict.ok) return { ok: true, release };
    release();
    return { ok: false, reason: "calls", retryAfterMs: verdict.retryAfterMs };
  }

  #hold(key: string, client: AbortSignal | undefined): () => void {
    let end = McpRateLimiter.#count(this.#inFlight, key);
    const abandon = () => {
      end();
      const stop = McpRateLimiter.#count(this.#abandoned, key);
      const timer = setTimeout(stop, McpRateLimiter.abandonedMs);
      timer.unref?.();
      end = () => {
        clearTimeout(timer);
        stop();
      };
    };
    if (client?.aborted) abandon();
    else client?.addEventListener("abort", abandon, { once: true });
    return () => {
      client?.removeEventListener("abort", abandon);
      end();
    };
  }

  /** Adds one and returns what takes that one away, once however often it is called. */
  static #count(counts: Map<string, number>, key: string): () => void {
    counts.set(key, (counts.get(key) ?? 0) + 1);
    let counted = true;
    return () => {
      if (!counted) return;
      counted = false;
      const left = (counts.get(key) ?? 1) - 1;
      if (left > 0) counts.set(key, left);
      else counts.delete(key);
    };
  }

  describe() {
    const shared = this.#limiter.isShared;
    const window = this.calls
      ? `${this.calls} calls / ${Math.round(this.windowMs / 1000)}s${shared ? " across instances" : ""}`
      : "unlimited calls";
    const inFlight = this.concurrent
      ? `${this.concurrent} in flight${shared ? " per instance" : ""}`
      : "unlimited in flight";
    return `${window}, ${inFlight}, per caller`;
  }
}
