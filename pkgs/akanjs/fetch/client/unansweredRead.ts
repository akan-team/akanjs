import { Backoff, hasErrKey, type RetryPolicy } from "akanjs/common";
import { defaultTryTimeoutMs, namedWaitOf, retryWait } from "./retryWait";

//? A server that comes back sends no event as a returning line does, so it is looked for once a minute in the end.
const unreachedWait = { min: 1_000, max: 60_000 };
//? A server goes on with a read whose try was cut, so each one sent to a slow server is work on top of the last.
const lateWait = { min: 10_000, max: 60_000 };
const lateTries = 3;

/** The tries of one `untilAnswered` read: without end for a server out of reach, three for one that answers too late. */
export class UnansweredRead {
  readonly #retry: RetryPolicy;
  readonly #declaredTimeout: number;
  #tries = 0;
  #unreached = 0;
  #late = 0;

  constructor(retry: RetryPolicy, declaredTimeout = 0) {
    this.#retry = retry;
    this.#declaredTimeout = declaredTimeout;
  }

  /** Twice as long after each try that was too late; `null` when the caller named no limit for a try. */
  get tryTimeout(): number | null {
    const { tryTimeout = defaultTryTimeoutMs } = this.#retry;
    return tryTimeout ? Math.max(tryTimeout * 2 ** this.#late, this.#declaredTimeout) : null;
  }

  /** The wait before the next try, or `null` when the caller is to have this error. */
  waitAfter(error: unknown): number | null {
    const { attempts = Number.POSITIVE_INFINITY, jitter = 0.5, ...waits } = this.#retry;
    this.#tries += 1;
    if (this.#tries >= attempts) return null;
    if (hasErrKey(error, ["base.error.gatewayTimeout"])) {
      this.#late += 1;
      return this.#late < lateTries ? Backoff.delay(this.#late, { ...lateWait, jitter }) : null;
    }
    this.#unreached += 1;
    const wait = retryWait(error, this.#unreached, { ...unreachedWait, ...waits, jitter, attempts });
    //? A restarting server names every tab the same wait, which is spread past its end and never cut short.
    return wait === null ? null : Math.max(wait, Math.round(namedWaitOf(error) * (1 + jitter * Math.random())));
  }

  /** The browser says the line is there again, which the next few tries may still be too early for. */
  lineIsBack() {
    this.#unreached = 0;
  }
}
