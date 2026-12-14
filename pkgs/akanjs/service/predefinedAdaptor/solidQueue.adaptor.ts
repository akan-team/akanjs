import type { Database, Statement } from "bun:sqlite";
import { AkanError, getEnv } from "akanjs/base";
import { replicaIdxOf } from "../../common/replicaIdx";
import { adapt } from "../adapt";
import { type AkanJob, type AkanJobOptions, type AkanWorker, sendAkanIpc } from "../ipcTypes";
import { ServerHold } from "../serverHold";
import { ServerWake } from "../serverWake";
import type { ProcessWorkerOptions, QueueAdaptor } from "./queue.adaptor";
import { QueueBackoff } from "./queueBackoff";
import { getSolidConfig, openSolidDatabase, type SolidConfig, type SolidEnv } from "./solidSqlite";

type JobRow = {
  id: string;
  name: string;
  payload: string;
  attempts: number;
  maxAttempts: number;
  lockedUntil: number | null;
};

interface JobPayload {
  args: unknown[];
  opts?: AkanJobOptions;
}

//? A claim is its worker and attempt: a run that lost its lease to a later claim, or to failStalled, matches no row.
const ownClaim = `"id" = ? AND "status" = 'running' AND "lockedBy" = ? AND "attempts" = ?`;
//? json_type throws on malformed JSON, so one unreadable job's row would otherwise fail every cleanup sweep.
const optionOf = (option: string) =>
  `CASE WHEN json_valid("payload") THEN json_type("payload", '$.opts.${option}') END`;

class SolidWorker implements AkanWorker {
  #timer: Timer | null = null;
  #running = false;
  #closed = false;

  constructor(
    private readonly queue: SolidQueue,
    private readonly name: string,
    private readonly handler: (job: AkanJob) => Promise<unknown>,
    pollIntervalMs: number,
    private readonly options: ProcessWorkerOptions = {},
  ) {
    this.#timer = setInterval(() => void this.pump(), pollIntervalMs);
    void this.pump();
  }

  wake() {
    void this.pump();
  }

  async pump() {
    if (this.#closed || this.#running) return;
    this.#running = true;
    try {
      await this.queue.failStalled(this.name, this.options);
      while (!this.#closed) {
        const job = this.queue.claimJob(this.name);
        if (!job) return;
        await this.queue.runJob(job, this.handler, this.options);
      }
    } catch (error) {
      this.queue.logger.warn(
        `Solid worker ${this.name} could not take jobs: ${error instanceof Error ? error.message : String(error)}`,
      );
    } finally {
      this.#running = false;
    }
  }

  async close() {
    this.#closed = true;
    if (this.#timer) clearInterval(this.#timer);
    while (this.#running) await new Promise((resolve) => setTimeout(resolve, 25));
  }
}

export class SolidQueue
  extends adapt("solidQueue", ({ env }) => ({
    config: env((env: SolidEnv) => getSolidConfig(env)),
    queueName: env(() => {
      const { repoName, appName, environment, operationMode } = getEnv();
      return `queue-${repoName}-${appName}-${environment}-${operationMode}`;
    }),
    workerId: env(() => `${getEnv().appName}-${replicaIdxOf(process.env.AKAN_REPLICA_IDX) ?? 0}-${process.pid}`),
  }))
  implements QueueAdaptor
{
  /** What jobs are scheduled and claimed by; a test swaps in a clock it moves itself. */
  now = () => Date.now();
  #db!: Database;
  #workers = new Map<string, SolidWorker>();
  #claimStmt!: Statement;
  #cleanupTimer: Timer | null = null;
  #unwatchWake: (() => void) | null = null;
  #closed = false;
  readonly #messageHandler = (message: unknown) => {
    if (!message || typeof message !== "object") return;
    if ((message as { type?: string }).type === "queue.wake") this.wake((message as { name?: string }).name);
  };

  override async onInit() {
    this.#db = await openSolidDatabase(this.config as Required<SolidConfig>);
    this.#db.run(
      `CREATE TABLE IF NOT EXISTS "_akan_solid_jobs" (
        "id" TEXT PRIMARY KEY NOT NULL,
        "queue" TEXT NOT NULL,
        "name" TEXT NOT NULL,
        "payload" TEXT NOT NULL,
        "status" TEXT NOT NULL,
        "priority" INTEGER NOT NULL,
        "runAt" INTEGER NOT NULL,
        "attempts" INTEGER NOT NULL,
        "maxAttempts" INTEGER NOT NULL,
        "lockedBy" TEXT,
        "lockedUntil" INTEGER,
        "lastError" TEXT,
        "createdAt" INTEGER NOT NULL,
        "updatedAt" INTEGER NOT NULL
      )`,
    );
    this.#db.run(
      `CREATE INDEX IF NOT EXISTS "_akan_solid_jobs_claim_idx"
       ON "_akan_solid_jobs" ("queue", "name", "status", "runAt", "priority", "createdAt")`,
    );
    this.#claimStmt = this.#db.query(
      `SELECT "id", "name", "payload", "attempts", "maxAttempts", "lockedUntil"
       FROM "_akan_solid_jobs"
       WHERE "queue" = ?
         AND "name" = ?
         AND "runAt" <= ?
         AND (
          "status" = 'pending'
          OR ("status" = 'running' AND "lockedUntil" IS NOT NULL AND "lockedUntil" <= ? AND "attempts" < "maxAttempts")
         )
       ORDER BY "priority" ASC, "createdAt" ASC
       LIMIT 1`,
    );
    process.on("message", this.#messageHandler);
    this.#unwatchWake = ServerWake.watch(async () => this.#nextDueAt());
    this.#cleanupTimer = setInterval(() => this.#startCleanup(), this.config.cleanupIntervalMs);
    this.#startCleanup();
  }

  #startCleanup() {
    void this.#cleanup().catch((error: unknown) => {
      this.logger.warn(`Solid job cleanup failed: ${error instanceof Error ? error.message : String(error)}`);
    });
  }

  override async onDestroy() {
    this.#closed = true;
    if (this.#cleanupTimer) clearInterval(this.#cleanupTimer);
    process.off("message", this.#messageHandler);
    this.#unwatchWake?.();
    await Promise.all([...this.#workers.values()].map((worker) => worker.close()));
    this.#db?.run("PRAGMA wal_checkpoint(TRUNCATE)");
    this.#db?.close();
  }

  //* When the earliest waiting job of a worker here is due: a delayed or retried job starts a stopped app again, and
  //* so does one a process died holding, at the end of its lease.
  #nextDueAt(): number | null {
    const names = [...this.#workers.keys()];
    if (!names.length || this.#closed) return null;
    const row = this.#db
      .query(
        `SELECT MIN(CASE WHEN "status" = 'pending' THEN "runAt" ELSE "lockedUntil" END) AS "at"
         FROM "_akan_solid_jobs"
         WHERE "queue" = ? AND "name" IN (${names.map(() => "?").join(", ")})
           AND ("status" = 'pending' OR ("status" = 'running' AND "lockedUntil" IS NOT NULL))`,
      )
      .get(this.queueName, ...names) as { at: number | null } | null;
    return row?.at ?? null;
  }

  registerProcessWorker(
    key: string,
    handler: (job: AkanJob) => Promise<unknown>,
    options: ProcessWorkerOptions = {},
  ): AkanWorker {
    //? Held for the job: a host that stops an idle app counts requests and sockets, and a job has neither.
    const held = async (job: AkanJob) =>
      await ServerHold.during(`queue:${key}`, async () => await handler(job), { stopWaits: false });
    const worker = new SolidWorker(this, key, held, this.config.queuePollIntervalMs, options);
    this.#workers.set(key, worker);
    return worker;
  }

  async registerProcessQueue(key: string, args: unknown[], jobOptions: AkanJobOptions = {}): Promise<AkanJob> {
    const now = this.now();
    const id = Bun.randomUUIDv7();
    const runAt = now + Number(jobOptions.delay ?? 0);
    const maxAttempts = Math.max(1, Number(jobOptions.attempts ?? 1));
    const payload = JSON.stringify({ args, opts: jobOptions });
    this.#db
      .query(
        `INSERT INTO "_akan_solid_jobs" ("id", "queue", "name", "payload", "status", "priority", "runAt", "attempts", "maxAttempts", "createdAt", "updatedAt")
         VALUES (?, ?, ?, ?, 'pending', ?, ?, 0, ?, ?, ?)`,
      )
      .run(id, this.queueName, key, payload, Number(jobOptions.priority ?? 0), runAt, maxAttempts, now, now);
    sendAkanIpc({ type: "queue.enqueued", queue: this.queueName, name: key, jobId: id });
    this.wake(key);
    return { id, name: key, data: args, attemptsMade: 0, opts: jobOptions };
  }

  wake(name?: string) {
    if (name) this.#workers.get(name)?.wake();
    else for (const worker of this.#workers.values()) worker.wake();
  }

  claimJob(name: string): AkanJob | null {
    const now = this.now();
    this.#db.run("BEGIN IMMEDIATE");
    try {
      const job = this.#claimNext(name, now);
      this.#db.run("COMMIT");
      return job;
    } catch (error) {
      this.#db.run("ROLLBACK");
      throw error;
    }
  }

  #claimNext(name: string, now: number): AkanJob | null {
    for (;;) {
      const row = this.#claimStmt.get(this.queueName, name, now, now) as JobRow | null;
      if (!row) return null;
      const payload = SolidQueue.#payloadOf(row.payload);
      if (!payload) {
        this.#failUnreadable(row, now);
        continue;
      }
      this.#db
        .query(
          `UPDATE "_akan_solid_jobs"
           SET "status" = 'running', "attempts" = "attempts" + 1, "lockedBy" = ?, "lockedUntil" = ?, "updatedAt" = ?
           WHERE "id" = ?`,
        )
        .run(this.workerId, now + this.config.queueLeaseMs, now, row.id);
      return { id: row.id, name: row.name, data: payload.args, attemptsMade: row.attempts + 1, opts: payload.opts };
    }
  }

  static #payloadOf(text: string): JobPayload | null {
    try {
      const payload = JSON.parse(text) as Partial<JobPayload> | null;
      return payload && Array.isArray(payload.args) ? { args: payload.args, opts: payload.opts } : null;
    } catch {
      return null;
    }
  }

  #failUnreadable(row: JobRow, now: number) {
    const message = "Its payload is not the JSON of a job's arguments, so no worker can run it";
    this.logger.error(`Solid job failed ${row.name}/${row.id}: ${message}`);
    this.#db
      .query(
        `UPDATE "_akan_solid_jobs"
         SET "status" = 'failed', "lockedBy" = NULL, "lockedUntil" = NULL, "lastError" = ?, "updatedAt" = ?
         WHERE "id" = ?`,
      )
      .run(message, now, row.id);
  }

  #claimOf(job: AkanJob) {
    return [job.id, this.workerId, job.attemptsMade] as const;
  }

  async runJob(job: AkanJob, handler: (job: AkanJob) => Promise<unknown>, { onFailed }: ProcessWorkerOptions = {}) {
    const failure = await this.#runLeased(job, handler);
    if (!failure) {
      this.#complete(job);
      return;
    }
    const { error } = failure;
    const message = error instanceof Error ? (error.stack ?? error.message) : String(error);
    const now = this.now();
    const row = this.#db
      .query(
        `UPDATE "_akan_solid_jobs"
         SET "status" = CASE WHEN "attempts" >= "maxAttempts" THEN 'failed' ELSE 'pending' END,
           "runAt" = ?, "lockedBy" = NULL, "lockedUntil" = NULL, "lastError" = ?, "updatedAt" = ?
         WHERE ${ownClaim}
         RETURNING "status"`,
      )
      .get(now + QueueBackoff.delayOf(job.opts?.backoff, job.attemptsMade), message, now, ...this.#claimOf(job)) as {
      status: string;
    } | null;
    if (!row) this.#dropLate(job);
    else if (row.status === "failed") await this.#fail(job, error, message, onFailed);
  }

  async #runLeased(job: AkanJob, handler: (job: AkanJob) => Promise<unknown>): Promise<{ error: unknown } | null> {
    const renewal = setInterval(
      () => this.#renewLease(job, renewal),
      Math.max(1, Math.floor(this.config.queueLeaseMs / 3)),
    );
    try {
      await handler({ ...job, data: job.data });
      return null;
    } catch (error) {
      return { error };
    } finally {
      clearInterval(renewal);
    }
  }

  #renewLease(job: AkanJob, renewal: Timer) {
    try {
      const { changes } = this.#db
        .query(`UPDATE "_akan_solid_jobs" SET "lockedUntil" = ? WHERE ${ownClaim}`)
        .run(this.now() + this.config.queueLeaseMs, ...this.#claimOf(job));
      if (!changes) clearInterval(renewal);
    } catch (error) {
      this.logger.warn(
        `Solid job ${job.name}/${job.id} could not renew its lease: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }

  #dropLate(job: AkanJob) {
    this.logger.warn(
      `Solid job ${job.name}/${job.id} lost its lease before it settled, so this run's outcome is dropped`,
    );
  }

  // A process that died or hung mid-job never settles it, so a job past its last attempt's lease is failed here.
  async failStalled(name: string, { onFailed }: ProcessWorkerOptions = {}) {
    const now = this.now();
    const message = "Its lease ran out on the last attempt: the process running it died or stopped answering";
    const rows = this.#db
      .query(
        `UPDATE "_akan_solid_jobs"
         SET "status" = 'failed', "lockedBy" = NULL, "lockedUntil" = NULL, "lastError" = ?, "updatedAt" = ?
         WHERE "queue" = ? AND "name" = ? AND "status" = 'running' AND "lockedUntil" IS NOT NULL AND "lockedUntil" <= ?
           AND "attempts" >= "maxAttempts"
         RETURNING "id", "name", "payload", "attempts"`,
      )
      .all(message, now, this.queueName, name, now) as Pick<JobRow, "id" | "name" | "payload" | "attempts">[];
    for (const row of rows) {
      const payload = SolidQueue.#payloadOf(row.payload);
      const job = {
        id: row.id,
        name: row.name,
        data: payload?.args ?? [],
        attemptsMade: row.attempts,
        opts: payload?.opts,
      };
      await this.#fail(job, new AkanError("jobStalled", message), message, onFailed);
    }
  }

  async #fail(job: AkanJob, error: unknown, message: string, onFailed: ProcessWorkerOptions["onFailed"]) {
    this.logger.error(`Solid job failed ${job.name}/${job.id}: ${message}`);
    const remove = job.opts?.removeOnFail ?? false;
    if (remove === true) this.#db.query(`DELETE FROM "_akan_solid_jobs" WHERE "id" = ?`).run(job.id);
    else this.#trim(job.name, "failed", remove);
    await Promise.resolve(onFailed?.(job, error)).catch((hookError: unknown) =>
      this.logger.warn(`onFailed of ${job.name} threw: ${hookError instanceof Error ? hookError.message : hookError}`),
    );
  }

  #complete(job: AkanJob) {
    const remove = job.opts?.removeOnComplete ?? true;
    const { changes } =
      remove === true
        ? this.#db.query(`DELETE FROM "_akan_solid_jobs" WHERE ${ownClaim}`).run(...this.#claimOf(job))
        : this.#db
            .query(
              `UPDATE "_akan_solid_jobs" SET "status" = 'completed', "lockedBy" = NULL, "lockedUntil" = NULL, "updatedAt" = ? WHERE ${ownClaim}`,
            )
            .run(this.now(), ...this.#claimOf(job));
    if (!changes) this.#dropLate(job);
    else this.#trim(job.name, "completed", remove);
  }

  // As bullmq reads `removeOnComplete`/`removeOnFail`: `true` drops, a number keeps that many newest, `false` keeps.
  #trim(name: string, status: "completed" | "failed", remove: boolean | number) {
    if (typeof remove !== "number") return;
    this.#db
      .query(
        `DELETE FROM "_akan_solid_jobs" WHERE "id" IN (
           SELECT "id" FROM "_akan_solid_jobs" WHERE "queue" = ? AND "name" = ? AND "status" = ?
           ORDER BY "updatedAt" DESC LIMIT -1 OFFSET ?
         )`,
      )
      .run(this.queueName, name, status, Math.max(0, Math.floor(remove)));
  }

  //* Batched and yielding: an old queue may hold millions of completed rows, and bun:sqlite deletes synchronously.
  async #cleanup() {
    const expiredFailedAt = this.now() - this.config.queueFailedRetentionMs;
    for (let batch = 0; batch < 10 && !this.#closed; batch++) {
      const { changes } = this.#db
        .query(
          `DELETE FROM "_akan_solid_jobs" WHERE rowid IN (
             SELECT rowid FROM "_akan_solid_jobs"
             WHERE ("status" = 'completed' AND COALESCE(${optionOf("removeOnComplete")}, 'true') = 'true')
                OR ("status" = 'failed' AND "updatedAt" < ? AND COALESCE(${optionOf("removeOnFail")}, 'null') <> 'false')
             LIMIT 1000
           )`,
        )
        .run(expiredFailedAt);
      if (changes < 1000) return;
      await new Promise((resolve) => setTimeout(resolve, 0));
    }
  }
}
