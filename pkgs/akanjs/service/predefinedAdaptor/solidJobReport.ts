import type { Database, Statement } from "bun:sqlite";
import type { FailedJob, QueueStats } from "./queue.adaptor";

interface FailedRow {
  id: string;
  name: string;
  payload: string;
  attempts: number;
  lastError: string | null;
  updatedAt: number;
}
type StatsRow = Omit<QueueStats, "name" | "oldestWaitingMs"> & { oldestAt: number | null };

/** What an operator asks of the queue's file: how long its lines are, and what failed in it. */
export class SolidJobReport {
  //? SQLite counts on the thread that answers requests, 6 ms for this many jobs, so a longer line reads as this.
  static readonly maxCount = 100_000;
  readonly #queueName: string;
  static readonly #failed = `"id" = ? AND "queue" = ? AND "name" = ? AND "status" = 'failed'`;
  readonly #stats: Statement;

  constructor(db: Database, queueName: string) {
    this.#queueName = queueName;
    const jobs = (where: string) =>
      `"_akan_solid_jobs" INDEXED BY "_akan_solid_jobs_claim_idx" WHERE "queue" = $queue AND "name" = $name AND ${where}`;
    const count = (where: string) =>
      `(SELECT count(*) FROM (SELECT 1 FROM ${jobs(where)} LIMIT ${SolidJobReport.maxCount}))`;
    this.#stats = db.query(
      `SELECT ${count(`"status" = 'pending' AND "runAt" <= $now`)} AS "waiting",
         ${count(`"status" = 'pending' AND "runAt" > $now`)} AS "delayed",
         ${count(`"status" = 'running'`)} AS "running",
         ${count(`"status" = 'failed'`)} AS "failed",
         (SELECT min("runAt") FROM ${jobs(`"status" = 'pending'`)}) AS "oldestAt"`,
    );
  }

  statsOf(name: string, now: number): QueueStats {
    const { oldestAt, ...counts } = this.#stats.get({ queue: this.#queueName, name, now }) as StatsRow;
    return { name, ...counts, oldestWaitingMs: Math.max(0, now - (oldestAt ?? now)) };
  }

  failed(db: Database, name: string, limit: number, argsOf: (payload: string) => unknown[]): FailedJob[] {
    const rows = db
      .query(
        `SELECT "id", "name", "payload", "attempts", "lastError", "updatedAt" FROM "_akan_solid_jobs"
         WHERE "queue" = ? AND "name" = ? AND "status" = 'failed' ORDER BY "updatedAt" DESC LIMIT ?`,
      )
      .all(this.#queueName, name, limit) as FailedRow[];
    return rows.map(({ payload, lastError, updatedAt, ...row }) => ({
      ...row,
      failedAt: new Date(updatedAt),
      error: lastError ?? "",
      args: argsOf(payload),
    }));
  }

  rerun(db: Database, name: string, id: string, now: number) {
    const { changes } = db
      .query(
        `UPDATE "_akan_solid_jobs" SET "status" = 'pending', "attempts" = 0, "runAt" = ?, "lastError" = NULL, "updatedAt" = ?
         WHERE ${SolidJobReport.#failed}`,
      )
      .run(now, now, id, this.#queueName, name);
    return changes > 0;
  }

  drop(db: Database, name: string, id: string) {
    const { changes } = db
      .query(`DELETE FROM "_akan_solid_jobs" WHERE ${SolidJobReport.#failed}`)
      .run(id, this.#queueName, name);
    return changes > 0;
  }
}
