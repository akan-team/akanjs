import type { FetchPolicy } from "akanjs/common";

/** The budget a call really has: `untilAnswered` counts only in a page, since a server's render would wait on it. */
export const budgetOf = ({
  untilAnswered,
  timeout,
  retry,
}: Pick<FetchPolicy, "untilAnswered" | "timeout" | "retry">) =>
  untilAnswered && typeof window !== "undefined"
    ? { timeout: false as const, retry: retry || {}, untilAnswered }
    : { timeout, retry };
