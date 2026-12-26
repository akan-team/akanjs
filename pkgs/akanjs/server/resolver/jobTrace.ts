import { AkanError } from "akanjs/base";
import { readLogContext } from "akanjs/common";
import type { AkanJobOptions } from "akanjs/service";
import { LongTimer } from "../../common/longTimer";
import { TraceContext } from "../../common/TraceContext";
import { ErrorReporting, type ErrorReportInput } from "../../signal/errorReporting";
import { OverdueCall } from "../../signal/overdueCall";
import { runTraced, SignalTrace } from "../../signal/trace";
import { signalResolverLogger } from "./signalResolverLogger";

export class JobTrace {
  static linked(options?: AkanJobOptions): AkanJobOptions | undefined {
    const traceLink = readLogContext()?.traceId;
    return traceLink ? { ...options, traceLink } : options;
  }

  //? A job runs after its request answered, often in another process: a trace of its own that links the enqueuing one.
  static async run<T>(key: string, job: unknown, fn: () => Promise<T>, timeout?: number): Promise<T> {
    const trace = SignalTrace.create(key, "internal", "internal");
    const link = JobTrace.#linkOf(job);
    if (trace && link) trace.link = link;
    const reportOf = () => JobTrace.#reportOf(key, trace?.traceId ?? link);
    return await runTraced(trace, async () => {
      try {
        return await JobTrace.#within(key, fn, timeout, reportOf);
      } catch (error) {
        ErrorReporting.report(error, reportOf());
        throw error;
      }
    });
  }

  static report(key: string, job: unknown, error: unknown): void {
    ErrorReporting.report(error, JobTrace.#reportOf(key, JobTrace.#linkOf(job)));
  }

  static #linkOf(job: unknown): string | null {
    return TraceContext.parseId((job as { opts?: AkanJobOptions } | null | undefined)?.opts?.traceLink);
  }

  static #reportOf(key: string, traceId: string | null): ErrorReportInput {
    return { source: "server", traceId, endpoint: `internal:${key}` };
  }

  static async #within<T>(
    key: string,
    fn: () => Promise<T>,
    timeout: number | undefined,
    reportOf: () => ErrorReportInput,
  ): Promise<T> {
    if (!timeout || !Number.isFinite(timeout) || timeout <= 0) return await fn();
    const running = fn();
    const expired = Promise.withResolvers<never>();
    const timer = LongTimer.after(timeout, () => {
      const message = `${key} ran past its timeout of ${timeout} ms, and its handler was not stopped`;
      const answer = new AkanError("jobTimeout", message);
      expired.reject(answer);
      OverdueCall.follow(running, {
        name: signalResolverLogger.name ?? "App",
        call: `internal-${key}`,
        answer,
        reportOf,
      });
    });
    try {
      return await Promise.race([running, expired.promise]);
    } finally {
      clearInterval(timer);
    }
  }
}
