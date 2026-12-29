import { Database } from "bun:sqlite";
import { describe, expect, test } from "bun:test";
import { SchemaStatements } from "./schemaStatements";

const counting = `SELECT count(*) AS "n" FROM "job" WHERE "phase" = ?`;

class Jobs {
  readonly db = new Database(":memory:", { strict: true });
  readonly statements = new SchemaStatements(this.db);

  constructor() {
    this.db.run(`CREATE TABLE "job" ("id" INTEGER PRIMARY KEY, "phase" TEXT, "at" INTEGER)`);
    const phases = Array.from({ length: 1000 }, (_, i) => (i % 100 ? "done" : "rare"));
    this.db
      .query(`INSERT INTO "job" ("phase", "at") SELECT "value", "key" FROM json_each(?)`)
      .run(JSON.stringify(phases));
  }

  addIndex() {
    this.db.run(`CREATE INDEX "job_rare" ON "job" ("at") WHERE "phase" = 'rare'`);
    this.db.run("ANALYZE");
  }

  counts() {
    return ["rare", "done", "rare"].map(
      (phase) => (this.statements.of(counting).get(phase) as { n: number }).n,
    ) as number[];
  }
}

describe("SchemaStatements", () => {
  test("keeps a statement while the schema stays as it was, whatever is written", () => {
    const jobs = new Jobs();
    const kept = jobs.statements.of(counting);
    jobs.db.run(`INSERT INTO "job" ("phase", "at") VALUES ('rare', 1001)`);
    expect(jobs.statements.of(counting)).toBe(kept);
    expect(jobs.counts()).toEqual([11, 990, 11]);
  });

  test("prepares it anew after an index is added on the connection itself", () => {
    const jobs = new Jobs();
    expect(jobs.counts()).toEqual([10, 990, 10]);
    jobs.addIndex();
    expect(jobs.counts()).toEqual([10, 990, 10]);
  });

  test("keeps none of a schema that is rolled back, whose number the next change gets", () => {
    const jobs = new Jobs();
    jobs.counts();
    jobs.db.run("BEGIN");
    jobs.db.run(`CREATE INDEX "job_at" ON "job" ("at")`);
    expect(jobs.counts()).toEqual([10, 990, 10]);
    jobs.db.run("ROLLBACK");
    jobs.db.run(`CREATE INDEX "job_rare" ON "job" ("at") WHERE "phase" = 'rare'`);
    expect(jobs.counts()).toEqual([10, 990, 10]);
  });

  test("the same within a savepoint", () => {
    const jobs = new Jobs();
    jobs.counts();
    jobs.db.run("BEGIN");
    jobs.db.run("SAVEPOINT part");
    jobs.db.run(`CREATE INDEX "job_at" ON "job" ("at")`);
    jobs.counts();
    jobs.db.run("ROLLBACK TO part");
    jobs.db.run(`CREATE INDEX "job_rare" ON "job" ("at") WHERE "phase" = 'rare'`);
    expect(jobs.counts()).toEqual([10, 990, 10]);
    jobs.db.run("COMMIT");
    expect(jobs.counts()).toEqual([10, 990, 10]);
  });

  test("keeps no more than it can hold, and goes on", () => {
    const jobs = new Jobs();
    const texts = Array.from({ length: 300 }, (_, i) => `SELECT ${i} AS "n"`);
    expect(texts.map((sql) => (jobs.statements.of(sql).get() as { n: number }).n)).toEqual(texts.map((_, i) => i));
    expect(jobs.counts()).toEqual([10, 990, 10]);
  });
});
