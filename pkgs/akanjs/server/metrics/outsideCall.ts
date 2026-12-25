import { AbortSignals } from "../../common/abortSignals";
import { hasErrKey } from "../../common/hasErrKey";
import { Logger } from "../../common/Logger";
import { OutsideCalls } from "../../common/OutsideCalls";
import { traceSpan } from "../../signal/trace";
import { metricRegistry } from "./metricRegistry";

const calls = metricRegistry.counter(
  "akan_outside_calls_total",
  "Calls to outside services by how they ended: ok, failed, timeout or cancelled.",
  ["service", "outcome"],
);
const durations = metricRegistry.histogram(
  "akan_outside_call_duration_seconds",
  "Time a call to an outside service took to answer or fail.",
  ["service"],
  [0.01, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10, 20, 30, 60],
);

export type OutsideOutcome = "ok" | "failed" | "timeout" | "cancelled";

export interface OutsideCallOptions<T> {
  /** For a client that gives a failure back instead of throwing it. Without it every answer is `ok`. */
  outcomeOfAnswer?: (answer: T) => OutsideOutcome;
  /**
   * For an error that is an answer, such as a file that is not there, or for the reason you gave to `abort(reason)`:
   * only an `abort()` without one is told as `cancelled` by itself. `undefined` leaves it to the default.
   */
  outcomeOfError?: (error: unknown) => OutsideOutcome | undefined;
}

const isTimeout = (error: unknown) => {
  const { name, code } = (error ?? {}) as { name?: unknown; code?: unknown };
  return name === "TimeoutError" || code === "ETIMEDOUT" || hasErrKey(error, ["base.error.gatewayTimeout"]);
};

const outcomeOf = (error: unknown): OutsideOutcome => {
  if (isTimeout(error) || isTimeout((error as { cause?: unknown } | null | undefined)?.cause)) return "timeout";
  return AbortSignals.isAbort(error) ? "cancelled" : "failed";
};

//? The call has ended by now, so a mistake in the caller's own function must not take its answer or its error away.
const outcomeToldBy = (service: string, tell: () => OutsideOutcome | undefined) => {
  try {
    return tell();
  } catch (error) {
    Logger.warn(`outsideCall("${service}"): the function that names the outcome failed: ${String(error)}`);
    return undefined;
  }
};

/**
 * Runs `call` and gives back or throws exactly what it does. Its time is a span `outside:<service>` in a trace recorded
 * in full, and the series `akan_outside_calls_total` and `akan_outside_call_duration_seconds`. It sets no limit and tries
 * nothing again. `service` is a fixed word, never an address, which may hold a key or an id.
 *
 * A call that returns is `ok`, as `fetch` is with a 500: throw inside `call`, or name the outcome in the options.
 */
export const outsideCall = async <T>(
  service: string,
  call: () => Promise<T>,
  { outcomeOfAnswer, outcomeOfError }: OutsideCallOptions<T> = {},
): Promise<T> => {
  const startedAt = performance.now();
  const tell = (outcome: OutsideOutcome) => {
    calls.inc({ service, outcome });
    durations.observe((performance.now() - startedAt) / 1000, { service });
  };
  const answer = await traceSpan(`outside:${service}`, call).catch((error: unknown) => {
    tell(outcomeToldBy(service, () => outcomeOfError?.(error)) ?? outcomeOf(error));
    throw error;
  });
  tell(outcomeToldBy(service, () => outcomeOfAnswer?.(answer)) ?? "ok");
  return answer;
};

OutsideCalls.observe(outsideCall);
