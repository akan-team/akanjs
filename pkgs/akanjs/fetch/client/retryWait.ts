import { Backoff, type RetryPolicy } from "akanjs/common";
import type { RestoredError } from "./remoteError";

export const defaultAttempts = 4;
export const defaultTryTimeoutMs = 15_000;

//* What a later try can change: no answer, a restart, a slow upstream, a rate limit, or the same key still running.
const retryableKeys = new Set([
  "base.error.serverUnreachable",
  "base.error.serverUnavailable",
  "base.error.gatewayTimeout",
  "base.error.tooManyRequests",
  "base.error.idempotencyInFlight",
]);

/** The milliseconds the server asked to be left alone for, or 0. */
export const namedWaitOf = (error: unknown): number => {
  const seconds = ((error as RestoredError | undefined)?.data as { seconds?: unknown } | undefined)?.seconds;
  return typeof seconds === "number" && seconds > 0 ? seconds * 1000 : 0;
};

/** The wait before the next try, or `null` when this error is final or the tries are spent. */
export const retryWait = (
  error: unknown,
  attempt: number,
  { attempts = defaultAttempts, ...backoff }: RetryPolicy,
): number | null => {
  if (attempt >= attempts || !retryableKeys.has((error as RestoredError | undefined)?.error ?? "")) return null;
  return Math.max(Backoff.delay(attempt, { ...backoff, min: backoff.min ?? 500 }), namedWaitOf(error));
};
