import type { FetchPolicy, RetryPolicy } from "akanjs/common";
import { getRequestStore } from "../requestStorage";

export interface LimitRetry extends RetryPolicy {
  /** `false` hands a 429 to the caller at once, who waits it out to ask for all that is due by then. */
  whenLimited?: false;
}

/** What `untilAnswered` becomes in a page: `HttpClient` gives a call that carries it the tries of `unansweredRead`. */
export interface UnansweredRetry extends LimitRetry {
  untilAnswered: true;
}

type NamedBudget = Pick<FetchPolicy, "untilAnswered" | "timeout" | "retry">;

/** The budget a call really has: `untilAnswered` has no end only in a page, and a render, whose visitor waits, asks once. */
export const budgetOf = ({ untilAnswered, timeout, retry }: NamedBudget, clientRetry: RetryPolicy | false) => {
  if (!untilAnswered) return { timeout, retry };
  if (typeof window === "undefined")
    return { timeout, retry: retry ?? (clientRetry || (!getRequestStore() && { attempts: 6 })) };
  const unanswered: UnansweredRetry = { ...(retry || {}), untilAnswered };
  return { timeout: false as const, retry: unanswered };
};
