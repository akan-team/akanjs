import { getEnv, INTERNAL_META } from "akanjs/base";
import { deserialize } from "akanjs/constant";
import type { AkanJob } from "akanjs/service";
import type { Internal, InternalCls } from "../../signal/internal";
import { InternalInfo } from "../../signal/internalInfo";
import { invalidSignal as invalid } from "./invalidSignal";
import { JobTrace } from "./jobTrace";
import { signalResolverLogger } from "./signalResolverLogger";

export type ServerMode = "federation" | "batch" | "all";

export interface ScheduledJob {
  refName: string;
  key: string;
  type: Exclude<InternalInfo["type"], "resolveField">;
  scheduled: boolean;
  skipReason?: string;
}

export class ScheduleResolver {
  static readonly #clockTypes = new Set<InternalInfo["type"]>(["cron", "interval", "timeout"]);
  static #holdsClockJobs = false;

  /** For a test server: a job on a clock then runs only when the test runs it. */
  static holdClockJobs(isHeld: boolean) {
    ScheduleResolver.#holdsClockJobs = isHeld;
  }

  static resolve(internalCls: InternalCls, internal: Internal, serverMode: ServerMode) {
    const internalMeta = internalCls[INTERNAL_META] as { [key: string]: InternalInfo };
    Object.entries(internalMeta).forEach(([key, internalInfo]) => {
      const skip = ScheduleResolver.skipReason(internalInfo, serverMode);
      if (skip) {
        ScheduleResolver.#warnMissingProcessWorker(key, internalInfo, skip);
        return;
      }
      switch (internalInfo.type) {
        case "process": {
          if (!internalInfo.execFn) throw invalid(`Exec function is not set for ${key}`);
          const execFn = internalInfo.execFn.bind(internal);
          // Queue adaptors pass only the job; spread `job.data` back onto the msg args so exec(...msgArgs, job) holds.
          const { onFailed } = internalInfo.signalOption;
          internal.queue.registerProcessWorker(
            key,
            ScheduleResolver.#traced(
              key,
              internalInfo,
              async (job: AkanJob) => await execFn(...ScheduleResolver.#getJobArgs(key, internalInfo, job), job),
            ),
            onFailed
              ? {
                  onFailed: async (job, error) => {
                    try {
                      await onFailed.call(internal, job, error);
                    } catch (failure) {
                      JobTrace.report(key, job, failure);
                      throw failure;
                    }
                  },
                }
              : {},
          );
          break;
        }
        case "init":
          internal.schedule.registerInit(
            key,
            ScheduleResolver.#traced(key, internalInfo, () => internalInfo.execFn?.bind(internal)()),
            { once: internalInfo.signalOption.once },
          );
          break;
        case "destroy":
          internal.schedule.registerDestroy(
            key,
            ScheduleResolver.#traced(key, internalInfo, () => internalInfo.execFn?.bind(internal)()),
          );
          break;
        case "interval":
          if (!internalInfo.signalOption.scheduleTime) throw invalid(`Schedule time is not set for ${key}`);
          if (!internalInfo.execFn) throw invalid(`Exec function is not set for ${key}`);
          internal.schedule.registerInterval(
            key,
            internalInfo.signalOption.scheduleTime,
            ScheduleResolver.#traced(key, internalInfo, internalInfo.execFn.bind(internal)),
            { lock: internalInfo.signalOption.lock },
          );
          break;
        case "timeout":
          if (!internalInfo.signalOption.scheduleTime) throw invalid(`Schedule time is not set for ${key}`);
          if (!internalInfo.execFn) throw invalid(`Exec function is not set for ${key}`);
          internal.schedule.registerTimeout(
            key,
            internalInfo.signalOption.scheduleTime,
            ScheduleResolver.#traced(key, internalInfo, internalInfo.execFn.bind(internal)),
          );
          break;
        case "cron":
          if (!internalInfo.signalOption.scheduleCron) throw invalid(`Schedule cron is not set for ${key}`);
          if (!internalInfo.execFn) throw invalid(`Exec function is not set for ${key}`);
          internal.schedule.registerCron(
            key,
            internalInfo.signalOption.scheduleCron,
            ScheduleResolver.#traced(key, internalInfo, internalInfo.execFn.bind(internal)),
            {
              lock: internalInfo.signalOption.lock,
              wake: InternalInfo.wakeFor(internalInfo, internal),
              timeZone: internalInfo.signalOption.timeZone,
            },
          );
          break;
      }
    });
  }
  static #traced<A extends unknown[], R>(key: string, { signalOption }: InternalInfo, fn: (...args: A) => R) {
    return async (...args: A) => await JobTrace.run(key, args[0], async () => await fn(...args), signalOption.timeout);
  }
  static jobsOf(refName: string, internalCls: InternalCls, serverMode: ServerMode): ScheduledJob[] {
    const internalMeta = internalCls[INTERNAL_META] as { [key: string]: InternalInfo };
    return Object.entries(internalMeta).flatMap(([key, info]) => {
      if (info.type === "resolveField") return [];
      const skip = ScheduleResolver.skipReason(info, serverMode);
      return [{ refName, key, type: info.type, scheduled: !skip, ...(skip ? { skipReason: skip.reason } : {}) }];
    });
  }
  // `placement`: the skip is a deliberate role split (operationMode/serverMode), not a disabled internal.
  static skipReason(internalInfo: InternalInfo, serverMode: ServerMode): { reason: string; placement: boolean } | null {
    const { operationMode, serverMode: targetServerMode } = internalInfo.signalOption;
    if (ScheduleResolver.#holdsClockJobs && ScheduleResolver.#clockTypes.has(internalInfo.type))
      return { reason: "the test holds the jobs on a clock (`holdJobs`)", placement: true };
    if (!InternalInfo.enabledOf(internalInfo))
      return { reason: "the internal is disabled (`enabled` is false)", placement: false };
    if (operationMode && !operationMode.includes(getEnv().operationMode))
      return {
        reason: `operationMode "${getEnv().operationMode}" is not in [${operationMode.join(", ")}]`,
        placement: true,
      };
    if (targetServerMode && targetServerMode !== "all" && serverMode !== "all" && targetServerMode !== serverMode)
      return {
        reason: `serverMode is "${serverMode}" but the internal declares "${targetServerMode}"`,
        placement: true,
      };
    return null;
  }

  static #warnMissingProcessWorker(
    key: string,
    internalInfo: InternalInfo,
    { reason, placement }: { reason: string; placement: boolean },
  ) {
    if (internalInfo.type !== "process") return;
    const message = `No worker registered for process internal "${key}" because ${reason}. Jobs enqueued here stay pending unless another server consumes them.`;
    if (placement) signalResolverLogger.verbose(message);
    else signalResolverLogger.warn(message);
  }

  static #getJobArgs(key: string, internalInfo: InternalInfo, job: AkanJob): unknown[] {
    const data = Array.isArray(job.data) ? (job.data as unknown[]) : job.data === undefined ? [] : [job.data];
    return internalInfo.args.map((arg, idx) =>
      deserialize(arg.argRef, arg.arrDepth, data[idx], {
        key: `${key}.${arg.name}`,
        nullable: arg.option?.nullable,
      }),
    );
  }
}
