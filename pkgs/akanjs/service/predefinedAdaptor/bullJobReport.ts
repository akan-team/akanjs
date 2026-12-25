import type { Redis } from "ioredis";
import type { AkanJob } from "../ipcTypes";
import type { QueueStats } from "./queue.adaptor";

export type ReportedJob = AkanJob & { timestamp: number; processedOn?: number | null };

export interface ReportedQueue {
  readonly client: Promise<Redis>;
  toKey(type: string): string;
  getJobCounts(...states: string[]): Promise<Record<string, number>>;
  getJobs(states: string[], start: number, end: number, isOldestFirst: boolean): Promise<(ReportedJob | undefined)[]>;
  getJob(id: string): Promise<ReportedJob | undefined>;
}

/** What an operator asks of one bullmq queue: how long its line is. */
export class BullJobReport {
  //? bullmq scores a job with a priority as `priority * 2^32 + count`.
  static readonly #priorityStep = 2 ** 32;
  readonly #queue: ReportedQueue;
  readonly #backoffOf: (job: ReportedJob) => number;

  constructor(queue: ReportedQueue, backoffOf: (job: ReportedJob) => number) {
    this.#queue = queue;
    this.#backoffOf = backoffOf;
  }

  async stats(name: string): Promise<QueueStats> {
    const counts = await this.#queue.getJobCounts("waiting", "prioritized", "delayed", "active", "failed");
    const of = (...states: string[]) => states.reduce((sum, state) => sum + (counts[state] ?? 0), 0);
    const now = Date.now();
    const firsts = [
      ...(of("waiting") ? await this.#queue.getJobs(["wait"], 0, 0, true) : []),
      ...(of("prioritized") ? await this.#firstPrioritized() : []),
    ];
    return {
      name,
      waiting: of("waiting", "paused", "prioritized"),
      delayed: of("delayed"),
      running: of("active"),
      failed: of("failed"),
      oldestWaitingMs: Math.max(0, ...firsts.map((job) => (job ? now - this.#dueAt(job) : 0))),
    };
  }

  //? The first of the lowest priority too: it is the one that waits on while others pass it.
  async #firstPrioritized() {
    const client = await this.#queue.client;
    const key = this.#queue.toKey("prioritized");
    const [, score = "0"] = await client.zrange(key, -1, -1, "WITHSCORES");
    const lowest = Math.floor(Number(score) / BullJobReport.#priorityStep) * BullJobReport.#priorityStep;
    const [id] = await client.zrangebyscore(key, lowest, "+inf", "LIMIT", 0, 1);
    return [...(await this.#queue.getJobs(["prioritized"], 0, 0, true)), id ? await this.#queue.getJob(id) : undefined];
  }

  //? bullmq forgets when a delay ended, so it is told from the last run, or from when the job was queued.
  #dueAt(job: ReportedJob) {
    if (!job.processedOn) return job.timestamp + Number(job.opts?.delay ?? 0);
    return job.processedOn + (job.attemptsMade ? this.#backoffOf(job) : 0);
  }
}
