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
      const row = this.#claimStmt.get(this.queueName, name, now, now) as JobRow | null;
      if (!row) {
        this.#db.run("COMMIT");
        return null;
      }
      const payload = JSON.parse(row.payload) as { args: unknown[]; opts?: AkanJobOptions };
      this.#db
        .query(
          `UPDATE "_akan_solid_jobs"
           SET "status" = 'running', "attempts" = "attempts" + 1, "lockedBy" = ?, "lockedUntil" = ?, "updatedAt" = ?
           WHERE "id" = ?`,
        )
        .run(this.workerId, now + this.config.queueLeaseMs, now, row.id);
      this.#db.run("COMMIT");
      return { id: row.id, name: row.name, data: payload.args, attemptsMade: row.attempts + 1, opts: payload.opts };
    } catch (error) {
      this.#db.run("ROLLBACK");
      throw error;
    }
  }

  async runJob(job: AkanJob, handler: (job: AkanJob) => Promise<unknown>, { onFailed }: ProcessWorkerOptions = {}) {
    try {
      await handler({ ...job, data: job.data });
      this.#settle(job, "completed", job.opts?.removeOnComplete ?? true);
    } catch (error) {
      const message = error instanceof Error ? (error.stack ?? error.message) : String(error);
      const row = this.#db
        .query(`SELECT "attempts", "maxAttempts" FROM "_akan_solid_jobs" WHERE "id" = ?`)
        .get(job.id) as { attempts: number; maxAttempts: number } | null;
      const failed = !row || row.attempts >= row.maxAttempts;
      const delay = QueueBackoff.delayOf(job.opts?.backoff, row?.attempts ?? 1);
      this.#db
        .query(
          `UPDATE "_akan_solid_jobs"
           SET "status" = ?, "runAt" = ?, "lockedBy" = NULL, "lockedUntil" = NULL, "lastError" = ?, "updatedAt" = ?
           WHERE "id" = ?`,
        )
        .run(failed ? "failed" : "pending", this.now() + delay, message, this.now(), job.id);
      if (failed) await this.#fail(job, error, message, onFailed);
    }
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
      const payload = JSON.parse(row.payload) as { args: unknown[]; opts?: AkanJobOptions };
      const job = { id: row.id, name: row.name, data: payload.args, attemptsMade: row.attempts, opts: payload.opts };
      await this.#fail(job, new AkanError("jobStalled", message), message, onFailed);
    }
  }

  async #fail(job: AkanJob, error: unknown, message: string, onFailed: ProcessWorkerOptions["onFailed"]) {
    this.logger.error(`Solid job failed ${job.name}/${job.id}: ${message}`);
    this.#settle(job, "failed", job.opts?.removeOnFail ?? false);
    await Promise.resolve(onFailed?.(job, error)).catch((hookError: unknown) =>
      this.logger.warn(`onFailed of ${job.name} threw: ${hookError instanceof Error ? hookError.message : hookError}`),
    );
  }

  // As bullmq reads `removeOnComplete`/`removeOnFail`: `true` drops, a number keeps that many newest, `false` keeps.
  #settle(job: AkanJob, status: "completed" | "failed", remove: boolean | number) {
    if (remove === true) {
      this.#db.query(`DELETE FROM "_akan_solid_jobs" WHERE "id" = ?`).run(job.id);
      return;
    }
    if (status === "completed")
      this.#db
        .query(
          `UPDATE "_akan_solid_jobs" SET "status" = 'completed', "lockedBy" = NULL, "lockedUntil" = NULL, "updatedAt" = ? WHERE "id" = ?`,
        )
        .run(this.now(), job.id);
    if (typeof remove !== "number") return;
    this.#db
      .query(
        `DELETE FROM "_akan_solid_jobs" WHERE "id" IN (
           SELECT "id" FROM "_akan_solid_jobs" WHERE "queue" = ? AND "name" = ? AND "status" = ?
           ORDER BY "updatedAt" DESC LIMIT -1 OFFSET ?
         )`,
      )
      .run(this.queueName, job.name, status, Math.max(0, Math.floor(remove)));
  }

  //* Batched and yielding: an old queue may hold millions of completed rows, and bun:sqlite deletes synchronously.
  async #cleanup() {
    const expiredFailedAt = this.now() - this.config.queueFailedRetentionMs;
    for (let batch = 0; batch < 10 && !this.#closed; batch++) {
      const { changes } = this.#db
        .query(
          `DELETE FROM "_akan_solid_jobs" WHERE rowid IN (
             SELECT rowid FROM "_akan_solid_jobs"
             WHERE ("status" = 'completed' AND COALESCE(json_type("payload", '$.opts.removeOnComplete'), 'true') = 'true')
                OR ("status" = 'failed' AND "updatedAt" < ? AND COALESCE(json_type("payload", '$.opts.removeOnFail'), 'null') <> 'false')
             LIMIT 1000
           )`,
        )
        .run(expiredFailedAt);
      if (changes < 1000) return;
      await new Promise((resolve) => setTimeout(resolve, 0));
    }
  }
}
