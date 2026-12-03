import type { FetchPolicy } from "akanjs/common";
import { RenderScope } from "../renderScope";
import { claimRequestQuery, getRequestStore } from "../requestStorage";
import { StaleReads } from "../staleReads";

interface InflightQuery {
  value: Promise<unknown>;
  controller: AbortController;
  waiters: number;
}

interface RecentRead {
  value: unknown;
  at: number;
}

export class InflightQueries {
  static readonly #keptReads = 200;
  readonly #entries = new Map<string, InflightQuery>();
  readonly #recent = new Map<string, RecentRead>();
  //? Moves whenever the answers held may no longer hold, so one that lands afterwards is not kept.
  #generation = 0;
  #renderReuseMs = 0;
  readonly #copy: (value: unknown) => unknown;

  constructor(copy: (value: unknown) => unknown) {
    this.#copy = copy;
    StaleReads.subscribe(() => this.#dropRecent());
  }

  //? A joiner's copy is taken as the answer lands, before the caller that started it can change what it was handed.
  /**
   * How long a query a page's render starts is answered again without a request, in a browser or a native app: its
   * layouts' reads when the next page draws the same layouts. Only a query the render starts before its first `await`
   * counts; `FetchPolicy.reuseMs` names any other.
   */
  setRenderReuse(reuseMs: number) {
    this.#renderReuseMs = Math.max(0, reuseMs);
  }

  //? A server render shares a query within its request and a server call outside one always asks; only a browser
  //? shares what is in flight and may answer from what it was told.
  claimQuery(
    key: string,
    request: (signal?: AbortSignal) => Promise<unknown>,
    option?: Pick<FetchPolicy, "signal" | "reuseMs">,
  ) {
    if (getRequestStore()) return claimRequestQuery(key, () => request());
    if (typeof window === "undefined") return { value: request(option?.signal), owned: true };
    const reuseMs = option?.reuseMs ?? (RenderScope.active() ? this.#renderReuseMs : 0);
    return { value: this.claim(key, request, option?.signal, reuseMs), owned: true };
  }

  //? `reuseMs` answers from what the same query was told that recently, a copy each time, and keeps this call's answer
  //? for the next: only a caller that asked for it, since keeping costs a copy of every answer.
  claim<T>(key: string, start: (signal: AbortSignal) => Promise<T>, signal?: AbortSignal, reuseMs = 0) {
    if (signal?.aborted) return Promise.reject(signal.reason) as Promise<T>;
    if (reuseMs > 0) {
      const recent = this.#recent.get(key);
      if (recent && Date.now() - recent.at < reuseMs) return Promise.resolve(this.#copy(recent.value)) as Promise<T>;
    }
    const existing = this.#entries.get(key);
    const entry = existing ?? this.#start(key, start, reuseMs > 0);
    entry.waiters += 1;
    const value = existing ? entry.value.then(this.#copy) : entry.value;
    return this.#follow(key, entry, value, signal) as Promise<T>;
  }

  detach() {
    this.#entries.clear();
    this.#dropRecent();
  }

  //? A query sent before a write or a credential change may answer what no longer holds, so later calls send their own.
  forget() {
    this.detach();
    StaleReads.mark();
  }

  async writing<T>(write: () => Promise<T>, keepsReads?: boolean): Promise<T> {
    if (keepsReads) return await write();
    this.forget();
    try {
      return await write();
    } finally {
      this.forget();
    }
  }

  #dropRecent() {
    this.#generation += 1;
    this.#recent.clear();
  }

  #keep(key: string, value: unknown) {
    this.#recent.delete(key);
    this.#recent.set(key, { value: this.#copy(value), at: Date.now() });
    for (const oldest of this.#recent.keys()) {
      if (this.#recent.size <= InflightQueries.#keptReads) break;
      this.#recent.delete(oldest);
    }
  }

  #start(key: string, start: (signal: AbortSignal) => Promise<unknown>, keeps = false): InflightQuery {
    const controller = new AbortController();
    const settle = () => {
      if (this.#entries.get(key) === entry) this.#entries.delete(key);
    };
    const generation = this.#generation;
    const started = keeps
      ? start(controller.signal).then((value) => {
          if (generation === this.#generation) this.#keep(key, value);
          return value;
        })
      : start(controller.signal);
    const entry: InflightQuery = { value: started.finally(settle), controller, waiters: 0 };
    //? Every waiter may leave before it settles, and the abort that follows would otherwise go unhandled.
    void entry.value.catch(() => undefined);
    this.#entries.set(key, entry);
    return entry;
  }

  #follow(key: string, entry: InflightQuery, value: Promise<unknown>, signal?: AbortSignal) {
    if (!signal) return value;
    return new Promise<unknown>((resolve, reject) => {
      const leave = () => {
        reject(signal.reason);
        entry.waiters -= 1;
        if (entry.waiters > 0) return;
        if (this.#entries.get(key) === entry) this.#entries.delete(key);
        entry.controller.abort(signal.reason);
      };
      signal.addEventListener("abort", leave, { once: true });
      value.then(resolve, reject).finally(() => signal.removeEventListener("abort", leave));
    });
  }
}
