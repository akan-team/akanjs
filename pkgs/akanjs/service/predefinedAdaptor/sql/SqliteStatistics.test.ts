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

  test("rows deleted since leave no more in the count than there are", async () => {
    fill(100_000);
    db.run(`DELETE FROM "line" WHERE "createdAt" < 70000`);
    await gather();
    expect(Number(statOf("line_created").split(" ")[0])).toBeWithin(26_000, 34_001);
    db.run(`DELETE FROM "line" WHERE "createdAt" < 99000`);
    db.run(`DELETE FROM "sqlite_stat1"`);
    await gather();
    expect(statOf("line_created")).toStartWith("1001 ");
  }, 60_000);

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
    expect(statOf("by_hand_live")).toMatch(/^30000 \d{4} share=80$/);
    expect(statistics.dueOf(db).sort()).toEqual(dueOnceGathered("line", "side"));
    expect(statOf("side")).toMatch(new RegExp(`^${rows} \\d{3} 1$`));
    expect(statOf("line_owner")).toEndWith("share=80");
  });

  test("an index SQLite refuses by its name keeps no table from being counted", async () => {
    for (const rows of [30_000, 5000]) {
      fill(rows);
      db.run(`CREATE INDEX "line_dated" ON "line" ("removedAt", ${field("owner")}) WHERE "createdAt" IS NOT NULL`);
      db.run(`CREATE INDEX "line_named" ON "line" (${field("owner")}) WHERE "createdAt" IS NOT NULL`);
      db.run(`CREATE INDEX "line_day" ON "line" ("createdAt") WHERE 5 < "createdAt"`);
      db.run(`CREATE INDEX "line_never" ON "line" ("createdAt") WHERE "createdAt" IS NULL`);
      const statistics = await gather();
      for (const index of ["line_owner", "line_dated"]) expect(statOf(index)).toEndWith("share=80");
      for (const index of ["line_named", "line_day"]) expect(statOf(index)).toMatch(/^\d{4,5} \d+$/);
      expect(statistics.dueOf(db)).toEqual(dueOnceGathered("line"));
      db.close();
    }
  });

  test("an index another process drops during the count is told nothing of, and the others are", async () => {
    const dropped = ["line_owner", "line_some", "by_hand"];
    for (const isRead of [true, false]) {
      fill(5000);
      db.run(`CREATE INDEX "line_some" ON "line" (${field("owner")}) WHERE ${field("score")} < 100`);
      db.run(`CREATE INDEX "by_hand" ON line(createdAt DESC, id)`);
      const drop = () => {
        for (const name of dropped) db.run(`DROP INDEX IF EXISTS "${name}"`);
      };
      const statistics = new SqliteStatistics();
      let reads = 0;
      const gathered = await statistics.gather(["line"], async (read) => {
        if (isRead && reads++ === 2) drop();
        return read(db);
      });
      drop();
      statistics.write(db, gathered);
      expect(dropped.map(statOf)).toEqual(["", "", ""]);
      expect(statOf("line_score")).toEndWith("share=80");
      db.close();
    }
  });

  test("an index in mixed directions is counted as the ascending one is, by a sample and whole", async () => {
    for (const rows of [60_000, 5000]) {
      fill(rows);
      db.run(`CREATE INDEX "line_down" ON "line" ("removedAt", ${field("owner")}, "createdAt" DESC)`);
      await gather();
      const [down, up] = ["line_down", "line_owner"].map((name) => statOf(name).split(" "));
      expect(down).toHaveLength(5);
      expect(down?.slice(0, 2)).toEqual(up?.slice(0, 2) ?? []);
      expect(Number(down?.[2])).toBeWithin(Number(up?.[2]) / 2, Number(up?.[2]) * 2 + 1);
      db.close();
    }
  });

  test("an index with a condition that emptied is told of as half the table until it fills again", async () => {
    fill(20_000);
    const waiting = `${field("sentAt")} IS NULL`;
    db.run(`CREATE INDEX "line_waiting" ON "line" ("createdAt") WHERE ${waiting}`);
    db.run(`CREATE INDEX "line_queue" ON "line" ("removedAt", "createdAt") WHERE ${waiting}`);
    db.run(`CREATE INDEX "line_child" ON "line" ("createdAt") WHERE ${field("parent")} IS NOT NULL`);
    const statistics = await gather();
    const look = () => {
      const turned = statistics.fullOf(db).filter((index) => statistics.hasTurned(db, index));
      if (turned.length) statistics.retell(db, turned);
      return turned.map(({ name }) => name).sort();
    };
    const told = () => db.query("SELECT * FROM sqlite_stat1 ORDER BY idx").all();
    //? In a copy: bun:sqlite leaves an EXPLAIN open, and the next change of the schema is then refused.
    const explain = (sql: string) => {
      const copy = Database.deserialize(db.serialize());
      const plan = copy.query<{ detail: string }, []>(`EXPLAIN QUERY PLAN SELECT ${sql}`).all();
      copy.close();
      return plan.map(({ detail }) => detail).join("\n");
    };
    const count = `count(*) FROM "line" WHERE +"removedAt" IS NULL AND ${waiting}`;
    const others = ["owner", "parent"].map(
      (name) => `* FROM "line" WHERE "removedAt" IS NULL AND ${field(name)} = 'u77' AND ${waiting} ${sorted}`,
    );
    const [counted, plans] = [told(), others.map(explain)];
    expect(explain(count)).toBe("SCAN line");
    expect(statistics.crowdedOf("line")).toEqual(new Set([waiting]));
    expect(look()).toEqual([]);

    const send = (left: number) =>
      db.run(`UPDATE "line" SET "_doc" = json_set("_doc", '$.sentAt', 1) WHERE "createdAt" > ${left}`);
    send(1000);
    expect(look()).toEqual([]);
    send(30);
    expect(look()).toEqual(["line_queue", "line_waiting"]);
    expect(statOf("line_waiting")).toBe("10000 1 counted=20000,1");
    expect(statOf("line_queue")).toMatch(/^10000 (\d+) 1 counted=20000,\1,1 share=80$/);
    expect(explain(count)).toMatch(/^SCAN line USING (COVERING )?INDEX line_(queue|waiting)$/);
    expect(others.map(explain)).toEqual(plans);
    expect(statistics.crowdedOf("line")).toBeUndefined();
    expect(look()).toEqual([]);

    const receive = (rows: number) =>
      db.run(`UPDATE "line" SET "_doc" = json_remove("_doc", '$.sentAt') WHERE "createdAt" <= ${rows}`);
    receive(3999);
    expect(look()).toEqual([]);
    receive(4000);
    expect(look()).toEqual(["line_queue", "line_waiting"]);
    expect(told()).toEqual(counted);
    expect(statistics.crowdedOf("line")).toEqual(new Set([waiting]));
  });

  test("the index of a larger table has emptied at a fortieth of it, and is full again at a tenth", async () => {
    fill(60_000);
    db.run(`CREATE INDEX "line_waiting" ON "line" ("createdAt") WHERE ${field("sentAt")} IS NULL`);
    const statistics = await gather();
    const look = () => {
      const turned = statistics.fullOf(db).filter((index) => statistics.hasTurned(db, index));
      if (turned.length) statistics.retell(db, turned);
      return statOf("line_waiting");
    };
    const wait = (rows: number) =>
      db.run(`UPDATE "line" SET "_doc" = json_set("_doc", '$.sentAt', iif("createdAt" <= ${rows}, NULL, 1))`);
    const seen = [1500, 1499, 5999, 6000].map((rows) => {
      wait(rows);
      return look();
    });
    expect(seen).toEqual(["60000 1", "30000 1 counted=60000,1", "30000 1 counted=60000,1", "60000 1"]);
  }, 60_000);

  test("the rows an earlier release told of are counted again, and those of this one are not", async () => {
    fill(5000);
    const statistics = await gather();
    expect(statistics.dueOf(db)).toEqual(dueOnceGathered("line"));
    db.run(`UPDATE "sqlite_stat1" SET "stat" = replace("stat", 'share=', 'live=')`);
    expect(statistics.dueOf(db)).toEqual(["line"]);
  });

  test("a table of few rows is told of as an empty one, also where an earlier release counted it", async () => {
    fill(9);
    const statistics = await gather();
    const stats = () => db.query<{ stat: string }, []>(`SELECT "stat" FROM "sqlite_stat1"`).all();
    //? Before 3.46 every table is counted at each start, so there it is told of by now.
    expect(stats().filter(({ stat }) => !stat.endsWith(" assumed"))).toEqual([]);
    statistics.assume(db, statistics.untoldOf(db));
    const told = stats();
    expect(told.map(({ stat }) => stat)).toEqual(Array(4).fill(expect.stringMatching(/^10000 .* assumed$/)));
    expect(statistics.dueOf(db)).toEqual(dueOnceGathered("line"));
    expect(statistics.isMissing(db, "line")).toBe(false);

    db.run("ANALYZE");
    expect(statistics.dueOf(db)).toEqual(["line"]);
    await gather();
    expect(stats()).toEqual(told);
  });

  test("a table counted while few rows were left in it is counted again once it is filled", async () => {
    fill(5000);
    const statistics = await gather();
    db.run(`DELETE FROM "line" WHERE "createdAt" > 9`);
    const count = async () => statistics.write(db, await statistics.gather(["line"], async (read) => read(db)));
    await count();
    expect(statOf("line_created")).toEndWith(" assumed");
    expect(statistics.filledOf(db)).toEqual([]);
    db.run(
      `INSERT INTO "line" WITH RECURSIVE n(i) AS (SELECT 10 UNION ALL SELECT i + 1 FROM n WHERE i < 1000)
       SELECT printf('%024x', i), i, NULL, '{}' FROM n`,
    );
    expect(statistics.filledOf(db)).toEqual(["line"]);
    await count();
    expect(statOf("line_created")).toStartWith("1000 ");
  });

  test("a small table with an index written by hand is not counted at every start", async () => {
    fill(9);
    db.run(`CREATE INDEX "by_hand" ON line(createdAt DESC, id)`);
    db.run("ANALYZE");
    const statistics = await gather();
    expect(statistics.dueOf(db)).toEqual(dueOnceGathered("line"));
  });

  test("a join starts from the small table where that one is asked for a value of its own", async () => {
    fill(30_000, { ownerOf: "'o' || (i % 20)" });
    db.run(`CREATE TABLE "owner" ("id" TEXT PRIMARY KEY, "createdAt" INTEGER, "removedAt" INTEGER, "_doc" TEXT)`);
    db.run(`CREATE INDEX "owner_kind" ON "owner" ("removedAt", ${field("kind")}, "createdAt")`);
    db.run(`CREATE UNIQUE INDEX "owner_code" ON "owner" (${field("code")}) WHERE "removedAt" IS NULL`);
    db.run(
      `INSERT INTO "owner" WITH RECURSIVE n(i) AS (SELECT 0 UNION ALL SELECT i + 1 FROM n WHERE i < 19)
       SELECT 'id' || i, i, NULL, json_object('code', 'o' || i, 'kind', 'k' || (i % 10)) FROM n`,
    );
    const statistics = await gather();
    statistics.assume(db, statistics.untoldOf(db));
    const of = (table: string, name: string) => `json_extract(${table}."_doc", '$.${name}')`;
    const [first] = db
      .query<{ detail: string }, []>(
        `EXPLAIN QUERY PLAN SELECT count(*) FROM "line" l JOIN "owner" o ON ${of("o", "code")} = ${of("l", "owner")}
         WHERE l."removedAt" IS NULL AND o."removedAt" IS NULL AND ${of("o", "kind")} = 'k1'`,
      )
      .all();
    expect(first?.detail).toContain("owner_kind");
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
