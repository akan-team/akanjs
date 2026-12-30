import { afterAll, beforeAll, describe, expect, spyOn, test } from "bun:test";
import { Int } from "akanjs/base";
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
import { sentQueries } from "./sentStatements.fixture";
import { SqlDocumentStore } from "./SqlDocumentStore";
import type { SqliteDatabase } from "./SqliteDatabase";
import type { FindManyOptions } from "./types";

const q = createDocumentQueryHelper();

class WayInput extends via((f) => ({
  owner: f(String),
  phase: f(String),
  startAt: f(Int),
  dueAt: f(Int),
})) {}
class WayObject extends via(WayInput, () => ({})) {}
class WayLight extends via(WayObject, ["owner"] as const, () => ({})) {}
class WayFull extends via(WayObject, WayLight, () => ({})) {}
class WayInsight extends via(WayFull, (f) => ({ count: f(Int, { default: 0, accumulate: {} }) })) {}
const wayConstant = ConstantRegistry.buildModel("wayRow", WayInput, WayObject, WayFull, WayLight, WayInsight, {
  WayInput,
  WayObject,
  WayFull,
  WayLight,
  WayInsight,
});
class WayFilter extends from(WayFull, () => ({ query: {}, sort: {} })) {}
class WayDoc extends by(WayFull) {}
class WayModel extends into(WayDoc, WayFilter, wayConstant, () => ({})) {}
const wayDatabase = DatabaseRegistry.buildModel(
  "wayRow",
  WayInput as unknown as DatabaseCls<InstanceType<typeof WayInput>>,
  WayDoc,
  WayModel,
  WayObject,
  WayInsight as unknown as Parameters<typeof DatabaseRegistry.buildModel>[5],
  WayFilter,
);
const schema = new DocumentSchema()
  .index({ removedAt: 1, startAt: -1, id: -1 })
  .index({ removedAt: 1, dueAt: 1 })
  .index({ removedAt: 1, owner: 1, startAt: -1 })
  .index({ removedAt: 1, owner: 1, phase: 1 })
  .index({ removedAt: 1, dueAt: 1, phase: 1 }, { where: { phase: "open" } });

interface Row {
  id: string;
  owner: string;
  phase: string;
  startAt: number;
  dueAt: number;
}
const page = { sort: { startAt: -1 }, limit: 20 } satisfies FindManyOptions;

const describeDriver = (kind: SqlDriverKind) => {
  describe(`a list read again (${kind})`, () => {
    let driver: SqlDriver;
    let store: SqlDocumentStore;
    let rows: Row[] = [];
    let next = 0;
    beforeAll(async () => {
      driver = await ConformanceEnv.openSqlDriver(kind);
    });
    afterAll(async () => {
      await driver?.close();
    });

    const add = async (count: number, rowOf: (idx: number) => Omit<Row, "id">) => {
      const added = Array.from({ length: count }, (_, idx) => ({
        ...rowOf(idx),
        id: (next++).toString(16).padStart(24, "0"),
      }));
      await store.importRows(
        added.map(({ id, ...doc }) => ({ id, createdAt: 1, updatedAt: 1, removedAt: null, _doc: doc })),
      );
      rows.push(...added);
      if (kind === "postgres") await driver.database.getConnection().execute(`ANALYZE "wayRow"`);
    };
    const remove = async (gone: Row[]) => {
      await store.removeManyByQuery({ id: q.oneOf(gone.map(({ id }) => id)) });
      rows = rows.filter((row) => !gone.includes(row));
    };
    /** Lets a store that has read nothing yet begin with these rows. */
    const begin = async (count: number, rowOf: (idx: number) => Omit<Row, "id">) => {
      store = new SqlDocumentStore(driver.database, wayConstant, wayDatabase, schema, driver.dialect);
      await store.ensure();
      await store.purgeManyByQuery({ startAt: q.gte(-1) });
      rows = [];
      await add(count, rowOf);
    };
    const sorted = (isMatch: (row: Row) => boolean) =>
      rows.filter(isMatch).sort((a, b) => b.startAt - a.startAt || (a.id < b.id ? 1 : -1));
    const idsOf = (matches: Row[], { limit = 0, skip = 0 }: FindManyOptions = {}) =>
      matches.slice(skip ?? 0, limit ? (skip ?? 0) + limit : undefined).map(({ id }) => id);
    /** How many statements the list took, once its rows are the ones they have to be. */
    const statementsOf = async (query: DocumentQuery, expected: Row[], options: FindManyOptions = page) => {
      let ids: string[] = [];
      const sent = await sentQueries(driver, async () => {
        ids = await store.findIds(query, options);
      });
      expect(ids).toEqual(idsOf(expected, options));
      return sent.length;
    };
    const spread = (idx: number) => ({
      owner: `u${idx % 10}`,
      phase: idx % 3 ? "open" : "done",
      startAt: idx,
      dueAt: (idx * 7919) % 3000,
    });

    test("is one statement where its page was full along the sort", async () => {
      await begin(3000, spread);
      const query = { dueAt: q.gte(2000) };
      const expected = sorted(({ dueAt }) => dueAt >= 2000);
      expect(await statementsOf(query, expected)).toBeGreaterThan(2);
      expect(await statementsOf(query, expected)).toBe(1);
      const [sent] = await sentQueries(driver, () => store.find(query, page));
      expect(sent.sql).toMatch(/ LIMIT \d+\) AS "walk" WHERE /);
      expect((await store.find(query, { ...page, select: { dueAt: true } })).map(({ id }) => id)).toEqual(
        idsOf(expected, page),
      );
      const second = { ...page, skip: 20 };
      expect(await statementsOf(query, expected, second)).toBeGreaterThan(2);
      expect(await statementsOf(query, expected, second)).toBe(1);
    });

    test("is raced again once the page is no longer full there, and reads the rows that are left", async () => {
      await begin(3000, (idx) => ({ ...spread(idx), dueAt: idx < 30 || idx >= 2960 ? 5000 : idx % 4000 }));
      const query = { dueAt: q.gte(4000) };
      const matches = () => sorted(({ dueAt }) => dueAt >= 4000);
      await statementsOf(query, matches());
      expect(await statementsOf(query, matches())).toBeLessThanOrEqual(2);
      await remove(matches().slice(0, 35));
      await statementsOf(query, matches());
      await remove(matches().slice(0, 25));
      expect(matches()).toHaveLength(10);
      await statementsOf(query, matches());
      await add(40, () => ({ owner: "u1", phase: "open", startAt: 9000, dueAt: 5000 }));
      await statementsOf(query, matches());
    });

    test("tells the values it asks for apart where they lead to other indexes", async () => {
      await begin(3000, (idx) => ({ ...spread(idx), phase: idx % 300 === 7 ? "open" : "done" }));
      for (const phase of ["open", "open", "done", "done", "open", "none", "done"])
        for (const from of [100, 2900])
          await statementsOf(
            { phase, dueAt: q.gte(from) },
            sorted((row) => row.phase === phase && row.dueAt >= from),
          );
    });

    test("goes the way two others of its shape went, and back where its values have a shorter one", async () => {
      await begin(3000, spread);
      const dueFrom = async (from: number) =>
        await statementsOf(
          { dueAt: q.gte(from) },
          sorted(({ dueAt }) => dueAt >= from),
        );
      const first = await dueFrom(100);
      expect(first).toBeGreaterThan(2);
      expect(await dueFrom(200)).toBe(first);
      expect(await dueFrom(300)).toBe(1);
      expect(await dueFrom(2990)).toBeGreaterThan(1);
      expect(await dueFrom(400)).toBe(first);
    });

    if (kind === "sqlite") {
      test("asks once more whether the index of its filter ends as soon as it did", async () => {
        await begin(5000, (idx) => ({ ...spread(idx), dueAt: idx < 900 ? 7000 : idx % 3000 }));
        const query = { dueAt: q.gte(6000) };
        const matches = () => sorted(({ dueAt }) => dueAt >= 6000);
        expect(await statementsOf(query, matches())).toBeGreaterThan(4);
        expect(await statementsOf(query, matches())).toBe(2);
        await add(3000, (idx) => ({ owner: "u1", phase: "open", startAt: 6000 + idx, dueAt: 7000 }));
        expect(await statementsOf(query, matches())).toBeGreaterThan(2);
        expect(await statementsOf(query, matches())).toBe(1);
        const whole = { sort: page.sort };
        const first = await statementsOf(query, matches(), whole);
        expect(first).toBeGreaterThan(4);
        expect(await statementsOf(query, matches(), whole)).toBe(2);
      });

      test("forgets a way new statistics lead another way", async () => {
        await begin(3000, (idx) => ({ ...spread(idx), dueAt: idx < 40 ? 7000 : idx % 3000 }));
        const query = { dueAt: q.gte(6000) };
        const matches = sorted(({ dueAt }) => dueAt >= 6000);
        const planner = driver.database as SqliteDatabase;
        //? A statement held to its index by name goes no other way.
        const unnamed = spyOn(planner, "readPlans");
        unnamed.mockReturnValue(null);
        expect(await statementsOf(query, matches)).toBe(2);
        const spy = spyOn(planner, "narrowsByIndex");
        spy.mockResolvedValue(false);
        expect(await statementsOf(query, matches)).toBe(1);
        spy.mockRestore();
        expect(await statementsOf(query, matches)).toBe(2);
        unnamed.mockRestore();
      });

      test("is raced anew every so often, as another way may have become the shorter", async () => {
        await begin(3000, spread);
        const query = { dueAt: q.gte(2000) };
        const expected = sorted(({ dueAt }) => dueAt >= 2000);
        const taken: number[] = [];
        for (let read = 0; read < 70; read++) taken.push(await statementsOf(query, expected));
        expect(taken.filter((count) => count > 1).length).toBe(3);
        expect(Math.max(...taken)).toBe(taken[0]);
      });
    }

    test("holds what was written between two reads of it, whatever way it is read", async () => {
      let state = 20261227;
      const below = (max: number) => {
        state = (Math.imul(state, 1103515245) + 12345) & 0x7fffffff;
        return (state >>> 8) % max;
      };
      const drawn = () => ({
        owner: `u${below(3)}`,
        phase: ["open", "done", "held"][below(3)],
        startAt: below(900),
        dueAt: below(900),
      });
      await begin(700, drawn);
      const lists: [DocumentQuery, (row: Row) => boolean][] = [
        [{ dueAt: q.gte(100) }, ({ dueAt }) => dueAt >= 100],
        [{ dueAt: q.lt(20) }, ({ dueAt }) => dueAt < 20],
        [{ dueAt: q.between(200, 450) }, ({ dueAt }) => dueAt >= 200 && dueAt <= 450],
        [{ phase: "open", dueAt: q.gte(300) }, ({ phase, dueAt }) => phase === "open" && dueAt >= 300],
        [{ phase: "held", dueAt: q.gte(300) }, ({ phase, dueAt }) => phase === "held" && dueAt >= 300],
        ...["u0", "u1", "u2"].map((owner): [DocumentQuery, (row: Row) => boolean] => [
          { owner, phase: q.oneOf(["open", "done"]) },
          (row) => row.owner === owner && row.phase !== "held",
        ]),
      ];
      const pages: FindManyOptions[] = [page, { ...page, limit: 5, skip: 5 }, { sort: page.sort }];
      const steps = kind === "sqlite" ? 400 : 120;
      for (let step = 0; step < steps; step++) {
        const [query, isMatch] = lists[below(lists.length)];
        const options = pages[below(pages.length)];
        expect([step, await store.findIds(query, options)]).toEqual([step, idsOf(sorted(isMatch), options)]);
        if (step % 4 === 0) await remove(sorted(isMatch).slice(0, below(12)));
        if (step % 5 === 0) await add(below(8) + 1, drawn);
      }
    });
  });
};

for (const kind of ConformanceEnv.sqlDrivers("a list read again")) describeDriver(kind);
