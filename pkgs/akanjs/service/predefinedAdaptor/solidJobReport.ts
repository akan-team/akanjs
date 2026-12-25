import type { Database, Statement } from "bun:sqlite";
import type { QueueStats } from "./queue.adaptor";

type StatsRow = Omit<QueueStats, "name" | "oldestWaitingMs"> & { oldestAt: number | null };

/** What an operator asks of the queue's file: how long its lines are. */
export class SolidJobReport {
  //? SQLite counts on the thread that answers requests, 6 ms for this many jobs, so a longer line reads as this.
  static readonly maxCount = 100_000;
  readonly #queueName: string;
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
}
