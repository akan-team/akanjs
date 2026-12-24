import { hasErrKey, type RetryPolicy } from "akanjs/common";
import { DEFAULT_TRY_TIMEOUT_MS } from "./requestScope";

type RetryWait = (error: unknown, attempt: number, retry: RetryPolicy) => number | null;

const lateTries = 3;
const lateWaitMs = 10_000;

/** The tries of one `untilAnswered` read: without end for a server out of reach, three for one that answers too late. */
export const unansweredRead = (named: RetryPolicy, retryWait: RetryWait, declaredTimeout = 0) => {
  //? A server that comes back sends no event as a returning line does, so it is looked for once a minute in the end.
  const retry = { attempts: Number.POSITIVE_INFINITY, min: 1_000, max: 40_000, ...named, jitter: 0 };
  const { tryTimeout = DEFAULT_TRY_TIMEOUT_MS, attempts } = retry;
  //? Past the wait and never short of it: a restarting server names every tab the same one.
  const spread = (ms: number) => ms * (1 + (named.jitter ?? 0.5) * Math.random());
  let unreached = 0;
  let late = 0;
  return {
    /** Twice as long after each try that was too late; `null` when the caller named no limit for a try. */
    tryTimeout: () => (tryTimeout ? Math.max(tryTimeout * 2 ** late, declaredTimeout) : null),
    /** The wait before the next try, or `null` when the caller is to have this error. */
    waitAfter: (error: unknown, attempt: number): number | null => {
      if (attempt >= attempts) return null;
      //? A server goes on with a read whose try was cut, so each one sent to a slow server is work on top of the last.
      if (hasErrKey(error, ["base.error.gatewayTimeout"])) return ++late < lateTries ? spread(lateWaitMs * late) : null;
      const wait = retryWait(error, ++unreached, retry);
      return wait && spread(wait);
    },
    /** The browser says the line is there again, which the next few tries may still be too early for. */
    lineIsBack: () => {
      unreached = 0;
    },
  };
};
