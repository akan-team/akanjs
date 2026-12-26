import type { Redis } from "ioredis";
import type { AkanJob } from "../ipcTypes";
import type { QueueStats } from "./queue.adaptor";

export type RetriedJob = Pick<AkanJob, "opts" | "attemptsMade">;

export interface ReportedQueue {
  readonly client: Promise<Redis>;
  toKey(type: string): string;
  getJobCounts(...states: string[]): Promise<Record<string, number>>;
}

/** What an operator asks of one bullmq queue: how long its line is. */
export class BullJobReport {
  //? bullmq scores a job with a priority as `priority * 2^32 + count`.
  static readonly #priorityStep = 2 ** 32;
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
