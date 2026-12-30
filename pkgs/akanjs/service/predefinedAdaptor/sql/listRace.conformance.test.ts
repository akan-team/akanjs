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
import { ConformanceEnv, type SqlDriver, type SqlDriverKind, type SqlDriverOptions } from "../../../test/conformance";
import { ListRace } from "./ListRace";
import { QueryScope } from "./QueryScope";
import { firstSent, queryPlanOf, sentQueries } from "./sentStatements.fixture";
import { SqlDocumentStore } from "./SqlDocumentStore";
import type { FindManyOptions } from "./types";

const q = createDocumentQueryHelper();

class RacePlace extends via((f) => ({ city: f(String) })) {}
class RaceInput extends via((f) => ({
  code: f(String),
  owner: f(ID),
  phase: f(String),
  startAt: f(Int),
  nextAt: f(Int).optional(),
  expireAt: f(Int),
  dueAt: f(Int),
  note: f(String),
  tags: f([String]),
  place: f(RacePlace),
})) {}
class RaceObject extends via(RaceInput, () => ({})) {}
class RaceLight extends via(RaceObject, ["code"] as const, () => ({})) {}
class RaceFull extends via(RaceObject, RaceLight, () => ({})) {}
class RaceInsight extends via(RaceFull, (f) => ({
  count: f(Int, { default: 0, accumulate: {} }),
})) {}
const raceConstant = ConstantRegistry.buildModel("raceRow", RaceInput, RaceObject, RaceFull, RaceLight, RaceInsight, {
  RaceInput,
  RaceObject,
  RaceFull,
  RaceLight,
  RaceInsight,
});
class RaceFilter extends from(RaceFull, () => ({ query: {}, sort: {} })) {}
class RaceDoc extends by(RaceFull) {}
class RaceModel extends into(RaceDoc, RaceFilter, raceConstant, () => ({})) {}
const raceDatabase = DatabaseRegistry.buildModel(
  "raceRow",
  RaceInput as unknown as DatabaseCls<InstanceType<typeof RaceInput>>,
  RaceDoc,
  RaceModel,
  RaceObject,
  RaceInsight as unknown as Parameters<typeof DatabaseRegistry.buildModel>[5],
  RaceFilter,
);
const schema = new DocumentSchema()
  .index({ removedAt: 1, createdAt: -1 })
  .index({ removedAt: 1, startAt: -1, id: -1 })
  .index({ removedAt: 1, nextAt: 1 })
  .index({ removedAt: 1, expireAt: 1 })
  .index({ removedAt: 1, phase: 1 })
  .index({ removedAt: 1, owner: 1, createdAt: -1 })
  .index({ removedAt: 1, dueAt: 1 }, { where: { phase: "open" } })
  .index({ code: 1 }, { unique: true });

const rowCount = 5000;
const idOf = (idx: number) => ((idx * 7919) % rowCount).toString(16).padStart(24, "0");
const docOf = (idx: number) => ({
  code: `c${idx}`,
  owner: `u${idx % 500}`,
  phase: idx % 1000 === 7 ? "stuck" : idx % 2 ? "open" : "done",
  startAt: Math.floor(idx / 3),
  ...(idx % 10 ? { nextAt: (idx * 3571) % rowCount } : {}),
  expireAt: idx,
  dueAt: (idx * 3571) % rowCount,
  note: `n${idx % 7}`,
  tags: idx % 5 ? [`t${idx % 5}`, "all"] : [],
  place: { city: `c${idx % 3}` },
});
const latest = { startAt: -1 } as const;

const fill = async ({ database, kind }: SqlDriver) => {
  const batch = 500;
  await database.transaction(async () => {
    const insert = database
      .getConnection()
      .prepare(
        `INSERT INTO "raceRow" ("id", "createdAt", "updatedAt", "removedAt", "_doc") VALUES ${new Array(batch).fill("(?, ?, ?, ?, ?)").join(", ")}`,
      );
    for (let at = 0; at < rowCount; at += batch)
      await insert.run(
        ...Array.from({ length: batch }, (_, offset) => at + offset).flatMap((idx) => [
          idOf(idx),
          Math.floor(idx / 4),
          idx,
          idx % 9 ? null : idx,
          JSON.stringify(docOf(idx)),
        ]),
      );
  });
  if (kind === "postgres") await database.getConnection().execute(`ANALYZE "raceRow"`);
  else if ("analyze" in database) await database.analyze();
};

const describeDriver = (kind: SqlDriverKind, storage: string, options: SqlDriverOptions = {}) => {
  describe(`a sorted list with a range in its filter (${kind}, ${storage})`, () => {
    let driver: SqlDriver;
    let store: SqlDocumentStore;
    beforeAll(async () => {
      driver = await ConformanceEnv.openSqlDriver(kind, options);
      store = new SqlDocumentStore(driver.database, raceConstant, raceDatabase, schema, driver.dialect);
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
    const pageSent = async (run: () => Promise<unknown>) => {
      const sent = await firstSent(driver, run);
      return { looks: sent.slice(0, -1), plan: await queryPlanOf(driver, sent[sent.length - 1]) };
    };

    const filters: [name: string, query: DocumentQuery][] = [
      ["nothing", { nextAt: q.lt(0) }],
      ["a few", { nextAt: q.lte(30) }],
      ["a fifth", { nextAt: q.lte(1000) }],
      ["every row with a value", { nextAt: q.gte(0) }],
      ["a few, with a condition no index holds", { nextAt: q.lte(300), note: "n3" }],
      ["most, with a condition no index holds", { nextAt: q.gte(100), note: q.ne("n3") }],
      ["the oldest", { expireAt: q.lte(400) }],
      ["a stretch of the oldest", { expireAt: q.between(100, 2100) }],
      ["one field from both sides", q.all({ expireAt: q.gte(4000) }, { expireAt: q.lt(4200) })],
      ["two ranges", { nextAt: q.lte(2500), expireAt: q.gte(4900) }],
      ["two wide ranges", { nextAt: q.gte(10), expireAt: q.gte(10) }],
      ["a value few rows have", { phase: "stuck" }],
      ["a value half the rows have", { phase: "open" }],
      ["a value no row has", { phase: "lost" }],
      ["two values, each with an index", { owner: "u7", phase: "open" }],
      ["a value few rows have, with a condition no index holds", { phase: "stuck", note: q.ne("n0") }],
      ["a field left out", { nextAt: null }],
      ["a rare value and one no row has", { phase: q.oneOf(["stuck", "lost"]) }],
      ["the values of every row", { phase: q.oneOf(["stuck", "open", "done"]) }],
      ["many values", { phase: q.oneOf(["stuck", ...Array.from({ length: 200 }, (_, idx) => `x${idx}`)]) }],
      ["the index of part of the rows", { phase: "open", dueAt: q.lte(200) }],
      ["one owner's range", { owner: "u7", nextAt: q.gte(100) }],
      ["a column's range", { createdAt: q.gte(1200) }],
      ["an element of a list", { nextAt: q.lte(2000), tags: "t1" }],
      ["an element of a list, most rows holding it", { nextAt: q.gte(100), tags: "all" }],
      ["any of several elements", { expireAt: q.gte(4000), tags: q.oneOf(["t1", "t2"]) }],
      ["none of several elements", { nextAt: q.lte(2000), tags: q.notOneOf(["t1", "t2"]) }],
      ["a value inside an embedded one", { nextAt: q.lte(2000), "place.city": "c1" }],
      ["both ends in plain operators", { nextAt: { gte: 100, lt: 900 }, tags: "all" }],
      ["a range beside alternatives", q.all({ nextAt: q.lte(2000) }, q.any({ note: "n1" }, { note: "n2" }))],
    ];
    for (const [name, query] of filters)
      test(`${name}: every page holds the rows, in the order, the whole list has there`, async () => {
        for (const sort of [latest, { startAt: 1 }, { createdAt: -1 }, null] as FindManyOptions["sort"][]) {
          const all = await unraced(async () => await store.findIds(query, { sort }));
          expect(await store.findIds(query, { sort })).toEqual(all);
          for (const [skip, limit] of [
            [0, 1],
            [0, 20],
            [40, 20],
            [150, 20],
            [all.length - 5, 20],
            [0, 700],
          ]) {
            if (skip < 0) continue;
            const page = { sort, skip, limit };
            const expected = all.slice(skip, skip + limit);
            for (const read of ["first", "again"])
              expect([read, page, await store.findIds(query, page)]).toEqual([read, page, expected]);
          }
          const rows = (await store.find(query, { sort, limit: 20, select: { code: true } })) as {
            id: unknown;
          }[];
          expect(rows.map(({ id }) => String(id))).toEqual(all.slice(0, 20));
        }
        const newest = await unraced(async () => await store.findIds(query, { limit: 1 }));
        expect([await store.exists(query), await store.findId(query)]).toEqual([newest[0] ?? null, newest[0] ?? null]);
      });

    test("a row written after the look ahead is in the page, in its place", async () => {
      const settle = ListRace.prototype.settle;
      for (const query of [{ nextAt: q.lt(0) }, { nextAt: q.lte(5000) }]) {
        let written = "";
        const spy = spyOn(ListRace.prototype, "settle").mockImplementation(async function (this: ListRace, referee) {
          const settled = await settle.call(this, referee);
          const { id } = await store.create({
            ...docOf(1),
            code: `new${Math.random()}`,
            startAt: 9999,
            nextAt: -5,
          });
          written = String(id);
          return settled;
        });
        const listed = await store.findIds(query, { sort: latest, limit: 3 }).finally(() => spy.mockRestore());
        const again = await unraced(async () => await store.findIds(query, { sort: latest, limit: 3 }));
        expect(listed[0]).toBe(written);
        expect(listed).toEqual(again);
        await store.purgeManyByQuery({ id: written });
      }
    });

    test("an update of the newest match reaches that row alone", async () => {
      for (const query of [{ nextAt: q.lte(30) }, { nextAt: q.gte(0) }, { owner: "u7" }, { note: q.ne("n2") }]) {
        const newest = await store.exists(query);
        await store.updateOneByQuery(query, { note: "claimed" });
        expect(await store.findIds({ note: "claimed" })).toEqual([newest ?? ""]);
        await store.updateOneByQuery({ note: "claimed" }, { note: "n1" });
      }
    });

    test("an update of the newest match reads the index that holds its filter in order", async () => {
      const sent = await sentQueries(driver, async () => await store.updateOneByQuery({ owner: "u7" }, { dueAt: 1 }));
      expect(sent).toHaveLength(1);
      expect(sent[0].sql.includes(`ORDER BY "removedAt"`)).toBe(kind === "postgres");
    });

    test("a filter one index is known to serve best is read by its one statement", async () => {
      const id = idOf(1);
      const single: [DocumentQuery | undefined, FindManyOptions?][] = [
        [undefined, { limit: 20 }],
        [{ owner: "u7" }, { sort: { createdAt: -1 }, limit: 20 }],
        [{ note: "n1" }, { sort: { note: 1 }, limit: 20 }],
        [
          { note: "n1", owner: "u7" },
          { sort: { createdAt: 1 }, limit: 20 },
        ],
        [{ code: "c7" }, { sort: latest, limit: 20 }],
        [{ note: q.contains("1") }, { sort: latest }],
        [{ id: q.oneOf([id, idOf(2)]), nextAt: q.gte(0) }, { sort: latest }],
        [
          { code: "c7", nextAt: q.gte(0) },
          { sort: latest, limit: 1 },
        ],
        [{ createdAt: q.gte(700) }, { limit: 20 }],
        [{ startAt: q.lte(700) }, { sort: latest, limit: 20 }],
        [{ nextAt: q.lte(10) }, { sort: { note: 1 }, limit: 20 }],
        [{ nextAt: q.lte(10) }, { sort: latest, limit: 20, withRemoved: true }],
        [{ nextAt: q.lte(10) }, { limit: 20, sample: 1 }],
        [q.all({ nextAt: q.lte(10) }, q.raw("1 = 1")), { sort: latest, limit: 20 }],
      ];
      for (const [query, page] of single) {
        const sent = await sentQueries(driver, async () => await store.find(query, page));
        expect([query, page, sent.length]).toEqual([query, page, 1]);
      }
    });

    const unserved: [name: string, query: DocumentQuery, isSoon: boolean][] = [
      ["a condition many rows meet", { note: "n1" }, true],
      ["a part of a text", { note: q.contains("1") }, true],
      ["a value few rows leave out", { note: q.ne("n2") }, true],
      ["either of two, one of them without an index", q.any({ owner: "u7" }, { note: "n1" }), true],
      ["a field few rows leave out", q.missing("nextAt"), true],
      ["a field most rows have", { nextAt: q.ne(null) }, true],
      ["either of two, both with an index, that few rows meet", q.any({ owner: "u7" }, { phase: "stuck" }), false],
      ["a condition only older rows meet", { note: q.contains("n"), code: q.contains("c1") }, false],
      ["a condition no row meets", { note: "none" }, false],
    ];
    test.each(unserved)(
      "%s, not known to be answered by an index, is looked for along the sort",
      async (_, query, isSoon) => {
        const page = { sort: latest, limit: 20 };
        const sent = await firstSent(driver, async () => await store.find(query, page));
        if (kind === "sqlite") return expect(sent).toHaveLength(1);
        expect(sent).toHaveLength(2);
        //? Led by `removedAt` the planner may walk the index of the sort, and does on a table that is not this small.
        expect(sent[1].sql.includes(`ORDER BY "removedAt"`)).toBe(isSoon);
        for (const skip of [0, 20, 120, 400])
          expect(await store.findIds(query, { ...page, skip })).toEqual(
            await unraced(async () => await store.findIds(query, { ...page, skip })),
          );
      },
    );

    if (kind === "postgres") {
      test("a page of a range most rows meet reads the index of its sort, and one of few is found and sorted", async () => {
        const wide = await pageSent(async () => await store.find({ nextAt: q.gte(0) }, { sort: latest, limit: 20 }));
        expect(wide.plan).toMatch(/using "raceRow_removedAt_startAt_id"/);
        expect(wide.plan).not.toMatch(/(?<!Incremental )Sort {2}\(/);
        expect(wide.looks).toHaveLength(2);
        const few = await pageSent(async () => await store.find({ nextAt: q.lte(5) }, { sort: latest, limit: 20 }));
        expect(few.plan).toContain("raceRow_removedAt_nextAt");
        expect(few.looks).toHaveLength(1);
        for (const page of [{ sort: latest }, { sort: latest, limit: 20, skip: 3000 }]) {
          const { looks } = await pageSent(async () => await store.find({ nextAt: q.gte(0) }, page));
          expect(looks).toHaveLength(0);
        }
      });
    }

    if (kind === "sqlite" && !options.memory) {
      const walked = /^SEARCH raceRow USING INDEX raceRow_removedAt_(?:startAt_id|createdAt) \(removedAt=\?\)$/m;
      const passedIn = (looks: { sql: string }[]) =>
        looks.reduce((sum, { sql }) => sum + Number(/LIMIT (\d+)\) AS "walk"/.exec(sql)?.[1] ?? 0), 0);

      test("a filter few rows meet is read through its index, whatever is asked of it", async () => {
        const few: [DocumentQuery, string][] = [
          [{ nextAt: q.lt(0), phase: q.ne("held") }, "raceRow_removedAt_nextAt"],
          [{ nextAt: q.lte(5) }, "raceRow_removedAt_nextAt"],
          [{ phase: q.oneOf(["stuck", "lost"]) }, "raceRow_removedAt_phase"],
          [{ phase: "stuck" }, "raceRow_removedAt_phase"],
          [{ phase: "lost", note: "n1" }, "raceRow_removedAt_phase"],
          [{ phase: "open", dueAt: q.lte(20) }, "raceRow_removedAt_dueAt"],
          [{ nextAt: q.gte(0), expireAt: q.gte(4990) }, "raceRow_removedAt_expireAt"],
        ];
        for (const [query, index] of few)
          for (const run of [
            () => store.find(query, { sort: latest, limit: 20 }),
            () => store.find(query, { sort: latest, limit: 20, skip: 3000 }),
            () => store.findIds(query, { sort: latest }),
            () => store.findOne(query),
            () => store.exists(query),
            () => store.updateOneByQuery(query, { note: "n1" }),
          ]) {
            const { looks, plan } = await pageSent(run);
            expect(plan).toMatch(new RegExp(String.raw`${index}\S* \(removedAt=\? AND <expr>`));
            expect(plan).not.toMatch(walked);
            expect(passedIn(looks)).toBe(0);
          }
      });

      test("a filter most rows meet is read along its sort, whatever is asked of it", async () => {
        for (const query of [
          { nextAt: q.gte(0) },
          { expireAt: q.between(0, 5000) },
          { phase: q.oneOf(["open", "done"]) },
          { phase: "open" },
          { nextAt: q.gte(0), expireAt: q.gte(0) },
        ])
          for (const run of [
            () => store.find(query, { sort: latest, limit: 20 }),
            () => store.findOne(query),
            () => store.exists(query),
          ])
            expect((await pageSent(run)).plan).toMatch(walked);
        const whole = await pageSent(async () => await store.findIds({ expireAt: q.gte(0) }, { sort: latest }));
        expect(whole.plan).toMatch(walked);
      });

      test("the look ahead ends with the shorter way where the matches are all at the far end of the sort", async () => {
        const oldest = await pageSent(
          async () => await store.find({ expireAt: q.lte(300) }, { sort: latest, limit: 20 }),
        );
        expect(oldest.plan).toContain("raceRow_removedAt_expireAt");
        expect(passedIn(oldest.looks)).toBeLessThanOrEqual(320);
        const newest = await pageSent(
          async () => await store.find({ expireAt: q.gte(4500) }, { sort: latest, limit: 20 }),
        );
        expect(newest.plan).toMatch(walked);
        expect(passedIn(newest.looks)).toBeLessThanOrEqual(64);
      });

      test("more matches than other rows are read along the sort at once, however old they are", async () => {
        const wide: DocumentQuery[] = [
          { expireAt: q.lte(3500) },
          { expireAt: q.lte(3500), note: "n3" },
          { expireAt: q.lte(3500), nextAt: q.gte(0) },
        ];
        for (const query of wide)
          for (const page of [
            { sort: latest, limit: 20 },
            { sort: latest, limit: 20, skip: 1500 },
          ]) {
            const { looks, plan } = await pageSent(async () => await store.find(query, page));
            expect(plan).toMatch(walked);
            expect(passedIn(looks)).toBeLessThanOrEqual(64);
          }
        const owned = await pageSent(
          async () => await store.find({ owner: "u7", expireAt: q.gte(1000) }, { sort: { createdAt: -1 }, limit: 20 }),
        );
        expect(owned.plan).toContain("raceRow_removedAt_owner_createdAt");
      });

      test("fewer matches than other rows, all of them old, are still found by their index", async () => {
        const { plan } = await pageSent(
          async () => await store.find({ expireAt: q.lte(1500) }, { sort: latest, limit: 20 }),
        );
        expect(plan).toContain("raceRow_removedAt_expireAt");
        expect(plan).not.toMatch(walked);
      });
    }
  });
};

for (const kind of ConformanceEnv.sqlDrivers("sql list race")) describeDriver(kind, "stored");
describeDriver("sqlite", "in memory", { memory: true });
