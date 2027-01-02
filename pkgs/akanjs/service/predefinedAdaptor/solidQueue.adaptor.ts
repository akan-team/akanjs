import type { Database } from "bun:sqlite";
import { getEnv } from "akanjs/base";
import { replicaIdxOf } from "../../common/replicaIdx";
import { adapt } from "../adapt";
import { type AkanJob, type AkanJobOptions, type AkanWorker, sendAkanIpc } from "../ipcTypes";
import { ServerHold } from "../serverHold";
import { ServerWake } from "../serverWake";
import { JobRuns } from "./jobRuns";
import type { ProcessWorkerOptions, QueueAdaptor } from "./queue.adaptor";
import { QueueBackoff } from "./queueBackoff";
import { type SolidAttempt, SolidDatabase } from "./solidDatabase";
import { SolidJobLine, type SolidJobRow } from "./solidJobLine";
import { SolidJobReport } from "./solidJobReport";
import { getSolidConfig, type SolidConfig, type SolidEnv } from "./solidSqlite";
import { SolidWorker } from "./solidWorker";

interface JobPayload {
  args: unknown[];
  opts?: AkanJobOptions;
}

//? Every claim has a name of its own: a run that lost its lease to a later claim, or to failStalled, matches no row,
//? also where the job was run again from its first attempt since.
const ownClaim = `"id" = ? AND "status" = 'running' AND "lockedBy" = ?`;
//? json_type throws on malformed JSON, so one unreadable job's row would otherwise fail every cleanup sweep.
const optionOf = (option: string) =>
  `CASE WHEN json_valid("payload") THEN json_type("payload", '$.opts.${option}') END`;

const jobSchema = [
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
  `CREATE INDEX IF NOT EXISTS "_akan_solid_jobs_claim_idx"
    ON "_akan_solid_jobs" ("queue", "name", "status", "runAt", "priority", "createdAt")`,
  SolidJobLine.schema,
];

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
  //? A finished job whose row still says running runs again once its lease is over, so its outcome outwaits a long lock.
  static readonly #settlePatienceMs = 5 * 60_000;
  /** What jobs are scheduled and claimed by; a test swaps in a clock it moves itself. */
  now = () => Date.now();
  #file!: SolidDatabase;
  #workers = new Map<string, SolidWorker>();
  readonly #runs = new JobRuns();
  readonly #claims = new WeakMap<AkanJob, string>();
  #claimNum = 0;
  /** The jobs that run here, until the file has their outcome. */
  readonly #held = new Set<AkanJob>();
  #line!: SolidJobLine;
  #report!: SolidJobReport;
  #cleanupTimer: Timer | null = null;
  #clockTimer: Timer | null = null;
  /** What the clock showed at the last three turns of a timer that goes as often as a renewal, the oldest first. */
  #readings: number[] = [];
  #unwatchWake: (() => void) | null = null;
  #closed = false;
  readonly #messageHandler = (message: unknown) => {
    if (!message || typeof message !== "object") return;
    if ((message as { type?: string }).type === "queue.wake") this.wake((message as { name?: string }).name);
  };

  override async onInit() {
    this.#file = await SolidDatabase.open(this.config as Required<SolidConfig>, jobSchema);
    this.#line = await this.#file.read((db) => new SolidJobLine(db, this.queueName));
    this.#report = await this.#file.read((db) => new SolidJobReport(db, this.queueName));
    this.#readClock();
    this.#clockTimer = setInterval(() => this.#readClock(), this.#renewalMs);
    process.on("message", this.#messageHandler);
    this.#unwatchWake = ServerWake.watch(async () => this.#nextDueAt());
    this.#cleanupTimer = setInterval(() => this.#startCleanup(), this.config.cleanupIntervalMs);
    this.#startCleanup();
  }

  #startCleanup() {
    void this.#cleanup().catch((error: unknown) => {
      if (this.#closed) return;
      this.logger.warn(`Solid job cleanup failed: ${error instanceof Error ? error.message : String(error)}`);
    });
  }

  override async onDestroy() {
    this.#closed = true;
    if (this.#cleanupTimer) clearInterval(this.#cleanupTimer);
    if (this.#clockTimer) clearInterval(this.#clockTimer);
    process.off("message", this.#messageHandler);
    this.#unwatchWake?.();
    await this.drain();
    await this.#file?.close();
  }

  get #renewalMs() {
    return Math.max(1, Math.floor(this.config.queueLeaseMs / 3));
  }

  #readClock() {
    this.#readings = [...this.#readings.slice(-2), this.now()];
  }

  //? After a sleep or a set clock every lease is over at once, though a server that lives renews within a turn of the
  //? timer. So a lease counts as let go once nobody wrote it since the oldest reading, that millisecond included.
  #lapsedBy(now: number) {
    const [oldest = now] = this.#readings;
    return Math.min(now, oldest + this.config.queueLeaseMs - 1);
  }

  drain(budgetMs = Number.POSITIVE_INFINITY): Promise<void> {
    const endWorkers = () => Promise.all([...this.#workers.values()].map((worker) => worker.close()));
    return this.#runs.settle(endWorkers, budgetMs, this.logger);
  }

  //* When the earliest waiting job of a worker here is due: a delayed or retried job starts a stopped app again, and
  //* so does one a process died holding, at the end of its lease.
  async #nextDueAt(): Promise<number | null> {
    const names = [...this.#workers.keys()];
    if (!names.length || this.#closed) return null;
    const row = (await this.#file.read((db) =>
      db
        .query(
          `SELECT MIN(CASE WHEN "status" = 'pending' THEN "runAt" ELSE "lockedUntil" END) AS "at"
         FROM "_akan_solid_jobs"
         WHERE "queue" = ? AND "name" IN (${names.map(() => "?").join(", ")})
           AND ("status" = 'pending' OR ("status" = 'running' AND "lockedUntil" IS NOT NULL))`,
        )
        .get(this.queueName, ...names),
    )) as { at: number | null } | null;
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
    await this.#file.write((db) =>
      db
        .query(
          `INSERT INTO "_akan_solid_jobs" ("id", "queue", "name", "payload", "status", "priority", "runAt", "attempts", "maxAttempts", "createdAt", "updatedAt")
         VALUES (?, ?, ?, ?, 'pending', ?, ?, 0, ?, ?, ?)`,
        )
        .run(id, this.queueName, key, payload, Number(jobOptions.priority ?? 0), runAt, maxAttempts, now, now),
    );
    this.#announce(key, id);
    return { id, name: key, data: args, attemptsMade: 0, opts: jobOptions };
  }

  #announce(name: string, jobId: string) {
    sendAkanIpc({ type: "queue.enqueued", queue: this.queueName, name, jobId });
    this.wake(name);
  }

  async stats(names: string[]) {
    return await this.#file.read(() => names.map((name) => this.#report.statsOf(name, this.now())));
  }

  async failedJobs(name: string, limit = 50) {
    const argsOf = (payload: string) => SolidQueue.#payloadOf(payload)?.args ?? [];
    return await this.#file.read((db) => this.#report.failed(db, name, limit, argsOf));
  }

  async rerunFailed(name: string, id: string) {
    const isBack = await this.#file.write((db) => this.#report.rerun(db, name, id, this.now()));
    if (isBack) this.#announce(name, id);
    return isBack;
  }

  async dropFailed(name: string, id: string) {
    return await this.#file.write((db) => this.#report.drop(db, name, id));
  }

  wake(name?: string) {
    if (name) this.#workers.get(name)?.wake();
    else for (const worker of this.#workers.values()) worker.wake();
  }

  async claimJob(name: string): Promise<AkanJob | null> {
    return await this.#file.write((db) => {
      db.run("BEGIN IMMEDIATE");
      try {
        const job = this.#claimNext(db, name, this.now());
        db.run("COMMIT");
        return job;
      } catch (error) {
        db.run("ROLLBACK");
        throw error;
      }
    });
  }

  #claimNext(db: Database, name: string, now: number): AkanJob | null {
    this.#keepHeld(db, now);
    for (;;) {
      const row = this.#line.next(name, now, this.#lapsedBy(now));
      if (!row) return null;
      const payload = SolidQueue.#payloadOf(row.payload);
      if (!payload) {
        this.#failUnreadable(db, row, now);
        continue;
      }
      this.#claimNum += 1;
      const claim = `${this.workerId}#${this.#claimNum}`;
      db.query(
        `UPDATE "_akan_solid_jobs"
           SET "status" = 'running', "attempts" = "attempts" + 1, "lockedBy" = ?, "lockedUntil" = ?, "updatedAt" = ?
           WHERE "id" = ?`,
      ).run(claim, now + this.config.queueLeaseMs, now, row.id);
      const attemptsMade = row.attempts + 1;
      const job = { id: row.id, name: row.name, data: payload.args, attemptsMade, opts: payload.opts };
      this.#claims.set(job, claim);
      return job;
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

  #failUnreadable(db: Database, row: SolidJobRow, now: number) {
    const message = "Its payload is not the JSON of a job's arguments, so no worker can run it";
    this.logger.error(`Solid job failed ${row.name}/${row.id}: ${message}`);
    db.query(
      `UPDATE "_akan_solid_jobs"
         SET "status" = 'failed', "lockedBy" = NULL, "lockedUntil" = NULL, "lastError" = ?, "updatedAt" = ?
         WHERE "id" = ?`,
    ).run(message, now, row.id);
  }

  #claimOf(job: AkanJob) {
    return [job.id, this.#claims.get(job) ?? ""] as const;
  }

  //? The clock jumps or the process stands still, and a free lane comes before the renewal: it must not find its own
  //? running jobs dead.
  #keepHeld(db: Database, now: number) {
    const keep = db.query(`UPDATE "_akan_solid_jobs" SET "lockedUntil" = ? WHERE ${ownClaim} AND "lockedUntil" <= ?`);
    for (const job of this.#held) keep.run(now + this.config.queueLeaseMs, ...this.#claimOf(job), now);
  }

  async runJob(job: AkanJob, handler: (job: AkanJob) => Promise<unknown>, options: ProcessWorkerOptions = {}) {
    this.#held.add(job);
    try {
      await this.#runHeld(job, handler, options);
    } finally {
      this.#held.delete(job);
    }
  }

  async #runHeld(job: AkanJob, handler: (job: AkanJob) => Promise<unknown>, { onFailed }: ProcessWorkerOptions) {
    const failure = await this.#runLeased(job, handler);
    if (failure === JobRuns.takenBack) {
      await this.#putBack(job);
      return;
    }
    if (!failure) {
      await this.#complete(job);
      return;
    }
    const { error } = failure;
    const message = error instanceof Error ? (error.stack ?? error.message) : String(error);
    const now = this.now();
    const row = (await this.#settle((db) =>
      db
        .query(
          `UPDATE "_akan_solid_jobs"
         SET "status" = CASE WHEN "attempts" >= "maxAttempts" THEN 'failed' ELSE 'pending' END,
           "runAt" = ?, "lockedBy" = NULL, "lockedUntil" = NULL, "lastError" = ?, "updatedAt" = ?
         WHERE ${ownClaim}
         RETURNING "status"`,
        )
        .get(now + QueueBackoff.delayOf(job.opts?.backoff, job.attemptsMade), message, now, ...this.#claimOf(job)),
    )) as { status: string } | null;
    if (!row) this.#dropLate(job);
    else if (row.status === "failed") await this.#fail(job, error, message, onFailed);
    else this.#runs.tellRetry(job, job.attemptsMade, error, this.logger);
  }

  async #settle<T>(attempt: SolidAttempt<T>) {
    return await this.#file.write(attempt, SolidQueue.#settlePatienceMs);
  }

  //? Another server claims it at once, so what the handler of a job taken back still does may overlap the next run.
  async #putBack(job: AkanJob) {
    await this.#settle((db) =>
      db
        .query(
          `UPDATE "_akan_solid_jobs"
         SET "status" = 'pending', "attempts" = "attempts" - 1, "lockedBy" = NULL, "lockedUntil" = NULL, "updatedAt" = ?
         WHERE ${ownClaim}`,
        )
        .run(this.now(), ...this.#claimOf(job)),
    );
  }

  async #runLeased(
    job: AkanJob,
    handler: (job: AkanJob) => Promise<unknown>,
  ): Promise<{ error: unknown } | typeof JobRuns.takenBack | null> {
    let renewing: Promise<void> | null = null;
    const renewal = setInterval(() => {
      renewing ??= this.#renewLease(job, renewal).finally(() => {
        renewing = null;
      });
    }, this.#renewalMs);
    try {
      const outcome = await this.#runs.outcomeOf(job, async () => await handler({ ...job, data: job.data }));
      return outcome === JobRuns.takenBack ? outcome : null;
    } catch (error) {
      return { error };
    } finally {
      clearInterval(renewal);
    }
  }

  async #renewLease(job: AkanJob, renewal: Timer) {
    try {
      const { changes } = await this.#file.write((db) =>
        db
          .query(`UPDATE "_akan_solid_jobs" SET "lockedUntil" = ? WHERE ${ownClaim}`)
          .run(this.now() + this.config.queueLeaseMs, ...this.#claimOf(job)),
      );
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
    const { message } = JobRuns.stalled();
    const rows = (await this.#file.write((db) => {
      this.#keepHeld(db, now);
      return db
        .query(
          `UPDATE "_akan_solid_jobs"
         SET "status" = 'failed', "lockedBy" = NULL, "lockedUntil" = NULL, "lastError" = ?, "updatedAt" = ?
         WHERE "queue" = ? AND "name" = ? AND "status" = 'running' AND "lockedUntil" IS NOT NULL AND "lockedUntil" <= ?
           AND "attempts" >= "maxAttempts"
         RETURNING "id", "name", "payload", "attempts"`,
        )
        .all(message, now, this.queueName, name, this.#lapsedBy(now));
    })) as Pick<SolidJobRow, "id" | "name" | "payload" | "attempts">[];
    for (const row of rows) {
      const payload = SolidQueue.#payloadOf(row.payload);
      const job = {
        id: row.id,
        name: row.name,
        data: payload?.args ?? [],
        attemptsMade: row.attempts,
        opts: payload?.opts,
      };
      await this.#fail(job, JobRuns.stalled(), message, onFailed);
    }
  }

  async #fail(job: AkanJob, error: unknown, message: string, onFailed: ProcessWorkerOptions["onFailed"]) {
    this.logger.error(`Solid job failed ${job.name}/${job.id}: ${message}`);
    const remove = job.opts?.removeOnFail ?? false;
    if (remove === true)
      await this.#settle((db) => db.query(`DELETE FROM "_akan_solid_jobs" WHERE "id" = ?`).run(job.id));
    else await this.#trim(job.name, "failed", remove);
    await Promise.resolve(onFailed?.(job, error)).catch((hookError: unknown) =>
      this.logger.warn(`onFailed of ${job.name} threw: ${hookError instanceof Error ? hookError.message : hookError}`),
    );
  }

  async #complete(job: AkanJob) {
    const remove = job.opts?.removeOnComplete ?? true;
    const { changes } = await this.#settle((db) =>
      remove === true
        ? db.query(`DELETE FROM "_akan_solid_jobs" WHERE ${ownClaim}`).run(...this.#claimOf(job))
        : db
            .query(
              `UPDATE "_akan_solid_jobs" SET "status" = 'completed', "lockedBy" = NULL, "lockedUntil" = NULL, "updatedAt" = ? WHERE ${ownClaim}`,
            )
            .run(this.now(), ...this.#claimOf(job)),
    );
    if (!changes) this.#dropLate(job);
    else await this.#trim(job.name, "completed", remove);
  }

  // As bullmq reads `removeOnComplete`/`removeOnFail`: `true` drops, a number keeps that many newest, `false` keeps.
  async #trim(name: string, status: "completed" | "failed", remove: boolean | number) {
    if (typeof remove !== "number") return;
    await this.#file.write((db) =>
      db
        .query(
          `DELETE FROM "_akan_solid_jobs" WHERE "id" IN (
           SELECT "id" FROM "_akan_solid_jobs" WHERE "queue" = ? AND "name" = ? AND "status" = ?
           ORDER BY "updatedAt" DESC LIMIT -1 OFFSET ?
         )`,
        )
        .run(this.queueName, name, status, Math.max(0, Math.floor(remove))),
    );
  }

  //* Batched and yielding: an old queue may hold millions of completed rows, and bun:sqlite deletes synchronously.
  async #cleanup() {
    const expiredFailedAt = this.now() - this.config.queueFailedRetentionMs;
    for (let batch = 0; batch < 10 && !this.#closed; batch++) {
      const { changes } = await this.#file.write((db) =>
        db
          .query(
            `DELETE FROM "_akan_solid_jobs" WHERE rowid IN (
             SELECT rowid FROM "_akan_solid_jobs"
             WHERE ("status" = 'completed' AND COALESCE(${optionOf("removeOnComplete")}, 'true') = 'true')
                OR ("status" = 'failed' AND "updatedAt" < ? AND COALESCE(${optionOf("removeOnFail")}, 'null') <> 'false')
             LIMIT 1000
           )`,
          )
          .run(expiredFailedAt),
      );
      if (changes < 1000) return;
      await new Promise((resolve) => setTimeout(resolve, 0));
    }
  }
}
