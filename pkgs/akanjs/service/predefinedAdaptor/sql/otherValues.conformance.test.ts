import { afterAll, beforeAll, describe, expect, spyOn, test } from "bun:test";
import { ID, Int } from "akanjs/base";
import { ConstantRegistry, via } from "akanjs/constant";
import {
  by,
  createDocumentQueryHelper,
  type DatabaseCls,
  DatabaseRegistry,
  type DocumentQuery,
  DocumentSchema,
  from,
  into,
} from "akanjs/document";
import { ConformanceEnv, type SqlDriver, type SqlDriverKind } from "../../../test/conformance";
import { ListRace } from "./ListRace";
import { otherValuesOf } from "./otherValues";
import { QueryScope } from "./QueryScope";
import { firstSent, queryPlanOf, sentQueries } from "./sentStatements.fixture";
import { SqlDocumentStore } from "./SqlDocumentStore";
import type { FindManyOptions } from "./types";

const q = createDocumentQueryHelper();

class TaskInput extends via((f) => ({
  state: f(String).optional(),
  level: f(Int).optional(),
  org: f(ID),
  stage: f(String),
  rank: f(Int),
  note: f(String),
  tags: f([String]),
})) {}
class TaskObject extends via(TaskInput, () => ({})) {}
class TaskLight extends via(TaskObject, ["note"] as const, () => ({})) {}
class TaskFull extends via(TaskObject, TaskLight, () => ({})) {}
class TaskInsight extends via(TaskFull, (f) => ({ count: f(Int, { default: 0, accumulate: {} }) })) {}
const taskConstant = ConstantRegistry.buildModel("stateTask", TaskInput, TaskObject, TaskFull, TaskLight, TaskInsight, {
  TaskInput,
  TaskObject,
  TaskFull,
  TaskLight,
  TaskInsight,
});
class TaskFilter extends from(TaskFull, () => ({ query: {}, sort: {} })) {}
class TaskDoc extends by(TaskFull) {}
class TaskModel extends into(TaskDoc, TaskFilter, taskConstant, () => ({})) {}
const taskDatabase = DatabaseRegistry.buildModel(
  "stateTask",
  TaskInput as unknown as DatabaseCls<InstanceType<typeof TaskInput>>,
  TaskDoc,
  TaskModel,
  TaskObject,
  TaskInsight as unknown as Parameters<typeof DatabaseRegistry.buildModel>[5],
  TaskFilter,
);
const schema = new DocumentSchema()
  .index({ removedAt: 1, createdAt: -1, id: -1 })
  .index({ removedAt: 1, rank: -1, id: -1 })
  .index({ removedAt: 1, state: 1, createdAt: -1 })
  .index({ removedAt: 1, level: 1 })
  .index({ removedAt: 1, stage: 1 })
  .index({ removedAt: 1, org: 1, createdAt: -1, id: -1 })
  .index({ removedAt: 1, org: 1, state: 1 }, { name: "byOrgState" })
  .index({ removedAt: 1, note: 1 }, { where: { state: "open" } })
  .index({ removedAt: 1, updatedAt: -1 })
  .index({ removedAt: 1, tags: 1 });
//? As a declared sort that mixes directions has them built.
schema.indexes.push(
  { fields: { removedAt: 1, level: 1, rank: -1, id: -1 }, directed: true },
  { fields: { removedAt: 1, org: 1, level: -1, createdAt: 1, id: 1 }, name: "byOrgLevelDown", directed: true },
);

const numbers = [0, 1, 2, 5, -1, 1.5, 9007199254740991, 1e21];
const texts = ["", "done", "open", "waiting", "Open", "5", "true", "é", "가", "\uffee", "\u{1f600}", "a\nb", "'", "%"];
//? Written past the model, as rows of an earlier version of it are.
const stored = [...texts, ...numbers, null, undefined, true, false, [], ["done"], { done: true }];

const rowCount = 4000;
const idOf = (idx: number) => ((idx * 7919) % rowCount).toString(16).padStart(24, "0");
const docOf = (idx: number) => ({
  state: idx % 41 === 7 ? stored[idx % stored.length] : ["done", "done", "open", "waiting"][idx % 4],
  level: idx % 43 === 5 ? stored[(idx * 7) % stored.length] : [0, 0, 0, 1, 2][idx % 5],
  org: idx % 3 ? "o0" : `o${idx % 60}`,
  stage: idx < 400 ? "first" : idx < 2800 ? "later" : "done",
  rank: Math.floor(idx / 3),
  note: `n${idx % 11}`,
  tags: idx % 5 ? [`t${idx % 5}`] : [],
});

//? SQLite keeps a text in a date column as text, and rows of an earlier version have their dates as ISO texts.
const dateOf = (kind: SqlDriverKind, idx: number, at: number) =>
  kind === "sqlite" && idx % 23 === 4 ? new Date(Date.UTC(1990 + (idx % 40), 0, 1)).toISOString() : at;

const fill = async ({ database, kind }: SqlDriver) => {
  const batch = 500;
  const row = kind === "postgres" ? "(?, ?, ?, ?, ?::text::jsonb)" : "(?, ?, ?, ?, ?)";
  await database.transaction(async () => {
    const insert = database
      .getConnection()
      .prepare(
        `INSERT INTO "stateTask" ("id", "createdAt", "updatedAt", "removedAt", "_doc") VALUES ${new Array(batch).fill(row).join(", ")}`,
      );
    for (let at = 0; at < rowCount; at += batch)
      await insert.run(
        ...Array.from({ length: batch }, (_, offset) => at + offset).flatMap((idx) => [
          idOf(idx),
          dateOf(kind, idx, Math.floor(idx / 4)),
          dateOf(kind, idx + 1, idx),
          idx % 9 ? null : idx,
          JSON.stringify(docOf(idx)),
        ]),
      );
  });
  if (kind === "postgres") await database.getConnection().execute(`ANALYZE "stateTask"`);
  else if ("analyze" in database) await database.analyze();
};

/** The same choices on every run, each from the ones before. */
class Chance {
  #seed: number;
  constructor(seed: number) {
    this.#seed = seed;
  }
  below(limit: number) {
    this.#seed = (this.#seed + 0x6d2b79f5) | 0;
    const mixed = Math.imul(this.#seed ^ (this.#seed >>> 15), 1 | this.#seed);
    return Math.floor((((mixed ^ (mixed >>> 14)) >>> 0) / 4294967296) * limit);
  }
  of<Item>(items: readonly Item[]): Item {
    return items[this.below(items.length)];
  }
  some<Item>(items: readonly Item[], most: number): Item[] {
    return Array.from({ length: this.below(most + 1) }, () => this.of(items));
  }
}

const usual = ["done", "open", "waiting"];
const conditionOf = (chance: Chance): DocumentQuery => {
  const path = chance.of(["state", "state", "level"]);
  const own: readonly unknown[] = path === "state" ? texts : numbers;
  const most: readonly unknown[] = path === "state" ? usual : [0, 1, 2];
  return chance.of<() => DocumentQuery>([
    () => ({ [path]: q.ne(chance.of(own)) }),
    () => ({ [path]: q.ne(chance.of(stored.slice(0, texts.length + numbers.length))) }),
    () => ({ [path]: q.ne(null) }),
    () => ({ [path]: q.notOneOf([...most, ...chance.some(own, 3)]) }),
    () => ({ [path]: q.notOneOf([...most, ...chance.some(own, 24), null]) }),
    () => ({ [path]: q.notOneOf([chance.of(own), ...chance.some([...texts, ...numbers, true, false], 4)]) }),
    () => q.all({ [path]: q.notOneOf(most) }, { [path]: q.ne(chance.of(own)) }),
    () => ({ [path]: { gte: chance.of(own), ne: chance.of(own) } }),
    () => q.any({ [path]: q.notOneOf(most) }, { note: "n3" }),
    () => ({ updatedAt: q.ne(chance.of([String, Number])(chance.below(rowCount))) }),
    () => ({ createdAt: { ne: String(chance.below(40)), lt: chance.below(rowCount) } }),
  ])();
};
const besideOf = (chance: Chance): DocumentQuery =>
  chance.of<() => DocumentQuery>([
    () => ({}),
    () => ({}),
    () => ({ org: chance.of(["o0", "o3", "o9", "none"]) }),
    () => ({ org: q.oneOf(["o3", "o9", "o12"]) }),
    () => ({ org: q.ne("o0") }),
    () => ({ rank: q.gte(chance.below(1400)) }),
    () => ({ rank: q.lt(chance.below(200)) }),
    () => ({ updatedAt: q.lt(chance.below(rowCount)) }),
    () => ({ createdAt: q.gte(chance.below(rowCount / 4)) }),
    () => ({ note: `n${chance.below(12)}` }),
    () => ({ note: q.contains(String(chance.below(10))) }),
    () => ({ tags: chance.of(["t1", "t9"]) }),
    () => ({ tags: q.notOneOf(["t1", "t2"]) }),
    () => conditionOf(chance),
  ])();
const sorts: FindManyOptions["sort"][] = [
  null,
  { rank: -1 },
  { rank: 1 },
  { createdAt: 1 },
  { updatedAt: -1 },
  { state: 1 },
  { state: -1, createdAt: -1 },
  { level: -1 },
  { level: 1, rank: -1 },
  { level: -1, rank: 1 },
  { org: 1, level: -1, createdAt: 1 },
  { org: 1, createdAt: 1 },
];

const describeDriver = (kind: SqlDriverKind) => {
  describe(`a filter that leaves values out (${kind})`, () => {
    let driver: SqlDriver;
    let store: SqlDocumentStore;
    beforeAll(async () => {
      driver = await ConformanceEnv.openSqlDriver(kind);
      store = new SqlDocumentStore(driver.database, taskConstant, taskDatabase, schema, driver.dialect);
      await store.ensure();
      await fill(driver);
    });
    afterAll(async () => {
      await driver?.close();
    });

    const unraced = async <T>(run: () => Promise<T>) => {
      const spy = spyOn(QueryScope.prototype, "raceOf").mockReturnValue(null);
      try {
        return await run();
      } finally {
        spy.mockRestore();
      }
    };

    const many = (count: number) => Array.from({ length: count }, (_, idx) => `s${idx}`);
    const lists: [
      path: "state" | "level" | "updatedAt",
      op: "ne" | "notOneOf" | "oneOf",
      value: unknown,
      stretches: number | null,
    ][] = [
      ...texts.map((text): (typeof lists)[number] => ["state", "ne", text, 2]),
      ...[...numbers, true, "done"].map((value): (typeof lists)[number] => ["level", "ne", value, 2]),
      ["state", "notOneOf", texts, texts.length + 1],
      ["state", "notOneOf", ["open", null, "done", "open"], 3],
      ["state", "notOneOf", many(16), 17],
      ["state", "notOneOf", many(17), null],
      ["state", "notOneOf", ["open", "a\0b"], 2],
      ["state", "notOneOf", ["open", 5], null],
      ["state", "notOneOf", ["open", "\ud800"], null],
      ["state", "notOneOf", [], null],
      ["state", "ne", null, null],
      ["state", "ne", 5, null],
      ["level", "notOneOf", [...numbers, -0], numbers.length + 1],
      ["level", "notOneOf", ["b", "a"], null],
      ["level", "notOneOf", [0, true], null],
      ["level", "oneOf", [0], null],
      ["updatedAt", "ne", 40, 2],
      ["updatedAt", "ne", "40", 2],
    ];
    test("each row the condition holds is in one stretch, and no other row in any", async () => {
      for (const [path, op, value, count] of lists) {
        const node = { kind: "op", op, value } as const;
        const stretches = otherValuesOf(path, node, path === "state" ? "text" : "json");
        expect([path, node, stretches?.length ?? null]).toEqual([path, node, count]);
        if (!stretches) continue;
        const found: string[] = [];
        for (const stretch of stretches) found.push(...(await store.findIds(stretch)));
        const expected = await unraced(async () => await store.findIds({ [path]: node }));
        expect([node, found.toSorted()]).toEqual([node, expected.toSorted()]);
      }
    });

    test("any filter lists the rows its plain statement lists, in that order", async () => {
      const chance = new Chance(20);
      let raced = 0;
      const spy = spyOn(ListRace.prototype, "settle");
      for (let round = 0; round < 250; round++) {
        const query = q.all(conditionOf(chance), besideOf(chance));
        const sort = chance.of(sorts);
        const page = { sort, limit: chance.of([0, 1, 5, 20, 100, 200]), skip: chance.of([0, 0, 0, 3, 40, 900]) };
        const expected = await unraced(async () => await store.findIds(query, page));
        const before = spy.mock.calls.length;
        expect([query, page, await store.findIds(query, page)]).toEqual([query, page, expected]);
        if (spy.mock.calls.length > before) raced++;
      }
      spy.mockRestore();
      expect(raced).toBeGreaterThan(80);
    });

    const latest = { rank: -1 } as const;
    const pageSent = async (query: DocumentQuery, page: FindManyOptions = { sort: latest, limit: 20 }) => {
      const sent = await sentQueries(driver, async () => await store.find(query, page));
      return { count: sent.length, plan: await queryPlanOf(driver, sent[sent.length - 1]) };
    };

    test("the few rows left are read through the index of the field", async () => {
      for (const [query, index] of [
        [{ state: q.notOneOf(usual) }, "stateTask_removedAt_state_createdAt"],
        [{ state: q.notOneOf(usual), note: q.ne("n1") }, "stateTask_removedAt_state_createdAt"],
        [{ org: "o0", state: q.notOneOf(usual) }, "byOrgState"],
        [{ level: q.notOneOf([0, 1, 2]) }, "stateTask_removedAt_level"],
        [{ org: "o0", level: q.notOneOf([0, 1, 2]) }, "byOrgLevelDown"],
      ] as const) {
        const { count, plan } = await pageSent(query);
        expect(plan).toContain(index);
        expect(plan).not.toContain("stateTask_removedAt_rank_id");
        expect(count).toBeLessThanOrEqual(kind === "postgres" ? 2 : 6);
      }
    });

    test("with most rows left the list is read along its sort", async () => {
      for (const query of [{ state: q.ne("waiting") }, { state: q.ne("lost") }, { level: q.ne(2), note: q.ne("n1") }]) {
        const { count, plan } = await pageSent(query);
        expect(plan).toContain("stateTask_removedAt_rank_id");
        expect(count).toBeLessThanOrEqual(3);
      }
    });

    test("a value only the newest rows have is walked past where most rows have another", async () => {
      const page = { sort: latest, limit: 20 };
      for (const query of [{ stage: q.ne("done") }, { stage: q.notOneOf(["done", "lost"]), note: q.ne("n1") }]) {
        const list = async () => await store.find(query, page);
        const [plain] = await unraced(async () => await sentQueries(driver, list));
        const sent = await sentQueries(driver, list);
        const [last] = sent.slice(-1);
        if (kind === "postgres") expect(last).toEqual(plain);
        else expect(await queryPlanOf(driver, last)).toContain("stateTask_removedAt_rank_id");
        const passed = sent.flatMap(({ sql }) => /LIMIT (\d+)\) AS "walk"/.exec(sql)?.[1] ?? []);
        expect(passed).toEqual([kind === "postgres" ? "512" : "64"]);
      }
      const few = await pageSent({ stage: q.notOneOf(["done", "later"]) });
      expect(few.plan).toContain("stateTask_removedAt_stage");
      expect(few.plan).not.toContain("stateTask_removedAt_rank_id");
    });

    test("a date is left out as a text of digits too", async () => {
      for (const updatedAt of [q.ne("40"), { ne: "40", lt: 80 }, { ne: "40", gte: 8 }]) {
        const [query, page] = [{ updatedAt }, { sort: latest, limit: 100 }];
        const expected = await unraced(async () => await store.findIds(query, page));
        expect([query, await store.findIds(query, page)]).toEqual([query, expected]);
        expect(expected).not.toContain(idOf(40));
      }
    });

    if (kind === "postgres")
      test("a look for rows that are the newest reads the index, not the rows before them", async () => {
        const rows = 60_000;
        await driver.database.getConnection().execute(
          `INSERT INTO "stateTask" ("id", "createdAt", "updatedAt", "_doc") SELECT 'late' || i, 10000 + i, 0,
             jsonb_build_object('state', CASE WHEN i < 50000 THEN 'done' ELSE 'open' END, 'level', i / 50000, 'org', 'late', 'rank', 10000 + i, 'note', repeat('n', 200), 'tags', '[]'::jsonb)
           FROM generate_series(1, ${rows}) i`,
        );
        await driver.database.getConnection().execute(`ANALYZE "stateTask"`);
        for (const [query, index] of [
          [{ state: q.ne("done") }, "stateTask_removedAt_state_createdAt"],
          [{ state: q.notOneOf(["done", "waiting"]) }, "stateTask_removedAt_state_createdAt"],
          [{ org: "late", state: q.ne("done") }, "byOrgState"],
          [{ state: q.gt("done") }, "stateTask_removedAt_state_createdAt"],
          [{ org: "late", level: q.ne(0) }, "byOrgLevelDown"],
          [{ org: "late", level: q.gt(0) }, "byOrgLevelDown"],
        ] as const) {
          const [look] = await firstSent(driver, async () => await store.find(query, { sort: latest, limit: 20 }));
          const explained = driver.database.getConnection().prepare(`EXPLAIN ${look.sql}`);
          const plan = (await explained.all(...look.params)).map((row) => String(row["QUERY PLAN"])).join("\n");
          expect([query, plan]).toEqual([query, expect.not.stringMatching(/Seq Scan|Sort|Bitmap/)]);
          expect(plan).toContain(index);
        }
      });

    test("a filter no index knows, and one of too many values, is read as before", async () => {
      for (const query of [
        { note: q.ne("n1") },
        { state: q.ne(null) },
        { state: q.notOneOf(many(17)) },
        { tags: q.notOneOf(["t1"]) },
      ])
        expect((await pageSent(query)).count).toBe(kind === "postgres" ? 2 : 1);
    });

    test("an update of the newest match reaches that row alone", async () => {
      const query = { state: q.notOneOf(usual) };
      const newest = await store.exists(query);
      await store.updateOneByQuery(query, { note: "claimed" });
      expect(await store.findIds({ note: "claimed" })).toEqual([newest ?? ""]);
    });
  });
};

for (const kind of ConformanceEnv.sqlDrivers("sql other values")) describeDriver(kind);
