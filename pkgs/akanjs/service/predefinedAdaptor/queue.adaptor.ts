import type { Redis, RedisOptions } from "ioredis";
import { errorMessageOf } from "../../common/errorMessageOf";
import { adapt } from "../adapt";
import type { AkanJob, AkanJobOptions, AkanWorker } from "../ipcTypes";
import { ServerHold } from "../serverHold";
import { BullJobReport, type ReportedQueue, type RetriedJob } from "./bullJobReport";
import { RedisCache } from "./cache.adaptor";
import { JobRuns } from "./jobRuns";
import { OnceAMinute } from "./onceAMinute";
import { QueueBackoff } from "./queueBackoff";
import { RedisPulse } from "./redisPulse";

interface BullEmitter {
  on(event: "error", listener: (error: Error) => void): unknown;
  waitUntilReady(): Promise<unknown>;
  close(): Promise<void>;
}
interface QueueLike extends BullEmitter, ReportedQueue {
  add(name: string, args: unknown[], options?: AkanJobOptions & { jobId: string }): Promise<unknown>;
}
type BullJob = AkanJob & { finishedOn?: number | null; stalledCounter?: number };
type RunningBullJob = BullJob & { discard(): void; moveToWait(token?: string): Promise<unknown> };
interface HeldRun {
  outcome: Promise<unknown>;
  /** How often its job had stalled as it began. */
  stalledNum: number;
  endedAt: number;
}
type WorkerLike = AkanWorker &
  BullEmitter & {
    readonly client: Promise<Redis>;
    on(event: "completed", listener: (job: BullJob) => void): unknown;
    on(event: "failed", listener: (job: BullJob | undefined, error: Error) => void): unknown;
  };
interface BullOptions {
  connection: Redis | RedisOptions;
  prefix: string;
}
type BackoffStrategy = (attemptsMade: number, type?: string, error?: Error, job?: Pick<AkanJob, "opts">) => number;
type WorkerConstructor = new (
  name: string,
  handler: (job: RunningBullJob, token?: string) => Promise<unknown>,
  options: BullOptions & {
    lockDuration: number;
    stalledInterval: number;
    maxStalledCount: number;
    concurrency: number;
    settings?: { backoffStrategy?: BackoffStrategy };
  },
) => WorkerLike;
type QueueConstructor = new (
  name: string,
  options: BullOptions & { defaultJobOptions: AkanJobOptions | Record<string, unknown> },
) => QueueLike;
type BullmqModule = {
  Queue: QueueConstructor;
  Worker: WorkerConstructor;
  WaitingError: new () => Error;
};
const bullmqPackage = "bullmq";

export interface ProcessWorkerOptions {
  /** How many jobs of this name one process runs at once, 1 unless told. Only at 1 do they run in their order. */
  concurrency?: number;
  /** Once the job failed for good: its last attempt, or a failure the queue does not retry. */
  onFailed?: (job: AkanJob, error: unknown) => Promise<void> | void;
}

export interface QueueStats {
  /** The name of the `process` that runs these jobs. */
  name: string;
  /** Due, and not running yet. */
  waiting: number;
  /** Not due yet: a `delay`, or a `backoff` before the next run. */
  delayed: number;
  running: number;
  /** Failed for good and still kept. */
  failed: number;
  /** How long the job that waits longest has been due. */
  oldestWaitingMs: number;
}

export interface FailedJob {
  id: string;
  name: string;
  failedAt: Date;
  /** How often it ran. */
  attempts: number;
  /** The stack of its last failure, or its message. */
  error: string;
  args: unknown[];
}

export interface QueueAdaptor {
  registerProcessWorker(
    key: string,
    handler: (job: AkanJob) => Promise<unknown>,
    options?: ProcessWorkerOptions,
  ): AkanWorker;
  registerProcessQueue(key: string, args: unknown[], jobOptions?: AkanJobOptions): Promise<AkanJob>;
  /**
   * Starts no further job and waits for the running ones, `budgetMs` at most; one that runs on after it waits in the
   * queue again, its attempt not spent. A stop calls it while all that a job uses is still there, and once more if it
   * turns out to have less time: the least counts. Jobs may be queued on.
   */
  drain?(budgetMs?: number): Promise<void>;
  /** The jobs of these names as every server sees them. Without it the app's metrics hold no numbers of its queue. */
  stats?(names: string[]): Promise<QueueStats[]>;
  /** The jobs of this name that failed for good and are still kept, the latest first, 50 unless told. */
  failedJobs?(name: string, limit?: number): Promise<FailedJob[]>;
  /** Puts a failed job back in the queue with all its attempts; `false` when none has this id. */
  rerunFailed?(name: string, id: string): Promise<boolean>;
  /** Forgets a failed job; `false` when none has this id. */
  dropFailed?(name: string, id: string): Promise<boolean>;
}

export class BullQueue
  extends adapt("bullQueue", ({ plug }) => ({
    redis: plug(RedisCache, (redisCache) => redisCache.getClient()),
    link: plug(RedisCache, (redisCache) => redisCache.link),
    prefix: plug(RedisCache, (redisCache) => `${redisCache.keyPrefix}queue`),
  }))
  implements QueueAdaptor
{
  // What SolidQueue keeps of a failed job: a week, and on Redis — which holds every key in memory — the newest 1000.
  static readonly #failedJobs = { age: 7 * 24 * 60 * 60, count: 1000 };
  /** How long a run may go unrenewed before its process counts as dead; what `queueLeaseMs` is to SolidQueue. */
  leaseMs = 30_000;
  #queues = new Map<string, QueueLike>();
  #workers: WorkerLike[] = [];
  readonly #runs = new JobRuns();
  /** The runs of this process, by job id, until bullmq has their outcome. */
  readonly #held = new Map<string, HeldRun>();
  readonly #hooks = new Set<Promise<void>>();
  readonly #logs = new OnceAMinute();
  #Queue!: QueueConstructor;
  #Worker!: WorkerConstructor;
  #WaitingError!: BullmqModule["WaitingError"];

  override async onInit(): Promise<void> {
    const { Queue, Worker, WaitingError } = (await import(bullmqPackage)) as BullmqModule;
    this.#Queue = Queue;
    this.#Worker = Worker;
    this.#WaitingError = WaitingError;
  }
  override async onDestroy() {
    await this.drain();
    await Promise.all([...this.#queues.values()].map(async (queue) => await queue.close()));
    this.#queues.clear();
  }
  drain(budgetMs = Number.POSITIVE_INFINITY): Promise<void> {
    // A worker closed mid-connect leaves bullmq an unheld rejection, so it gets a bounded moment to finish opening.
    const close = async (worker: WorkerLike) => {
      await Promise.race([worker.waitUntilReady().catch(() => undefined), Bun.sleep(2_000)]);
      await worker.close();
    };
    const endWorkers = async () => {
      await Promise.all(this.#workers.splice(0).map(close));
      await Promise.all(this.#hooks);
    };
    return this.#runs.settle(endWorkers, budgetMs, this.logger);
  }
  // bullmq scopes a Worker to a queue, not a job name, so one queue per key keeps each worker on its own jobs. App and
  // environment ride bullmq's `prefix`, as a queue name may not contain `:`.
  getQueue(key: string): QueueLike {
    const queue = this.#queues.get(key);
    if (queue) return queue;
    const newQueue = new this.#Queue(key, {
      connection: this.redis,
      prefix: this.prefix,
      defaultJobOptions: { removeOnComplete: true, removeOnFail: BullQueue.#failedJobs },
    });
    newQueue.on("error", (error) => this.#warn(`Queue ${key}`, error));
    this.#queues.set(key, newQueue);
    return newQueue;
  }
  registerProcessWorker(
    key: string,
    handler: (job: AkanJob) => Promise<unknown>,
    options: ProcessWorkerOptions = {},
  ): WorkerLike {
    // Options, not the cache's client: bullmq refuses a client that gives up after a few retries, and it closes the
    // connections it opened itself even mid-open.
    const connection = { ...this.redis.options, maxRetriesPerRequest: null };
    const run = async (job: RunningBullJob, token?: string) => await this.#run(key, job, token, handler);
    const worker = new this.#Worker(key, run, {
      connection,
      prefix: this.prefix,
      lockDuration: this.leaseMs,
      stalledInterval: this.leaseMs,
      //? bullmq would fail a job stalled twice whatever its `attempts`; how often one runs is told in `#run` alone.
      maxStalledCount: Number.MAX_SAFE_INTEGER,
      concurrency: options.concurrency ?? 1,
      settings: { backoffStrategy: BullQueue.cappedBackoff },
    });
    worker.on("error", (error) => this.#warn(`Worker ${key}`, error));
    void worker.client.then(RedisPulse.keep, () => undefined);
    worker.on("completed", ({ id }) => this.#held.delete(id));
    worker.on("failed", (job, error) => {
      if (job) this.#held.delete(job.id);
      this.#failed(key, job, error, options);
    });
    this.#workers.push(worker);
    return worker;
  }
  async #run(
    key: string,
    job: RunningBullJob,
    token: string | undefined,
    handler: (job: AkanJob) => Promise<unknown>,
  ): Promise<unknown> {
    const held = await this.#heldRunOf(key, job);
    const attempts = BullQueue.#attemptsOf(job);
    const attempt = BullQueue.#endedRunsOf(job) + 1;
    //? bullmq retries by the failed runs alone, so a job with a killed one would run once more than `attempts`.
    if (attempt >= attempts) job.discard();
    if (attempt > attempts) throw JobRuns.stalled();
    const run = async () => await handler(BullQueue.#seenAt(job, attempt));
    const start = async () =>
      await this.#runs.outcomeOf(job, async () => await ServerHold.during(`queue:${key}`, run, { stopWaits: false }));
    const outcome = await (held ?? this.#hold(job, start)).outcome;
    if (outcome !== JobRuns.takenBack) return outcome;
    //? One that cannot be put back keeps its lock until it lapses, and another server then finds it as a killed run.
    await job
      .moveToWait(token)
      .catch((error: unknown) => this.logger.warn(`Job ${key}/${job.id} was not put back: ${String(error)}`));
    throw new this.#WaitingError();
  }
  #hold(job: BullJob, start: () => Promise<unknown>): HeldRun {
    //? One that lost its lock is kept until bullmq has found the job without it, on its second look at the latest.
    for (const [id, { endedAt }] of this.#held)
      if (performance.now() - endedAt > this.leaseMs * 4) this.#held.delete(id);
    const run: HeldRun = { outcome: start(), stalledNum: job.stalledCounter ?? 0, endedAt: Number.POSITIVE_INFINITY };
    const end = () => {
      run.endedAt = performance.now();
    };
    void run.outcome.then(end, end);
    this.#held.set(job.id, run);
    return run;
  }
  //? The lock of a run that lasts runs out while its process stands still, and bullmq cannot renew it then: it hands the
  //? job out again. Here the run it lost is known, so its outcome counts and no attempt is spent.
  async #heldRunOf(key: string, job: BullJob) {
    const run = this.#held.get(job.id);
    if (!run || !job.stalledCounter || job.stalledCounter <= run.stalledNum) return null;
    job.stalledCounter -= 1;
    const [jobKey, stalledNum] = [this.getQueue(key).toKey(job.id), job.stalledCounter];
    await this.link
      .write(async () => await this.redis.hset(jobKey, "stc", stalledNum))
      .catch((error: NodeJS.ErrnoException) => this.#warn(`Job ${key}/${job.id}`, error));
    return run;
  }
  #failed(key: string, job: BullJob | undefined, error: unknown, { onFailed }: ProcessWorkerOptions) {
    if (job && !BullQueue.failedForGood(job)) {
      this.#runs.tellRetry(job, BullQueue.#endedRunsOf(job), error, this.logger);
      return;
    }
    const message = error instanceof Error ? (error.stack ?? error.message) : String(error);
    this.logger.error(`Queue job failed ${key}/${job?.id}: ${message}`);
    if (!job || !onFailed) return;
    const seen = BullQueue.#seenAt(job, Math.min(BullQueue.#endedRunsOf(job), BullQueue.#attemptsOf(job)));
    const hook = Promise.resolve(onFailed(seen, error))
      .catch((hookError: unknown) =>
        this.logger.warn(`onFailed of ${key} threw: ${hookError instanceof Error ? hookError.message : hookError}`),
      )
      .finally(() => this.#hooks.delete(hook));
    this.#hooks.add(hook);
  }
  static #attemptsOf(job: BullJob) {
    return Math.max(1, Number(job.opts?.attempts ?? 1));
  }
  //? A run a stop took back is in neither: bullmq raises `attemptsMade` as a run fails and `stalledCounter` as its
  //? worker is gone, and tells only its own `attemptsStarted` of the rest.
  static #endedRunsOf(job: BullJob) {
    return job.attemptsMade + (job.stalledCounter ?? 0);
  }
  //? Not written to the job: bullmq reads `attemptsMade` off it to decide on a retry.
  static #seenAt(job: BullJob, attemptsMade: number): AkanJob {
    return new Proxy(job, {
      get: (target, key) => (key === "attemptsMade" ? attemptsMade : Reflect.get(target, key)),
    });
  }
  #reportOf(key: string) {
    const backoffOf = (job: RetriedJob) => {
      const { backoff } = job.opts ?? {};
      return BullQueue.cappedBackoff(job.attemptsMade, typeof backoff === "object" ? backoff.type : "", undefined, job);
    };
    return new BullJobReport(this.getQueue(key), backoffOf);
  }
  async stats(names: string[]) {
    return await Promise.all(
      names.map(async (name) => await this.link.read(async () => await this.#reportOf(name).stats(name))),
    );
  }
  async failedJobs(name: string, limit = 50) {
    return await this.link.read(async () => {
      //? bullmq writes a key for every queue it opens, which a mistyped name would leave in Redis.
      const isKnown = this.#queues.has(name) || (await this.redis.exists(`${this.prefix}:${name}:failed`));
      return isKnown ? await this.#reportOf(name).failed(name, limit) : [];
    });
  }
  async rerunFailed(name: string, id: string) {
    return await this.link.write(async () => await this.#reportOf(name).rerun(id));
  }
  async dropFailed(name: string, id: string) {
    return await this.link.write(async () => await this.#reportOf(name).drop(id));
  }
  async registerProcessQueue(key: string, args: unknown[], jobOptions?: AkanJobOptions): Promise<AkanJob> {
    //? A connection lost before Redis's answer has ioredis send the job again, and bullmq stores one id only once.
    const options = { ...BullQueue.#withCappedBackoff(jobOptions), jobId: Bun.randomUUIDv7() };
    const job = await this.link.write(async () => await this.getQueue(key).add(key, args, options));
    return job as unknown as AkanJob;
  }
  //? Only a failure to connect carries a code, and every queue and worker has one more with each try at a Redis away.
  #warn(source: string, error: NodeJS.ErrnoException) {
    if (!error.code || this.#logs.allows(source)) this.logger.warn(`${source} error: ${errorMessageOf(error)}`);
  }
  //* bullmq runs its builtin strategy for its own types, blind to `maxDelay`, so a cap travels under a type of ours:
  //* `akan:<type>:<delay>:<maxDelay>`.
  static #withCappedBackoff(jobOptions?: AkanJobOptions): AkanJobOptions | undefined {
    const backoff = jobOptions?.backoff;
    if (!jobOptions || typeof backoff !== "object" || backoff.maxDelay === undefined) return jobOptions;
    const type = `akan:${backoff.type ?? "fixed"}:${Number(backoff.delay ?? 0)}:${Number(backoff.maxDelay)}`;
    return { ...jobOptions, backoff: { type, delay: Number(backoff.delay ?? 0) } };
  }
  //* bullmq asks this for every type it has no builtin for, an untyped `{ delay }` included.
  static cappedBackoff(attemptsMade: number, type?: string, _error?: Error, job?: Pick<AkanJob, "opts">): number {
    const [prefix, base, delay, maxDelay] = (type ?? "").split(":");
    if (prefix !== "akan") return QueueBackoff.delayOf(job?.opts?.backoff, attemptsMade);
    return QueueBackoff.delayOf({ type: base, delay: Number(delay), maxDelay: Number(maxDelay) }, attemptsMade);
  }
  //? bullmq stamps `finishedOn` only on a job it fails instead of retrying (an UnrecoverableError, a discarded job, one
  //? marked stalled too often by a server of 4.0.0), and counts the failed attempt before it emits, so the last attempt reads attemptsMade === attempts.
  static failedForGood(job: BullJob): boolean {
    return !!job.finishedOn || job.attemptsMade >= BullQueue.#attemptsOf(job);
  }
}
