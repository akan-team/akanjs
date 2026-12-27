import { Database, type SQLQueryBindings } from "bun:sqlite";
import { afterEach, describe, expect, spyOn, test } from "bun:test";
import { ID, Int } from "akanjs/base";
import { ConstantRegistry, via } from "akanjs/constant";
import { by, type DatabaseCls, DatabaseRegistry, DocumentSchema, from, into } from "akanjs/document";
import { ConformanceEnv, type SqlDriver } from "../../../test/conformance";
import { sentQueries, type SentQuery } from "./sentStatements.fixture";
import { SqlDocumentStore } from "./SqlDocumentStore";
import type { SqliteDatabase } from "./SqliteDatabase";
import { SqliteStatistics } from "./SqliteStatistics";

class StepInput extends via((f) => ({
  code: f(String),
  owner: f(ID),
  parent: f(ID).optional(),
  phase: f(String),
  score: f(Int),
})) {}
class StepObject extends via(StepInput, () => ({})) {}
class StepLight extends via(StepObject, ["code"] as const, () => ({})) {}
class StepFull extends via(StepObject, StepLight, () => ({})) {}
class StepInsight extends via(StepFull, (f) => ({ count: f(Int, { default: 0, accumulate: {} }) })) {}
const constant = ConstantRegistry.buildModel("stepRow", StepInput, StepObject, StepFull, StepLight, StepInsight, {
  StepInput,
  StepObject,
  StepFull,
  StepLight,
  StepInsight,
});
class StepFilter extends from(StepFull, () => ({ query: {}, sort: {} })) {}
class StepDoc extends by(StepFull) {}
class StepModel extends into(StepDoc, StepFilter, constant, () => ({})) {}
const database = DatabaseRegistry.buildModel(
  "stepRow",
  StepInput as unknown as DatabaseCls<InstanceType<typeof StepInput>>,
  StepDoc,
  StepModel,
  StepObject,
  StepInsight as unknown as Parameters<typeof DatabaseRegistry.buildModel>[5],
  StepFilter,
);

const at = { createdAt: 1, id: 1 } as const;
const before = () => new DocumentSchema().index({ removedAt: 1, owner: 1, ...at }).index({ removedAt: 1, ...at });
const after = () =>
  before()
    .index({ removedAt: 1, phase: 1, ...at })
    .index({ removedAt: 1, parent: 1, ...at })
    .index({ removedAt: 1, score: 1, code: 1 })
    .index({ score: 1, phase: 1 });
const added = [
  "stepRow_removedAt_parent_createdAt_id",
  "stepRow_removedAt_phase_createdAt_id",
  "stepRow_removedAt_score_code",
  "stepRow_score_phase",
];
const newest = { sort: { createdAt: 1, id: 1 }, limit: 20 } as const;

/** What another server sees of the file each time one of this one's changes to the schema is over. */
class Beside {
  readonly seen: { names: string[]; stats: Record<string, string>; uncounted: string[]; plans: string[] }[] = [];
  readonly #db: Database;
  readonly #sent: SentQuery[];
  constructor(driver: SqlDriver, sent: SentQuery[] = []) {
    this.#db = new Database((driver.database as SqliteDatabase).config.filePath, { readonly: true, strict: true });
    this.#sent = sent;
  }
  look() {
    const names = this.#rows(
      `SELECT "name" FROM "sqlite_master" WHERE "type" = 'index' AND "tbl_name" = 'stepRow' AND "sql" IS NOT NULL ORDER BY "name"`,
    ).map(([name]) => String(name));
    const stats = this.#rows(`SELECT "idx", "stat" FROM "sqlite_stat1" WHERE "tbl" = 'stepRow'`);
    const told = new Map(stats.map(([name, stat]) => [String(name), String(stat)]));
    expect(names.filter((name) => !told.has(name))).toEqual([]);
    const uncounted = names.filter((name) => told.get(name)?.endsWith(" assumed"));
    this.seen.push({ names, stats: Object.fromEntries(told), uncounted, plans: this.plans() });
    return this.seen[this.seen.length - 1];
  }
  plans() {
    return this.#sent.map(({ sql, params }) => {
      //? A connection sees that the schema changed when it runs a statement, not when it explains one.
      this.#rows(sql, params);
      return this.#rows(`EXPLAIN QUERY PLAN ${sql}`, params)
        .map((row) => String(row[3]))
        .join("\n");
    });
  }
  close() {
    this.#db.close();
  }
  #rows(sql: string, params: unknown[] = []) {
    const statement = this.#db.prepare(sql);
    try {
      return statement.values(...(params as SQLQueryBindings[]));
    } finally {
      statement.finalize();
    }
  }
}

describe("the new indexes of a filled SQLite table", () => {
  const opened: { close: () => unknown }[] = [];
  const besides: Beside[] = [];
  afterEach(async () => {
    //? A driver removes its folder as it closes, which Windows refuses while anything there is open.
    for (const beside of besides.splice(0)) beside.close();
    for (const each of opened.splice(0).reverse()) await each.close();
  });
  const storeOf = ({ database: owner, dialect }: SqlDriver, schema: DocumentSchema) =>
    new SqlDocumentStore(owner, constant, database, schema, dialect);
  const open = async (rows: number, schema = before()) => {
    const driver = await ConformanceEnv.openSqlDriver("sqlite");
    opened.push(driver);
    const store = storeOf(driver, schema);
    await store.ensure();
    await driver.database.getConnection()
      .execute(`INSERT INTO "stepRow" ("id", "createdAt", "updatedAt", "removedAt", "_doc")
        WITH RECURSIVE n(i) AS (SELECT 0 UNION ALL SELECT i + 1 FROM n WHERE i < ${rows - 1})
        SELECT printf('%024x', i), i, i, iif(i % 10 = 9, i, NULL), json_patch(json_object('code', 'c' || i / 2,
          'owner', 'u' || i % 100, 'phase', iif(i % 3, 'open', 'done'), 'score', i * 7919 % 1000),
          iif(i % 20, '{}', json_object('parent', 'p' || i % 7))) FROM n`);
    await (driver.database as SqliteDatabase).analyze();
    return { driver, store };
  };
  const besideOf = (driver: SqlDriver, sent?: SentQuery[]) => {
    const beside = new Beside(driver, sent);
    besides.push(beside);
    const lock = driver.database.lockSchema?.bind(driver.database) as NonNullable<SqliteDatabase["lockSchema"]>;
    const spy = spyOn(driver.database as SqliteDatabase, "lockSchema").mockImplementation(async (change) => {
      const changed = await lock(change);
      beside.look();
      return changed;
    });
    opened.push({ close: () => spy.mockRestore() });
    return beside;
  };
  const siblingOf = async (driver: SqlDriver) => {
    const sibling = await driver.sibling();
    opened.push(sibling);
    return sibling;
  };
  const newIn = (names: string[]) => names.filter((name) => added.includes(name));

  test("are built one to a transaction, and those of a small table in one", async () => {
    for (const [rows, builds] of [
      [2000, [1, 2, 3, 4, 4]],
      [500, [4]],
    ] as const) {
      const { driver } = await open(rows);
      const beside = besideOf(driver);
      await storeOf(driver, after()).ensure();
      expect(beside.seen.map(({ names }) => newIn(names).length)).toEqual([...builds]);
      expect(beside.look().uncounted).toEqual([]);
    }
  });

  test("are never seen by a server beside without their figures, and all are counted once after the last", async () => {
    const { driver, store } = await open(4000);
    const sent = await sentQueries(driver, async () => {
      await store.find({}, newest);
      await store.find({ phase: "open" }, newest);
      await store.find({ phase: "open" }, { sort: { owner: 1, createdAt: 1, id: 1 }, limit: 20 });
      await store.find({ phase: "open", owner: "u7" }, newest);
      await store.find({ parent: null }, newest);
      await store.find({ parent: null, owner: "u7" }, newest);
      await store.find({ parent: "p3" }, newest);
      await store.find({ score: 7 }, newest);
      await store.find({ code: "c7" }, newest);
      await store.count({ parent: null, phase: "done" });
    });
    const beside = besideOf(driver, sent);
    const first = beside.plans();
    const gathered = spyOn(SqliteStatistics.prototype, "gather");
    await storeOf(driver, after()).ensure();
    expect(gathered.mock.calls.map(([, , index]) => index)).toEqual([
      "stepRow_removedAt_phase_createdAt_id",
      "stepRow_removedAt_parent_createdAt_id",
      "stepRow_removedAt_score_code",
      "stepRow_score_phase",
      undefined,
    ]);
    gathered.mockRestore();
    const steps = beside.seen.splice(0);
    const last = beside.look();
    expect(last.uncounted).toEqual([]);
    expect(last.plans[6]).toContain("stepRow_removedAt_parent_createdAt_id");
    expect(steps).toHaveLength(5);
    for (const [step, { plans, stats, uncounted }] of steps.entries()) {
      expect(uncounted).toHaveLength(Math.min(step + 1, 4));
      for (const name of uncounted) expect(last.stats[name]).toStartWith(stats[name].replace(/assumed$/, ""));
      for (const [idx, plan] of plans.entries()) expect([first[idx], last.plans[idx]]).toContain(plan);
    }
  });

  test("go on at the next one after a start that was broken off", async () => {
    const { driver } = await open(2000);
    const lock = driver.database.lockSchema?.bind(driver.database) as NonNullable<SqliteDatabase["lockSchema"]>;
    let steps = 0;
    const spy = spyOn(driver.database as SqliteDatabase, "lockSchema").mockImplementation(async (change) => {
      if (steps++ === 2) throw new Error("broken off");
      return await lock(change);
    });
    await expect(storeOf(driver, after()).ensure()).rejects.toThrow("broken off");
    spy.mockRestore();
    const restarted = await driver.restart();
    opened.push(restarted);
    const beside = besideOf(restarted);
    beside.look();
    await storeOf(restarted, after()).ensure();
    expect(beside.seen.map(({ names }) => newIn(names).length)).toEqual([2, 3, 4, 4]);
    expect(beside.look().uncounted).toEqual([]);
  });

  test("are counted by the next start after one that was broken off before it counted them", async () => {
    const { driver } = await open(2000);
    const spy = spyOn(driver.database as SqliteDatabase, "indexesBuilt").mockImplementation(async () => undefined);
    await storeOf(driver, after()).ensure();
    spy.mockRestore();
    const beside = besideOf(driver);
    expect(beside.look().uncounted).toEqual(added);
    const restarted = await driver.restart();
    opened.push(restarted);
    await storeOf(restarted, after()).ensure();
    expect(beside.look().uncounted).toEqual([]);
  });

  test("are each built by one of the servers that start at once", async () => {
    const { driver } = await open(3000);
    const servers = [driver, await siblingOf(driver), await siblingOf(driver)];
    const built: string[] = [];
    const namesOf = async (server: SqlDriver) => {
      const sql = `SELECT "name" FROM "sqlite_master" WHERE "type" = 'index' AND "tbl_name" = 'stepRow'`;
      return newIn(
        (await server.database.getConnection().prepare(sql).all<{ name: string }>()).map(({ name }) => name),
      );
    };
    for (const server of servers) {
      const lock = server.database.lockSchema?.bind(server.database) as NonNullable<SqliteDatabase["lockSchema"]>;
      const spy = spyOn(server.database as SqliteDatabase, "lockSchema").mockImplementation((change) =>
        lock(async () => {
          const known = await namesOf(server);
          const changed = await change();
          built.push(...(await namesOf(server)).filter((name) => !known.includes(name)));
          return changed;
        }),
      );
      opened.push({ close: () => spy.mockRestore() });
    }
    await Promise.all(servers.map((server) => storeOf(server, after()).ensure()));
    expect(built.sort()).toEqual(added);
    const beside = besideOf(driver);
    expect(beside.look().uncounted).toEqual([]);
  });

  test("leave one whose definition changed in place at every step", async () => {
    const { driver } = await open(2000, before().index({ phase: 1, owner: 1 }, { name: "stepRow_named" }));
    const beside = besideOf(driver);
    const { stats } = beside.look();
    await storeOf(driver, after().index({ phase: 1, score: 1 }, { name: "stepRow_named" })).ensure();
    expect(beside.seen).toHaveLength(7);
    for (const { names } of beside.seen) expect(names).toContain("stepRow_named");
    const counted = beside.look();
    expect(counted.uncounted).toEqual([]);
    expect(counted.stats.stepRow_named).not.toBe(stats.stepRow_named);
  });

  test("are left out as they were by a unique one the rows refuse, with the same words", async () => {
    const refused = async (rows: number) => {
      const { driver } = await open(rows);
      const beside = besideOf(driver);
      const error = await storeOf(driver, after().index({ code: 1 }, { unique: true }))
        .ensure()
        .catch((error: unknown) => error);
      expect(newIn(beside.look().names)).toEqual([]);
      return String(error);
    };
    const words = await refused(500);
    expect(words).toContain("UNIQUE constraint failed: index 'stepRow_code_unique'");
    expect(await refused(2000)).toBe(words);
  });

  test("end where one has the name of another in other letters, or of another table's", async () => {
    const { driver } = await open(2000);
    await driver.database.getConnection().execute(`CREATE TABLE "other" ("x")`);
    await driver.database.getConnection().execute(`CREATE INDEX "stepRow_taken" ON "other" ("x")`);
    const beside = besideOf(driver);
    const schema = before()
      .index({ phase: 1 }, { name: "stepRow_Named" })
      .index({ score: 1 }, { name: "stepRow_named" })
      .index({ parent: 1 }, { name: "stepRow_taken" });
    await storeOf(driver, schema).ensure();
    expect(beside.seen.at(-1)?.names.filter((name) => /named|taken/i.test(name))).toEqual(["stepRow_Named"]);
  });
});
