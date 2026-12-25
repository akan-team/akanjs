import type { Redis } from "ioredis";
import type { AkanJob } from "../ipcTypes";
import type { FailedJob, QueueStats } from "./queue.adaptor";

export type RetriedJob = Pick<AkanJob, "opts" | "attemptsMade">;
type ReportedJob = AkanJob & {
  finishedOn?: number | null;
  stalledCounter?: number;
  stacktrace?: string[] | null;
  failedReason?: string;
  isFailed(): Promise<boolean>;
  retry(state: "failed", options: { resetAttemptsMade: boolean; resetAttemptsStarted: boolean }): Promise<void>;
  remove(): Promise<void>;
};

export interface ReportedQueue {
  readonly client: Promise<Redis>;
  toKey(type: string): string;
  getJobCounts(...states: string[]): Promise<Record<string, number>>;
  getJobs(states: string[], start: number, end: number, isOldestFirst: boolean): Promise<(ReportedJob | undefined)[]>;
  getJob(id: string): Promise<ReportedJob | undefined>;
}

/** What an operator asks of one bullmq queue: how long its line is, and what failed in it. */
export class BullJobReport {
  //? bullmq scores a job with a priority as `priority * 2^32 + count`.
  static readonly #priorityStep = 2 ** 32;
  //? In one script, as the job must still be there. `retry` keeps how often it stalled, which counts against its
  //? attempts, and when it was first queued, which would read as a wait of days.
  static readonly #freshen = `
    if not redis.call("ZSCORE", KEYS[1], ARGV[1]) then return 0 end
    redis.call("HDEL", KEYS[2], "stc")
    redis.call("HSET", KEYS[2], "timestamp", ARGV[2])
    return 1`;
  readonly #queue: ReportedQueue;
  readonly #backoffOf: (job: RetriedJob) => number;

  constructor(queue: ReportedQueue, backoffOf: (job: RetriedJob) => number) {
    this.#queue = queue;
    this.#backoffOf = backoffOf;
  }

  async stats(name: string): Promise<QueueStats> {
    const counts = await this.#queue.getJobCounts("waiting", "prioritized", "delayed", "active", "failed");
    const of = (...states: string[]) => states.reduce((sum, state) => sum + (counts[state] ?? 0), 0);
    const client = await this.#queue.client;
    const firsts = new Set([
      ...(of("waiting") ? await client.lrange(this.#queue.toKey("wait"), -1, -1) : []),
      ...(of("prioritized") ? await this.#firstPrioritized(client) : []),
    ]);
    const dueAts = await Promise.all([...firsts].map(async (id) => await this.#dueAt(client, id)));
    const now = Date.now();
    return {
      name,
      waiting: of("waiting", "paused", "prioritized"),
      delayed: of("delayed"),
      running: of("active"),
      failed: of("failed"),
      oldestWaitingMs: Math.max(0, ...dueAts.map((dueAt) => now - (dueAt ?? now))),
    };
  }

  async failed(name: string, limit: number): Promise<FailedJob[]> {
    const jobs = await this.#queue.getJobs(["failed"], 0, limit - 1, false);
    return jobs.flatMap((job) => {
      if (!job) return [];
      const error = job.stacktrace?.at(-1) ?? job.failedReason ?? "";
      //? The pickup that only ends a killed job raises `attemptsMade` as well, and ran nothing.
      const ended = job.attemptsMade + (job.stalledCounter ?? 0);
      const attempts = Math.min(ended, Math.max(1, Number(job.opts?.attempts ?? 1)));
      return [
        { id: job.id, name, failedAt: new Date(job.finishedOn ?? 0), attempts, error, args: job.data as unknown[] },
      ];
    });
  }

  async rerun(id: string) {
    const client = await this.#queue.client;
    const keys = [this.#queue.toKey("failed"), this.#queue.toKey(id)];
    if (!(await client.eval(BullJobReport.#freshen, keys.length, ...keys, id, Date.now()))) return false;
    const job = await this.#queue.getJob(id);
    await job?.retry("failed", { resetAttemptsMade: true, resetAttemptsStarted: true });
    return !!job;
  }

  async drop(id: string) {
    const job = await this.#queue.getJob(id);
    if (!job || !(await job.isFailed())) return false;
    await job.remove();
    return true;
  }

  //? The first of the lowest priority too: it is the one that waits on while others pass it.
  async #firstPrioritized(client: Redis) {
    const key = this.#queue.toKey("prioritized");
    const [, score = "0"] = await client.zrange(key, -1, -1, "WITHSCORES");
    const lowest = Math.floor(Number(score) / BullJobReport.#priorityStep) * BullJobReport.#priorityStep;
    return [...(await client.zrange(key, 0, 0)), ...(await client.zrangebyscore(key, lowest, "+inf", "LIMIT", 0, 1))];
  }

  //? bullmq forgets when a delay ended, so it is told from the last run, or from when the job was queued. Only these
  //? fields are read: the arguments of a job may be megabytes.
  async #dueAt(client: Redis, id: string) {
    const fields = await client.hmget(this.#queue.toKey(id), "timestamp", "processedOn", "opts", "atm");
    const [queuedAt, processedOn, opts, attemptsMade] = fields;
    if (!queuedAt) return null;
    const job: RetriedJob = { opts: JSON.parse(opts ?? "{}"), attemptsMade: Number(attemptsMade ?? 0) };
    if (!processedOn) return Number(queuedAt) + Number(job.opts?.delay ?? 0);
    return Number(processedOn) + (job.attemptsMade ? this.#backoffOf(job) : 0);
  }
}
