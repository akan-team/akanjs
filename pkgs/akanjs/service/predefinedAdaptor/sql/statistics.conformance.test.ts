import { Database, type SQLQueryBindings } from "bun:sqlite";
import { afterEach, describe, expect, spyOn, test } from "bun:test";
import { ID, Int } from "akanjs/base";
import { Logger } from "akanjs/common";
import { ConstantRegistry, via } from "akanjs/constant";
import {
  by,
  createDocumentQueryHelper,
  type DatabaseCls,
  DatabaseRegistry,
  DocumentSchema,
  from,
  into,
} from "akanjs/document";
import { ConformanceEnv, type SqlDriver, type SqlDriverKind } from "../../../test/conformance";
import { sqliteSince } from "../../../test/sqliteSince";
import { Scheduler } from "../schedule.adaptor";
import { queryPlanOf, sentQueries } from "./sentStatements.fixture";
import { SqlDocumentStore } from "./SqlDocumentStore";
import type { SqliteDatabase } from "./SqliteDatabase";
import { SqliteStatistics } from "./SqliteStatistics";

const q = createDocumentQueryHelper();

class StatInput extends via((f) => ({
  title: f(String),
  code: f(String),
  note: f(String),
  owner: f(ID),
  phase: f(String),
  score: f(Int),
  tags: f([String]),
  marks: f([String]),
})) {}
class StatObject extends via(StatInput, () => ({})) {}
class StatLight extends via(StatObject, ["title"] as const, () => ({})) {}
class StatFull extends via(StatObject, StatLight, () => ({})) {}
class StatInsight extends via(StatFull, (f) => ({ count: f(Int, { default: 0, accumulate: {} }) })) {}
const statConstant = ConstantRegistry.buildModel("statRow", StatInput, StatObject, StatFull, StatLight, StatInsight, {
  StatInput,
  StatObject,
  StatFull,
  StatLight,
  StatInsight,
});
class StatFilter extends from(StatFull, () => ({ query: {}, sort: {} })) {}
class StatDoc extends by(StatFull) {}
class StatModel extends into(StatDoc, StatFilter, statConstant, () => ({})) {}
const statDatabase = DatabaseRegistry.buildModel(
  "statRow",
  StatInput as unknown as DatabaseCls<InstanceType<typeof StatInput>>,
  StatDoc,
  StatModel,
  StatObject,
  StatInsight as unknown as Parameters<typeof DatabaseRegistry.buildModel>[5],
  StatFilter,
);
const schemaOf = () =>
  new DocumentSchema()
    .index({ removedAt: 1, createdAt: -1 })
    .index({ removedAt: 1, score: -1, createdAt: -1 })
    .index({ removedAt: 1, owner: 1, createdAt: -1 })
    .index({ removedAt: 1, phase: 1, createdAt: -1 })
    .index(
      { removedAt: 1, title: 1 },
      { name: "statRow_open", where: { phase: q.oneOf(["open", "it's (held), now"]) } },
    )
    .index({ code: 1 }, { unique: true })
    .index({ tags: 1 });

const rowCount = 4000;

const byScore = { sort: { score: -1, createdAt: -1 }, limit: 20 } as const;
const bootOn = async ({ database, dialect }: SqlDriver, schema = schemaOf()) => {
  const store = new SqlDocumentStore(database, statConstant, statDatabase, schema, dialect);
  await store.ensure();
  return store;
};
const fillEmpty = async (driver: SqlDriver, removedOf: (idx: number) => boolean) => {
  const rowOf = (idx: number) => [
    idx.toString(16).padStart(24, "0"),
    idx,
    idx,
    removedOf(idx) ? 10_000 + idx : null,
    JSON.stringify({
      title: `t${idx}`,
      code: `c${idx}`,
      note: `n${idx}`,
      owner: `u${idx % 200}`,
      phase: idx % 3 ? "open" : "done",
      score: (idx * 7919) % 1000,
      tags: [`g${idx % 50}`],
      marks: [`g${idx % 50}`],
    }),
  ];
  const batch = 500;
  const values = new Array(batch).fill("(?, ?, ?, ?, ?)").join(", ");
  await driver.database.transaction(async () => {
    const insert = driver.database
      .getConnection()
      .prepare(`INSERT INTO "statRow" ("id", "createdAt", "updatedAt", "removedAt", "_doc") VALUES ${values}`);
    for (let at = 0; at < rowCount; at += batch)
      await insert.run(...Array.from({ length: batch }, (_, idx) => rowOf(at + idx)).flat());
  });
};
const openFilled = async (kind: SqlDriverKind, removedOf: (idx: number) => boolean) => {
  const driver = await ConformanceEnv.openSqlDriver(kind);
  await bootOn(driver);
  await fillEmpty(driver, removedOf);
  if (kind === "sqlite") await (driver.database as SqliteDatabase).analyze();
  else await driver.database.getConnection().execute(`ANALYZE "statRow"`);
  return driver;
};

describe("statistics of a table with removed rows (sqlite)", () => {
  let driver: SqlDriver;
  const openStore = async (removedOf: (idx: number) => boolean) => {
    driver = await openFilled("sqlite", removedOf);
    return await bootOn(driver);
  };
  const planOf = async (run: () => Promise<unknown>) => {
    const sent = await sentQueries(driver, run);
    return await queryPlanOf(driver, sent[sent.length - 1]);
  };
  const statisticsOf = async () =>
    await driver.database
      .getConnection()
      .prepare(`SELECT "idx", "stat" FROM "sqlite_stat1" WHERE "tbl" = 'statRow' ORDER BY "idx"`)
      .all<{ idx: string; stat: string }>();

  afterEach(async () => {
    await driver?.close();
  });

  for (const [name, removedOf] of [
    ["a third removed", (idx: number) => idx % 3 === 1],
    ["none removed", () => false],
  ] as const) {
    test(`with ${name}, a selective filter is read and sorted, and a wide one is not`, async () => {
      const store = await openStore(removedOf);
      expect(await planOf(() => store.find({ owner: "u7" }, byScore))).toContain("statRow_removedAt_owner_createdAt");
      expect(await planOf(() => store.find({ phase: "open" }, byScore))).toContain("statRow_removedAt_score_createdAt");
      expect(await planOf(() => store.find({ code: q.oneOf(["c3", "c6", "c9"]) }))).toContain("statRow_code_unique");
    });

    test(`with ${name}, the newest row and the newest of a wide filter come off the index of the sort`, async () => {
      const store = await openStore(removedOf);
      const newest = "statRow_removedAt_createdAt";
      expect(await planOf(() => store.findOne({}))).toContain(newest);
      expect(await planOf(() => store.findOne({ title: q.contains("t") }))).toContain(newest);
      expect(await planOf(() => store.find({ title: q.contains("t") }, { limit: 20 }))).toContain(newest);
    });
  }

  test("a count or a write no index narrows reads the table where most rows are live, and the live ones where few are", async () => {
    const counted = (store: SqlDocumentStore) => [
      () => store.count({ note: q.contains("99") }),
      () => store.count({ marks: q.has("g3") }),
      () => store.updateManyByQuery({ marks: q.has("g3") }, { title: "t" }, { touch: false }),
    ];
    const live = await openStore((idx) => idx % 5 === 0);
    const plansOf = async (store: SqlDocumentStore) => {
      const plans: string[] = [];
      for (const run of counted(store)) plans.push(await planOf(run));
      return plans;
    };
    for (const plan of await plansOf(live)) expect(plan).toMatch(/^SCAN statRow$/m);
    expect(await live.count({ marks: q.has("g3") })).toBe(80);
    expect(await planOf(() => live.count({}))).toContain("COVERING INDEX");
    expect(await planOf(() => live.count({ owner: "u7" }))).toContain("statRow_removedAt_owner_createdAt");
    await driver.close();

    const removed = await openStore((idx) => idx % 10 !== 3);
    for (const plan of await plansOf(removed)) expect(plan).toContain("(removedAt=?)");
  });

  test("an index a new release adds to a filled table has statistics once the boot is done", async () => {
    await openStore(() => false);
    driver = await driver.restart();
    const store = await bootOn(driver, schemaOf().index({ removedAt: 1, code: 1 }));
    const added = (await statisticsOf()).find(({ idx }) => idx === "statRow_removedAt_code");
    expect(added?.stat).toBe("4000 736 1 share=100");
    expect(await planOf(() => store.find({}, { limit: 20 }))).toContain("statRow_removedAt_createdAt");
  });

  test("a server beside a new release never sees the index that one adds without its statistics", async () => {
    const store = await openStore(() => false);
    const [page] = await sentQueries(driver, () => store.find({}, { limit: 20 }));
    const database = driver.database as SqliteDatabase;
    const beside = new Database(database.config.filePath, { readonly: true, strict: true });
    const rowsOf = (sql: string) => {
      const statement = beside.prepare(sql);
      const rows = statement.values(...((page?.params ?? []) as SQLQueryBindings[]));
      statement.finalize();
      return rows;
    };
    const planBeside = () => {
      //? A connection sees that the schema changed when it runs a statement, not when it explains one.
      rowsOf(`${page?.sql}`);
      return String(rowsOf(`EXPLAIN QUERY PLAN ${page?.sql}`).at(0)?.at(3));
    };
    expect(planBeside()).toContain("statRow_removedAt_createdAt");
    const plans: string[] = [];
    const lockSchema = database.lockSchema.bind(database);
    const spy = spyOn(database, "lockSchema").mockImplementation(async (change) => {
      const changed = await lockSchema(change);
      plans.push(planBeside());
      return changed;
    });
    await bootOn(driver, schemaOf().index({ removedAt: 1, code: 1 }));
    await bootOn(driver, schemaOf().index({ phase: 1, code: 1 }));
    spy.mockRestore();
    plans.push(planBeside());
    beside.close();
    expect(plans.length).toBeGreaterThan(2);
    for (const plan of plans) expect(plan).toContain("statRow_removedAt_createdAt");
  });

  test("a boot asks for the statistics of one table at a time, never with the indexes of all of them", async () => {
    await openStore(() => false);
    const prepared = spyOn(Database.prototype, "prepare");
    await driver.database.indexesBuilt?.("statRow");
    const asked = prepared.mock.calls.map(([sql]) => String(sql)).filter((sql) => sql.includes(`"sqlite_stat1"`));
    prepared.mockRestore();
    expect(asked.length).toBeGreaterThan(0);
    for (const sql of asked) expect(await queryPlanOf(driver, { sql, params: [] })).toBe("SCAN sqlite_stat1");
  });

  test("a table that fills after the boot reads a selective filter through its index before any statistics", async () => {
    driver = await ConformanceEnv.openSqlDriver("sqlite");
    const store = await bootOn(driver, schemaOf().index({ owner: 1, note: 1 }));
    await fillEmpty(driver, () => false);
    const byNote = { sort: { score: -1, createdAt: -1 }, limit: 20 } as const;
    const plan = await planOf(() => store.find({ owner: "u7", note: "n7" }, byNote));
    expect(plan).toContain("statRow_owner_note");
    expect(await planOf(() => store.find({}, byScore))).toContain("statRow_removedAt_score_createdAt");
    expect((await statisticsOf()).every(({ stat }) => / assumed$/.test(stat))).toBe(true);

    await (driver.database as SqliteDatabase).analyze();
    expect((await statisticsOf()).some(({ stat }) => / assumed$/.test(stat))).toBe(false);
    expect(await planOf(() => store.find({ owner: "u7", note: "n7" }, byNote))).toContain("statRow_owner_note");
  });

  test("a table first made in a transaction is told of there, and outside once it is stored", async () => {
    driver = await ConformanceEnv.openSqlDriver("sqlite");
    const database = driver.database as SqliteDatabase;
    const made = database.transaction(async () => await bootOn(driver));
    const store = await Promise.race([made, Bun.sleep(3000)]);
    if (!store) throw new Error("the transaction waits for itself");
    expect((await statisticsOf()).length).toBeGreaterThan(0);
    await fillEmpty(driver, () => false);
    await database.transaction(async () => await database.analyze());
    expect(await planOf(() => store.find({ owner: "u7" }, byScore))).toContain("statRow_removedAt_owner_createdAt");
    const vacuumed = database.transaction(async () => await database.vacuum()).catch(String);
    expect(await Promise.race([vacuumed, Bun.sleep(3000)])).toContain("cannot VACUUM from within a transaction");
  });

  test("a table that fills after the boot is told what it holds within a minute, and one of few rows is left", async () => {
    const registered = spyOn(Scheduler.prototype, "registerInterval");
    driver = await ConformanceEnv.openSqlDriver("sqlite");
    const everyMinute = registered.mock.calls.find(([key]) => key === SqliteStatistics.intervalKey)?.[2];
    registered.mockRestore();
    const store = await bootOn(driver);
    //? Written in SQL, a filter is read as SQLite plans it by itself, without a look at both ways.
    const openPage = () => store.find(q.all({ phase: "open" }, q.raw("1 = 1")), byScore);
    for (let idx = 0; idx < 20; idx++)
      await store.create({ title: "t", code: `x${idx}`, note: "n", owner: "u", phase: "open", score: 1, tags: [] });
    await everyMinute?.();
    expect((await statisticsOf()).every(({ stat }) => / assumed$/.test(stat))).toBe(true);

    await fillEmpty(driver, () => false);
    expect(await planOf(openPage)).toContain("statRow_removedAt_phase_createdAt");
    await everyMinute?.();
    expect(await planOf(openPage)).toContain("statRow_removedAt_score_createdAt");
    expect(await planOf(() => store.find({ owner: "u7" }, byScore))).toContain("statRow_removedAt_owner_createdAt");
    const gathered = await statisticsOf();
    expect(gathered.some(({ stat }) => / assumed$/.test(stat))).toBe(false);
    await everyMinute?.();
    expect(await statisticsOf()).toEqual(gathered);
  });

  test("an index whose condition always holds keeps no table from being counted, and says nothing", async () => {
    const [registered, warned] = [spyOn(Scheduler.prototype, "registerInterval"), spyOn(Logger.prototype, "warn")];
    const schema = () =>
      schemaOf()
        .index({ createdAt: -1 }, { name: "statRow_dated", where: { createdAt: q.ne(null) } })
        .index({ removedAt: 1, updatedAt: -1 }, { name: "statRow_touched", where: q.exists("updatedAt") })
        .index({ score: 1 }, { name: "statRow_any", where: { phase: q.notOneOf([]) } });
    driver = await ConformanceEnv.openSqlDriver("sqlite");
    const everyMinute = registered.mock.calls.find(([key]) => key === SqliteStatistics.intervalKey)?.[2];
    await bootOn(driver, schema());
    await fillEmpty(driver, () => false);
    await everyMinute?.();
    const told = async () => (await statisticsOf()).filter(({ stat }) => !/ assumed$/.test(stat)).map(({ idx }) => idx);
    const names = ["statRow_dated", "statRow_touched", "statRow_any", "statRow_removedAt_owner_createdAt"];
    expect(await told()).toEqual(expect.arrayContaining(names));
    await (driver.database as SqliteDatabase).analyze();
    driver = await driver.restart();
    const store = await bootOn(driver, schema());
    expect(await told()).toEqual(expect.arrayContaining(names));
    expect(warned.mock.calls.map(([text]) => String(text)).filter((text) => text.includes("statistics"))).toEqual([]);
    expect(await store.count({ createdAt: q.ne(null) })).toBe(rowCount);
    expect(await store.find({ createdAt: q.ne(null) }, byScore)).toHaveLength(20);
    for (const spy of [registered, warned]) spy.mockRestore();
  });

  test("what was assumed of an empty table gives way to its rows at the next boot", async () => {
    driver = await ConformanceEnv.openSqlDriver("sqlite");
    await bootOn(driver);
    await fillEmpty(driver, () => false);
    driver = await driver.restart();
    await bootOn(driver);
    expect((await statisticsOf()).find(({ idx }) => idx === "statRow_removedAt_owner_createdAt")?.stat).toBe(
      "4000 736 20 1 share=100",
    );
  });

  test("others go on while a large table is counted, which one statement over all of it does not let them", async () => {
    driver = await ConformanceEnv.openSqlDriver("sqlite");
    await bootOn(driver);
    const connection = driver.database.getConnection();
    await connection.execute(
      `INSERT INTO "statRow" ("id", "createdAt", "updatedAt", "removedAt", "_doc")
       WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 250000)
       SELECT printf('%024x', i), i, i, NULL, json_object('title', 't' || i, 'code', 'c' || i, 'note', 'n', 'owner', 'u' || (i % 5000), 'phase', iif(i % 3, 'open', 'done'), 'score', i * 7919 % 1009, 'tags', json('[]')) FROM n`,
    );
    //? In time on the processor: a pause of the machine is no stop of this process's own.
    const worked = () => {
      const { user, system } = process.cpuUsage();
      return (user + system) / 1_000;
    };
    const longestStop = async (run: () => Promise<unknown>) => {
      let [last, longest, isOver] = [worked(), 0, false];
      const goRound = () => {
        longest = Math.max(longest, worked() - last);
        last = worked();
        if (!isOver) setImmediate(goRound);
      };
      setImmediate(goRound);
      await run();
      await new Promise((resolve) => setImmediate(resolve));
      isOver = true;
      return longest;
    };
    //? A boot that gathered left its limit on the connection, and before 3.46 every boot gathers.
    await connection.execute("PRAGMA analysis_limit = 0");
    const whole = await longestStop(() => connection.execute(`ANALYZE "statRow"`));
    const stops: number[] = [];
    for (let round = 0; round < 3; round++) {
      await connection.execute(`DELETE FROM "sqlite_stat1"`);
      await connection.execute(`ANALYZE sqlite_schema`);
      stops.push(await longestStop(() => (driver.database as SqliteDatabase).analyze()));
      expect((await statisticsOf()).length).toBeGreaterThan(5);
    }
    expect(Math.min(...stops)).toBeLessThan(whole / 2);
  }, 120_000);

  test("the statistics count live rows alone, and a later boot leaves them", async () => {
    await openStore((idx) => idx % 2 === 1);
    const gathered = await statisticsOf();
    expect(Object.fromEntries(gathered.map(({ idx, stat }) => [idx, stat]))).toEqual({
      sqlite_autoindex_statRow_1: "4000 1",
      statRow_code_unique: "4000 1",
      statRow_open: expect.stringMatching(/^\d+ 520 1 share=50$/),
      statRow_removedAt_createdAt: "4000 520 1 share=50",
      statRow_removedAt_owner_createdAt: "4000 520 20 1 share=50",
      statRow_removedAt_phase_createdAt: "4000 520 520 1 share=50",
      statRow_removedAt_score_createdAt: "4000 520 4 1 share=50",
    });
    const kept = "4000 500 1 share=50";
    await driver.database
      .getConnection()
      .execute(`UPDATE "sqlite_stat1" SET "stat" = ? WHERE "idx" = 'statRow_removedAt_createdAt'`, [kept]);
    driver = await driver.restart();
    await bootOn(driver);
    //? Before 3.46 every boot gathers them again (`SqliteStatistics`).
    expect((await statisticsOf()).find(({ idx }) => idx === "statRow_removedAt_createdAt")?.stat).toBe(
      sqliteSince("3.46.0") ? kept : "4000 520 1 share=50",
    );
  });
});

describe.skipIf(!ConformanceEnv.sqlDrivers("statistics").includes("postgres"))(
  "statistics of a table with removed rows (postgres)",
  () => {
    let driver: SqlDriver;
    const pagePlan = async (store: SqlDocumentStore, query = {}) =>
      await queryPlanOf(driver, (await sentQueries(driver, () => store.find(query, byScore)))[0]);
    const byScoreIndex = /using "statRow_removedAt_score_createdAt"/;

    afterEach(async () => {
      await driver?.close();
    });

    test("a page reads the index of its sort, not another one that leads with removedAt", async () => {
      driver = await openFilled("postgres", (idx) => idx % 3 === 1);
      expect(await pagePlan(await bootOn(driver))).toMatch(byScoreIndex);
    });

    test("a table an earlier release made and filled is told at the next boot, once", async () => {
      driver = await openFilled("postgres", (idx) => idx % 3 === 1);
      const connection = driver.database.getConnection();
      const optionsOf = async () =>
        await connection
          .prepare(
            `SELECT a.attoptions::text AS "options", s.n_distinct AS "distinct" FROM pg_attribute a JOIN pg_stats s ON s.tablename = 'statRow' AND s.attname = a.attname AND s.schemaname = current_schema() WHERE a.attrelid = to_regclass('"statRow"') AND a.attname = 'removedAt'`,
          )
          .get<{ options: string | null; distinct: number }>();
      await connection.execute(`ALTER TABLE "statRow" ALTER COLUMN "removedAt" RESET (n_distinct)`);
      await connection.execute(`ANALYZE "statRow" ("removedAt")`);
      expect((await optionsOf())?.distinct).not.toBe(1);
      const store = await bootOn(driver);
      expect(await optionsOf()).toEqual({ options: expect.stringContaining("n_distinct=1"), distinct: 1 });
      expect(await pagePlan(store)).toMatch(byScoreIndex);
    });

    test("a list of one value reads a page as that value does", async () => {
      driver = await openFilled("postgres", (idx) => idx % 3 === 1);
      const store = await bootOn(driver);
      const pageOf = async (query: Parameters<typeof store.find>[0]) =>
        await queryPlanOf(driver, (await sentQueries(driver, () => store.find(query, { limit: 20 })))[0]);
      const plan = await pageOf({ phase: q.oneOf(["open"]) });
      expect(plan).toContain("statRow_removedAt_phase_createdAt");
      expect(plan).not.toMatch(/(?<!Incremental )Sort {2}\(/);
    });
  },
);
