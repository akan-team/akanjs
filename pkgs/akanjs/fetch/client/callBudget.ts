import type { FetchPolicy, RetryPolicy } from "akanjs/common";

//? Eight seconds at most between two tries: a server that comes back sends no event as a returning line does.
const untilAnsweredRetry: RetryPolicy = { attempts: Number.POSITIVE_INFINITY, min: 1_000, max: 8_000 };

/** The budget a call really has: `untilAnswered` counts only in a page, since a server's render would wait on it. */
export const budgetOf = ({
  untilAnswered,
  timeout,
  retry,
}: Pick<FetchPolicy, "untilAnswered" | "timeout" | "retry">) =>
  untilAnswered && typeof window !== "undefined"
    ? { timeout: false as const, retry: { ...untilAnsweredRetry, ...(retry || {}) } }
    : { timeout, retry };
