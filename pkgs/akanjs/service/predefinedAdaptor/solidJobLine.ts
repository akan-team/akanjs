import type { Database, Statement } from "bun:sqlite";

export interface SolidJobRow {
  id: string;
  name: string;
  payload: string;
  attempts: number;
  priority: number;
  createdAt: number;
}

/** Which job of a queue runs next: the smallest priority first, then the oldest. */
export class SolidJobLine {
  //? Up to this many due jobs are sorted for the next one. A longer backlog is walked in order instead, which passes
  //? every delayed job ahead of it, so it pays only where many are due.
  static readonly #sortedJobs = 1000;
  static readonly #columns = `"id", "name", "payload", "attempts", "priority", "createdAt"`;
  static readonly #order = `ORDER BY "priority" ASC, "createdAt" ASC LIMIT 1`;
  readonly #queueName: string;
  readonly #due: Statement;
  readonly #sorted: Statement;
  readonly #walked: Statement;
  readonly #lapsed: Statement;

  constructor(db: Database, queueName: string) {
    this.#queueName = queueName;
    db.run(
      `CREATE INDEX IF NOT EXISTS "_akan_solid_jobs_order_idx"
       ON "_akan_solid_jobs" ("queue", "name", "status", "priority", "createdAt", "runAt")`,
    );
    const due = (index: string) =>
      `"_akan_solid_jobs" INDEXED BY "${index}" WHERE "queue" = ? AND "name" = ? AND "status" = 'pending' AND "runAt" <= ?`;
    this.#due = db.query(
      `SELECT count(*) AS "due" FROM (SELECT 1 FROM ${due("_akan_solid_jobs_claim_idx")} LIMIT ${SolidJobLine.#sortedJobs + 1})`,
    );
    this.#sorted = db.query(
      `SELECT ${SolidJobLine.#columns} FROM ${due("_akan_solid_jobs_claim_idx")} ${SolidJobLine.#order}`,
    );
    this.#walked = db.query(
      `SELECT ${SolidJobLine.#columns} FROM ${due("_akan_solid_jobs_order_idx")} ${SolidJobLine.#order}`,
    );
    this.#lapsed = db.query(
      `SELECT ${SolidJobLine.#columns} FROM "_akan_solid_jobs"
       WHERE "queue" = ? AND "name" = ? AND "status" = 'running'
         AND "lockedUntil" IS NOT NULL AND "lockedUntil" <= ? AND "attempts" < "maxAttempts" ${SolidJobLine.#order}`,
    );
  }

  next(name: string, now: number): SolidJobRow | null {
    const read = <Row>(statement: Statement) => statement.get(this.#queueName, name, now) as Row | null;
    const due = read<{ due: number }>(this.#due)?.due ?? 0;
    const pending = due ? read<SolidJobRow>(due > SolidJobLine.#sortedJobs ? this.#walked : this.#sorted) : null;
    const lapsed = read<SolidJobRow>(this.#lapsed);
    if (!pending || !lapsed) return pending ?? lapsed;
    return (lapsed.priority - pending.priority || lapsed.createdAt - pending.createdAt) < 0 ? lapsed : pending;
  }
}
