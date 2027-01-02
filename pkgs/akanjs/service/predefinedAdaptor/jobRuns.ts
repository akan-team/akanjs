import { AkanError } from "akanjs/base";
import { type Logger, toError } from "akanjs/common";
import { errorMessageOf } from "../../common/errorMessageOf";
import type { AkanJob } from "../ipcTypes";
import { DatabaseAway } from "./databaseAway";
import { OnceAMinute } from "./onceAMinute";

export class JobRuns {
  /** The answer of a run whose job a stop took back: its handler still runs, and nothing it does counts. */
  static readonly takenBack: unique symbol = Symbol("takenBack");
  static readonly #takeBackMs = 1_000;
  readonly #running = new Map<(takenBack: typeof JobRuns.takenBack) => void, AkanJob>();
  readonly #stopping = new AbortController();
  readonly #retries = new OnceAMinute();
  #workersEnd: Promise<unknown> | null = null;
  #endsAt = Number.POSITIVE_INFINITY;

  static stalled() {
    return new AkanError(
      "jobStalled",
      "Its lease ran out on the last attempt: the process running it died or stopped answering",
    );
  }

  async outcomeOf<T>(job: AkanJob, run: () => Promise<T>): Promise<T | typeof JobRuns.takenBack> {
    if (this.#workersEnd) return JobRuns.takenBack;
    const { promise, resolve } = Promise.withResolvers<typeof JobRuns.takenBack>();
    this.#running.set(resolve, job);
    try {
      const isBack = DatabaseAway.over(this.#stopping.signal);
      if (isBack && !(await isBack)) return JobRuns.takenBack;
      return await Promise.race([run(), promise]);
    } catch (error) {
      //? bullmq reads `message` of what a run rejects with: without a reason it threw itself and never failed the job.
      throw error ?? toError(error);
    } finally {
      this.#running.delete(resolve);
    }
  }

  tellRetry({ name, id, opts }: AkanJob, run: number, error: unknown, logger: Pick<Logger, "warn">) {
    if (!this.#retries.allows(name)) return;
    const message = errorMessageOf(error);
    logger.warn(`Job ${name}/${id} failed in run ${run} of ${opts?.attempts} and runs again: ${message}`);
  }

  /** Called again as a stop learns more: the workers are ended once, and the least time any call gave counts. */
  async settle(endWorkers: () => Promise<unknown>, budgetMs: number, logger: Pick<Logger, "warn">) {
    this.#workersEnd ??= endWorkers();
    this.#stopping.abort();
    const ended = this.#workersEnd;
    this.#endsAt = Math.min(this.#endsAt, performance.now() + budgetMs);
    const leftMs = Math.max(0, this.#endsAt - performance.now());
    const takeBackMs = Math.min(JobRuns.#takeBackMs, leftMs / 4);
    if (await JobRuns.#endsWithin(ended, leftMs - takeBackMs)) return;
    const names = [...this.#running.values()].map(({ name, id }) => `${name}/${id}`);
    if (names.length) logger.warn(`Stopping with jobs still running, which go back to the queue: ${names.join(", ")}`);
    for (const takeBack of this.#running.keys()) takeBack(JobRuns.takenBack);
    await JobRuns.#endsWithin(ended, takeBackMs);
  }

  static async #endsWithin(ended: Promise<unknown>, ms: number) {
    if (!Number.isFinite(ms)) return await ended.then(() => true);
    const { promise, resolve } = Promise.withResolvers<boolean>();
    const timer = setTimeout(() => resolve(false), ms);
    try {
      return await Promise.race([ended.then(() => true), promise]);
    } finally {
      clearTimeout(timer);
    }
  }
}
