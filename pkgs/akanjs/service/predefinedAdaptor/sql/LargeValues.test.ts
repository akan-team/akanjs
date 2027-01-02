import { Database } from "bun:sqlite";
import { afterEach, describe, expect, test } from "bun:test";
import { LargeValues } from "./LargeValues";
import { SqliteStatistics } from "./SqliteStatistics";

const sampleOf = (parts: [value: unknown, rows: number][]) =>
  parts.flatMap(([value, rows]) => Array.from({ length: rows }, () => value));

describe("LargeValues", () => {
  test("knows the share of a value many rows have, and of every other that it is small", () => {
    const sampled = sampleOf([
      ["big", 300],
      [7, 100],
      [true, 60],
      [null, 32],
      ["few", 20],
    ]);
    for (const large of [
      LargeValues.ofSample(sampled),
      LargeValues.ofRecord(`9 1 ${LargeValues.ofSample(sampled).record}`),
    ]) {
      expect(large?.shareOf("big")).toBeCloseTo(300 / 512, 1);
      expect(large?.shareOf(7)).toBeCloseTo(100 / 512, 1);
      expect(large?.shareOf(true)).toBeCloseTo(60 / 512, 1);
      expect(large?.shareOf("few")).toBe(0);
      expect(large?.shareOf("unseen")).toBe(0);
    }
  });

  test("knows nothing of a value it cannot compare, by few rows, and by no record", () => {
    const large = LargeValues.ofSample(sampleOf([["a", 512]]));
    for (const value of [null, undefined, new Date(0), ["a"], { a: 1 }, 7n]) expect(large.shareOf(value)).toBeNull();
    const few = LargeValues.ofSample(sampleOf([["a", 255]]));
    expect([few.shareOf("a"), few.shareOf("b")]).toEqual([null, null]);
    expect(LargeValues.ofRecord(`9 1 ${few.record}`)?.shareOf("b")).toBeNull();
    expect(LargeValues.ofRecord("200000 300 2")).toBeNull();
  });

  test("writes no value of a row down", () => {
    const { record } = LargeValues.ofSample(sampleOf([["a secret name", 512]]));
    expect(record).toMatch(/^large=[a-z0-9]+:100$/);
    expect(LargeValues.ofSample(sampleOf([[null, 512]])).record).toBe("large=-");
  });
});

describe("the large values of a table that is counted", () => {
  let db: Database | undefined;
  afterEach(() => db?.close());
  const room = `json_extract("_doc", '$.room')`;
  /** `roomOf` is SQL over `i`, the place of the row. */
  const fill = (roomOf: string) => {
    db = new Database(":memory:");
    db.run(`CREATE TABLE "line" ("id" TEXT PRIMARY KEY NOT NULL, "removedAt" INTEGER, "_doc" TEXT NOT NULL)`);
    db.run(`CREATE INDEX "line_room" ON "line" (${room}, "id")`);
    db.run(
      `INSERT INTO "line" WITH RECURSIVE n(i) AS (SELECT 0 UNION ALL SELECT i + 1 FROM n WHERE i < 59999)
       SELECT printf('%024x', i), NULL, json_object('room', ${roomOf}) FROM n`,
    );
    return db;
  };
  const gather = async (db: Database) => {
    const statistics = new SqliteStatistics();
    statistics.write(db, await statistics.gather(["line"], async (read) => read(db)));
    const [told] = statistics.toldOf("line")?.values() ?? [];
    return told?.large;
  };

  test("are found wherever in the table their rows lie together", async () => {
    const large = await gather(fill("iif(i % 12000 < 6000, 'together' || (i / 12000), 'r' || (i % 600))"));
    for (const at of [0, 1, 2, 3, 4]) expect(large?.shareOf(`together${at}`)).toBeWithin(0.08, 0.121);
    expect(large?.shareOf("r7")).toBe(0);
  });

  test("are counted by the rows that are left where many were deleted", async () => {
    const db = fill("iif(i < 30000, 'old', iif(i < 45000, 'mid', 'new'))");
    db.run(`DELETE FROM "line" WHERE ${room} = 'old' AND rowid % 10 > 0`);
    const large = await gather(db);
    expect(large?.shareOf("old")).toBeWithin(0.06, 0.13);
    expect(large?.shareOf("mid")).toBeWithin(0.4, 0.51);
    expect(large?.shareOf("new")).toBeWithin(0.4, 0.51);
  });

  test("change no plan of SQLite, which skips them", async () => {
    const db = fill("iif(i % 5 < 3, 'big', 'r' || (i % 40))");
    await gather(db);
    const planOf = () =>
      db.query(`EXPLAIN QUERY PLAN SELECT count(*) FROM "line" WHERE "removedAt" IS NULL AND ${room} = 'r1'`).all();
    const statOf = () =>
      db.query<{ stat: string }, []>(`SELECT "stat" FROM "sqlite_stat1" WHERE "idx" = 'line_room'`).get();
    const [plan, stat] = [planOf(), statOf()?.stat ?? ""];
    expect(stat).toContain(" large=");
    db.run(`UPDATE "sqlite_stat1" SET "stat" = ? WHERE "idx" = 'line_room'`, [stat.replace(/ large=\S+/, "")]);
    db.run("ANALYZE sqlite_schema");
    expect(planOf()).toEqual(plan);
  });
});
