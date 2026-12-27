import { Database } from "bun:sqlite";
import { afterEach, describe, expect, test } from "bun:test";
import { sqliteSince } from "../../../test/sqliteSince";
import { SqliteIndexKey } from "./SqliteIndexKey";
import { SqliteRunLengths } from "./SqliteRunLengths";
import { SqliteStatistics } from "./SqliteStatistics";

const field = (name: string) => `json_extract("_doc", '$.${name}')`;
//? Before 3.46 SQLite does not say which tables are due, so each that has an index is.
const dueOnceGathered = (...tables: string[]) => (sqliteSince("3.46.0") ? [] : tables);
const sorted = `ORDER BY ${field("score")} DESC, "createdAt" DESC LIMIT 20`;

describe("SqliteStatistics", () => {
  let db: Database;

  /** `ownerOf` and `removedOf` are SQL over `i`, the number of the row. */
  const fill = (rows: number, { ownerOf = "'u' || (i % 3000)", removedOf = "i % 5 = 0" } = {}) => {
    db = new Database(":memory:");
    db.run(
      `CREATE TABLE "line" ("id" TEXT PRIMARY KEY NOT NULL, "createdAt" INTEGER NOT NULL, "removedAt" INTEGER, "_doc" TEXT NOT NULL)`,
    );
    for (const [name, columns] of [
      ["created", `"removedAt", "createdAt"`],
      ["owner", `"removedAt", ${field("owner")}, "createdAt"`],
      ["score", `"removedAt", ${field("score")}, "createdAt"`],
      ["parent", `"removedAt", ${field("parent")}, "createdAt"`],
    ])
      db.run(`CREATE INDEX "line_${name}" ON "line" (${columns})`);
    db.run(
      `INSERT INTO "line" WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < ${rows})
       SELECT printf('%024x', i), i, iif(${removedOf}, i, NULL),
         json_object('owner', ${ownerOf}, 'score', i * 7919 % 100003, 'parent', iif(i % 10 < 7, NULL, 'p' || (i / 200)))
       FROM n`,
    );
  };
  const gather = async () => {
    const statistics = new SqliteStatistics();
    const gathered = await statistics.gather(statistics.dueOf(db), async (read) => read(db));
    statistics.write(db, gathered);
    return statistics;
  };
  const statOf = (index: string) =>
    db.query<{ stat: string }, [string]>(`SELECT "stat" FROM "sqlite_stat1" WHERE "idx" = ?`).get(index)?.stat ?? "";
  const planOf = (where: string) =>
    db
      .query<{ detail: string }, []>(
        `EXPLAIN QUERY PLAN SELECT "id" FROM "line" WHERE "removedAt" IS NULL AND ${where} ${sorted}`,
      )
      .all()
      .map(({ detail }) => detail)
      .join("\n");

  afterEach(() => db?.close());

  test("a large table is counted by a sample, near what is there", async () => {
    fill(60_000);
    const statistics = await gather();
    const [rows, page, perOwner, perDate] = statOf("line_owner").split(" ").map(Number);
    expect(rows).toBeWithin(57_000, 63_001);
    expect(page).toBeGreaterThan(1000);
    expect(perOwner).toBeWithin(12, 21);
    expect(perDate).toBe(1);
    expect(statistics.liveShareOf("line")).toBeWithin(0.74, 0.86);
    expect(statistics.dueOf(db)).toEqual(dueOnceGathered("line"));
  });

  test("an owner of few rows is read through its index where the first owners in it have thousands each", async () => {
    fill(100_000, { ownerOf: "iif(i % 10 < 7, 'a' || (10 + i % 20), 'u' || (i % 9000))" });
    await gather();
    expect(planOf(`${field("owner")} = 'u77'`)).toContain("line_owner");
  });

  test("a field most rows leave empty is still selective for the rows that have it", async () => {
    fill(60_000);
    await gather();
    expect(planOf(`${field("parent")} = 'p7'`)).toContain("line_parent");
  });

  test("a value a third of the rows share is read in the order of the sort", async () => {
    fill(60_000, { ownerOf: "'u' || (i % 3)" });
    await gather();
    expect(planOf(`${field("owner")} = 'u1'`)).toContain("line_score");
  });

  test("the entries of an index that holds only some rows are counted in it, not in the table", async () => {
    fill(5000);
    const some = `${field("parent")} IS NOT NULL AND "removedAt" IS NULL`;
    db.run(`CREATE INDEX "line_some" ON "line" (${field("parent")}) WHERE ${some}`);
    const counts: string[] = [];
    const seen = new Proxy(db, {
      get: (target, key) => (sql: string) => {
        if (key !== "prepare") throw new Error(`reads by ${String(key)}`);
        if (sql.includes("count(*)") && sql.includes(some)) counts.push(sql);
        return target.prepare(sql);
      },
    });
    const statistics = new SqliteStatistics();
    statistics.write(db, await statistics.gather(["line"], async (read) => read(seen)));

    const plans = counts.map((sql) => db.query<{ detail: string }, []>(`EXPLAIN QUERY PLAN ${sql}`).all());
    expect(plans.length).toBeGreaterThan(0);
    for (const plan of plans) expect(plan.map(({ detail }) => detail).join()).toContain("line_some");
    expect(statOf("line_some")).toStartWith("1500 ");
  });

  test("an index SQLite refuses to read by its name keeps no table from being counted", async () => {
    for (const rows of [30_000, 5000]) {
      fill(rows);
      db.run(`CREATE INDEX "line_dated" ON "line" ("removedAt", ${field("owner")}) WHERE "createdAt" IS NOT NULL`);
      db.run(`CREATE INDEX "line_removed" ON "line" ("removedAt") WHERE "createdAt" IS NOT NULL`);
      db.run(`CREATE INDEX "line_day" ON "line" ("createdAt") WHERE 5 < "createdAt"`);
      const statistics = await gather();
      expect(statOf("line_owner")).toEndWith("share=80");
      for (const index of ["line_dated", "line_removed", "line_day"]) expect(statOf(index)).not.toBe("");
      expect(statistics.dueOf(db)).toEqual(dueOnceGathered("line"));
      db.close();
    }
  });

  test("rows deleted since leave no more in the count than there are", async () => {
    fill(100_000);
    db.run(`DELETE FROM "line" WHERE "createdAt" < 70000`);
    await gather();
    expect(Number(statOf("line_created").split(" ")[0])).toBeWithin(26_000, 34_001);
    db.run(`DELETE FROM "line" WHERE "createdAt" < 99000`);
    db.run(`DELETE FROM "sqlite_stat1"`);
    await gather();
    expect(statOf("line_created")).toStartWith("1001 ");
  });

  test("an index written by hand and a table without a rowid are told of too", async () => {
    fill(30_000);
    db.run(`CREATE INDEX "by_hand" ON line(createdAt DESC, id)`);
    db.run(`CREATE INDEX "by_hand_live" ON "line" ("removedAt", "createdAt" DESC)`);
    db.run(`CREATE TABLE "side" ("value" NOT NULL, "id" NOT NULL, PRIMARY KEY ("value", "id")) WITHOUT ROWID`);
    db.run(`INSERT INTO "side" SELECT "createdAt" % 100, "id" FROM "line"`);
    const statistics = await gather();
    //? Under `analysis_limit` it estimates the rows before 3.46.
    const rows = sqliteSince("3.46.0") ? "30000" : "\\d{5}";
    expect(statOf("by_hand")).toMatch(new RegExp(`^${rows} 1 1$`));
    expect(statOf("by_hand_live")).toMatch(/^30000 \d{4} each=0 empty=0 share=80$/);
    expect(statistics.dueOf(db).sort()).toEqual(dueOnceGathered("line", "side"));
    expect(statOf("side")).toMatch(new RegExp(`^${rows} \\d{3} 1$`));
    expect(statOf("line_owner")).toEndWith("share=80");
  });

  test("an index in mixed directions is counted as the ascending one is, by a sample and whole", async () => {
    for (const rows of [60_000, 5000]) {
      fill(rows);
      db.run(`CREATE INDEX "line_down" ON "line" ("removedAt", ${field("owner")}, "createdAt" DESC)`);
      await gather();
      const [down, up] = ["line_down", "line_owner"].map((name) => statOf(name).split(" "));
      expect(down).toHaveLength(7);
      expect(down?.slice(0, 2)).toEqual(up?.slice(0, 2) ?? []);
      expect(Number(down?.[2])).toBeWithin(Number(up?.[2]) / 2, Number(up?.[2]) * 2 + 1);
      db.close();
    }
  });

  test("the rows an earlier release told of are counted again, and those of this one are not", async () => {
    fill(5000);
    const statistics = await gather();
    expect(statistics.dueOf(db)).toEqual(dueOnceGathered("line"));
    db.run(`UPDATE "sqlite_stat1" SET "stat" = replace("stat", 'share=', 'live=')`);
    expect(statistics.dueOf(db)).toEqual(["line"]);
  });

  test("what 4.0.3 told of holds, and its tables are named as counted by half", async () => {
    fill(5000);
    const statistics = await gather();
    expect(statistics.halfCountedOf(db)).toEqual([]);
    db.run(`UPDATE "sqlite_stat1" SET "stat" = '5000 1000 2 1 share=80' WHERE "idx" LIKE 'line_%'`);
    expect(statistics.dueOf(db)).toEqual(dueOnceGathered("line"));
    expect(statistics.halfCountedOf(db)).toEqual(["line"]);
    statistics.recall(db);
    expect(statistics.liveShareOf("line")).toBe(0.8);
    expect(statistics.indexesOf("line")).toEqual([]);
  });

  test("a count that ends late leaves what was told meanwhile of an index built since", async () => {
    fill(5000);
    const slow = new SqliteStatistics();
    const late = await slow.gather(["line"], async (read) => read(db));
    db.run(`CREATE INDEX "line_both" ON "line" ("removedAt", ${field("owner")}, ${field("parent")})`);
    db.run(`DROP INDEX "line_score"`);
    db.run(`CREATE INDEX "line_score" ON "line" ("removedAt", ${field("parent")}, ${field("score")})`);
    db.run(`DROP INDEX "line_parent"`);
    await gather();
    const [both, score, owner] = ["line_both", "line_score", "line_owner"].map(statOf);
    db.run(`UPDATE "sqlite_stat1" SET "stat" = '1 1' WHERE "idx" = 'line_owner'`);
    slow.write(db, late);
    expect(["line_both", "line_score", "line_owner", "line_parent"].map(statOf)).toEqual([both, score, owner, ""]);
    expect(slow.indexesOf("line").map(({ name }) => name)).toContain("line_both");
  });

  test("a table that was empty when the count began keeps what was told since it filled", async () => {
    fill(1);
    db.run(`DELETE FROM "line"`);
    const slow = new SqliteStatistics();
    const late = await slow.gather(["line"], async (read) => read(db));
    db.run(`INSERT INTO "line" VALUES ('a', 1, NULL, '{}')`);
    await gather();
    const told = statOf("line_owner");
    expect(told).toContain("each=");
    slow.write(db, late);
    expect(statOf("line_owner")).toBe(told);
  });

  test("a server of 4.0.3 on the same file leaves what this one told of", async () => {
    fill(5000);
    await gather();
    for (const name of ["created", "owner", "score", "parent"])
      expect(statOf(`line_${name}`)).toMatch(/^\d+(?: \d+)+ .* share=\d+$/);
  });

  test("the rows with no value in the first column are told of an index, by a sample and whole", async () => {
    for (const rows of [60_000, 5000]) {
      fill(rows, { ownerOf: "iif(i % 1000 = 1, NULL, 'u' || (i % 3000))" });
      db.run(`CREATE INDEX "line_any" ON "line" (${field("parent")})`);
      db.run(`CREATE INDEX "line_some" ON "line" ("removedAt", ${field("parent")}) WHERE ${field("score")} >= 50000`);
      const statistics = await gather();
      const [owner, parent, any, some] = ["line_owner", "line_parent", "line_any", "line_some"].map((name) => {
        const [numbers = "", empty] = statOf(name).split(/ each=\d+ empty=(\d+)/);
        const [entries, page, each] = numbers.split(" ").map(Number);
        return { entries, page, each, empty: Number(empty) };
      });
      const near = (part: number) => [part * rows * 0.88, part * rows * 1.12 + 1] as const;
      expect(owner?.empty).toBe(rows / 1000);
      expect(parent?.empty).toBeWithin(...near(0.56));
      expect(any?.empty).toBeWithin(...near(0.7));
      expect(some?.empty).toBeWithin(...near(0.28));
      const counted = statistics.indexesOf("line").find(({ columns }) => columns[0] === field("parent"));
      expect(counted).toEqual(expect.objectContaining({ isLed: true, where: null, empty: parent?.empty }));
      db.close();
    }
  });

  test("a table whose empty rows are gone, or many by now, is told from one that holds what was counted", async () => {
    for (const [rows, empty] of [
      [60_000, 8],
      [60_000, 60],
      [5000, 60],
    ] as const) {
      const parentOf = (percent: number) => `iif(i % 100 < ${percent}, NULL, 'u' || (i % 3000))`;
      fill(rows, { ownerOf: parentOf(empty), removedOf: "0" });
      const statistics = await gather();
      const countAgain = async () => statistics.write(db, await statistics.gather(["line"], async (read) => read(db)));
      const hasMoved = () => statistics.counted.some(([table, index]) => statistics.hasMoved(db, table, index));
      const counted = statistics.indexesOf("line").find(({ columns }) => columns[0] === field("owner"));
      if (rows * empty <= 2_000_000) expect(counted?.empty).toBe((rows * empty) / 100);
      expect(hasMoved()).toBe(false);
      const fillAll = (left: number) =>
        db.run(
          `UPDATE "line" SET "_doc" = json_set("_doc", '$.owner', 'x') WHERE "id" IN (SELECT "id" FROM "line" WHERE ${field("owner")} IS NULL LIMIT -1 OFFSET ${left})`,
        );
      fillAll((rows * empty) / 300);
      expect(hasMoved()).toBe(false);
      fillAll((rows * empty) / 500);
      expect(hasMoved()).toBe(true);
      fillAll(30);
      await countAgain();
      expect(hasMoved()).toBe(false);
      db.run(`UPDATE "line" SET "_doc" = json_remove("_doc", '$.owner') WHERE "createdAt" <= 1100`);
      expect(hasMoved()).toBe(true);
      db.close();
    }
  });

  test("a value shared by more rows than a page costs is told of in full beside what SQLite is told", async () => {
    fill(60_000, { ownerOf: "'u' || (i % 3)" });
    const statistics = await gather();
    const counted = statistics.indexesOf("line").find(({ columns }) => columns[0] === field("owner"));
    expect(counted?.matches[0]).toBeWithin(13_000, 19_001);
    expect(counted?.told[0]).toBe(counted?.walk ?? 0);
    expect(counted?.walk).toBeLessThan(4000);
  });
});

describe("SqliteRunLengths", () => {
  const piece = (...lengths: number[]) =>
    lengths.flatMap((length, value) => Array.from({ length }, (_, idx) => [value, idx]));

  test("groups read to their end say how many share a value, and a wider one does not", () => {
    const runs = new SqliteRunLengths(2);
    runs.add(piece(100), false);
    expect(runs.isTold).toBe(false);
    expect(runs.matchesOf(1000)).toEqual([1000, 1]);
    runs.add(piece(4, 4, 4, 4, 1), false);
    expect(runs.isTold).toBe(true);
    expect(runs.matchesOf(1000)).toEqual([4, 1]);
  });

  test("an index read whole is told by its number of values", () => {
    const runs = new SqliteRunLengths(1);
    runs.add(piece(50, 30, 20), true);
    expect(runs.matchesOf(100)).toEqual([34]);
  });
});

describe("SqliteIndexKey", () => {
  test("an expression with commas, quotes and brackets is one column", () => {
    const expr = `json_extract("_doc", '$."a, (b"')`;
    const key = SqliteIndexKey.of("line", `CREATE INDEX "x" ON "line" ("removedAt", ${expr}) WHERE ${expr} = ')'`);
    expect(key).toEqual(expect.objectContaining({ columns: [`"removedAt"`, expr], where: `${expr} = ')'` }));
  });

  test("a definition in another form or order is not read", () => {
    expect(SqliteIndexKey.of("line", `CREATE INDEX x ON line(createdAt)`)).toBeNull();
    expect(SqliteIndexKey.of("line", `CREATE INDEX "x" ON "line" ("createdAt" DESC)`)).toBeNull();
    expect(SqliteIndexKey.of("line", `CREATE INDEX "x" ON "line" ("id" COLLATE NOCASE)`)).toBeNull();
    expect(SqliteIndexKey.of("line", `CREATE INDEX "x" ON "line" ("removedAt", "createdAt" DESC)`)).toBeNull();
  });

  test("a column that descends behind the first one is read without its direction", () => {
    const definition = `CREATE INDEX "x" ON "line" ("removedAt", "createdAt", "id" DESC)`;
    expect(SqliteIndexKey.of("line", definition)).toEqual(
      expect.objectContaining({
        columns: [`"removedAt"`, `"createdAt"`, `"id"`],
        order: [`"removedAt"`, `"createdAt"`, `"id" DESC`],
      }),
    );
  });
});
