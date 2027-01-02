import { AbortSignals } from "akanjs/common";
import type { BaseFilterSortKey } from "akanjs/document";
import { HttpClient } from "akanjs/fetch";
import type { LiveEventPayload } from "akanjs/signal";
import { ReadOrder } from "./ReadOrder";

export interface SliceWindow {
  queryArgs: object[];
  page: number;
  limit: number;
  sort: BaseFilterSortKey;
  insight: boolean;
}

/** Which of a slice's list requests is current: claiming a new one aborts the older, whose answer would be dropped. */
export class SliceRequest {
  #latest = 0;
  #controller: AbortController | null = null;
  /** The window the request in flight asks for, the arguments the store held then, and whether it counts anew. */
  asked: { window: SliceWindow; over: object[]; counts: boolean } | null = null;
  readonly #httpOf: () => HttpClient | undefined;
  readonly rows = new ReadOrder();
  readonly counters = new ReadOrder();
  /** Whether the rows on screen were read later than their count, so one of them may be uncounted. */
  isCountBehind = false;
  /** The last event of each row told of since the request in flight was sent, whose answer may be older than they are. */
  readonly passed = new Map<string, LiveEventPayload>();
  /** The rows that were not where a read would bring them since then, if only for a while. */
  readonly away = new Set<string>();
  /** Whether a first page holds rows past its limit, kept for the next ones that are on their way. */
  isOverfull = false;
  #countOwedAfter = -1;
  #open = 0;

  constructor(httpOf: () => HttpClient | undefined = () => undefined) {
    this.#httpOf = httpOf;
  }

  claim(callerSignal?: AbortSignal, asked?: SliceRequest["asked"]) {
    this.#controller?.abort();
    this.#controller = new AbortController();
    this.#latest += 1;
    this.asked = asked ?? null;
    this.passed.clear();
    this.away.clear();
    const ownSignal = this.#controller.signal;
    const joined = AbortSignals.join([ownSignal, callerSignal]);
    const ticket = this.#latest;
    this.#open = ticket;
    return {
      ticket,
      signal: joined.signal ?? ownSignal,
      dispose: () => {
        joined.dispose();
        if (this.#open === ticket) this.#open = 0;
      },
      //? A caller's timeout fails its load as a query's own deadline does; any other abort ends it with no write.
      endsQuietly: () => ownSignal.aborted || (!!callerSignal?.aborted && !AbortSignals.isTimeout(callerSignal)),
    };
  }

  /** An event moved the count by what only a read can tell. */
  oweCount() {
    this.#countOwedAfter = this.counters.begun;
  }

  get isCountOwed() {
    return !this.counters.hasReadSince(this.#countOwedAfter);
  }

  get isOpen() {
    return this.#open !== 0;
  }

  /** Whether the request in flight asks for the rows behind those on screen, and not for a window in their place. */
  get isLoadingMore() {
    return this.isOpen && !this.asked;
  }

  isCurrent(ticket: number): boolean {
    return ticket === this.#latest;
  }

  endSpent(callerSignal: AbortSignal) {
    if (!AbortSignals.isTimeout(callerSignal)) return;
    throw this.#httpOf()?.abortError(callerSignal) ?? HttpClient.abortErrorOf(callerSignal);
  }
}
