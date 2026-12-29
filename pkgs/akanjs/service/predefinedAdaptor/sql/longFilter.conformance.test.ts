import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { Any, Int } from "akanjs/base";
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
import { FindBatches } from "../../../server/resolver/findBatches";
import { ConformanceEnv, type SqlDriver, type SqlDriverKind } from "../../../test/conformance";
import { sentQueries } from "./sentStatements.fixture";
import { SqlDocumentStore } from "./SqlDocumentStore";

const q = createDocumentQueryHelper();

class LongInput extends via((f) => ({
  title: f(String),
  tags: f([String], { default: [] }),
  parts: f([Any], { default: [] }),
  meta: f(Any).optional(),
})) {}
class LongObject extends via(LongInput, () => ({})) {}
class LongLight extends via(LongObject, ["title"] as const, () => ({})) {}
class LongFull extends via(LongObject, LongLight, () => ({})) {}
class LongInsight extends via(LongFull, (f) => ({ count: f(Int, { default: 0, accumulate: {} }) })) {}
const longConstant = ConstantRegistry.buildModel("longConf", LongInput, LongObject, LongFull, LongLight, LongInsight, {
  LongInput,
  LongObject,
  LongFull,
  LongLight,
  LongInsight,
});
class LongFilter extends from(LongFull, () => ({ query: {}, sort: {} })) {}
class LongDoc extends by(LongFull) {}
class LongModel extends into(LongDoc, LongFilter, longConstant, () => ({})) {}
const longDatabase = DatabaseRegistry.buildModel(
  "longConf",
  LongInput as unknown as DatabaseCls<InstanceType<typeof LongInput>>,
  LongDoc,
  LongModel,
  LongObject,
  LongInsight as unknown as Parameters<typeof DatabaseRegistry.buildModel>[5],
  LongFilter,
);

const titles = ["a", "b", "c", "d", "e", "f"];
const docs = [
  { title: "a", tags: ["t1", "t2999"], parts: [{ n: 1199 }], meta: { n: 1 } },
  { title: "b", tags: ["5", "é"], parts: [{ n: 1, m: 2 }, 7], meta: { n: 1199 } },
  { title: "c", tags: [], parts: [["x", "y"]] },
  { title: "d", tags: ["none"], parts: [7] },
  { title: "e", tags: ["none", "t5"], meta: 5 },
  { title: "f", tags: ["true", "null"], meta: null },
];

const describeDriver = (kind: SqlDriverKind) => {
  describe(`a filter of thousands of values, and a list from a row on (${kind})`, () => {
    let driver: SqlDriver;
    let store: SqlDocumentStore;
    const found = async (query: DocumentQuery) => (await store.find(query)).map(({ title }) => title as string).sort();

    beforeAll(async () => {
      driver = await ConformanceEnv.openSqlDriver(kind);
      store = new SqlDocumentStore(driver.database, longConstant, longDatabase, new DocumentSchema(), driver.dialect);
      await store.ensure();
      for (const [idx, doc] of docs.entries()) await store.create({ ...doc, createdAt: idx + 1 });
    });
    afterAll(async () => {
      await driver?.close();
    });

    test("a list field is asked for one of three thousand values", async () => {
      const tags = Array.from({ length: 3_000 }, (_, idx) => `t${idx}`);
      expect(await found({ tags: q.oneOf(tags) })).toEqual(["a", "e"]);
      expect(await found({ tags: q.notOneOf(tags) })).toEqual(["b", "c", "d", "f"]);
      expect(await store.count({ tags: { oneOf: [...tags, "none"] } })).toBe(3);
    });

    test("a list field tells the values of a list apart by type, as one asked alone", async () => {
      const [text, number, flag] = [q.oneOf(["5", "é"]), q.oneOf([5, 7]), q.oneOf([true, "none"])];
      expect(await found({ tags: text })).toEqual(["b"]);
      expect(await found({ tags: number })).toEqual([]);
      expect(await found({ parts: number })).toEqual(["b", "d"]);
      expect(await found({ tags: flag })).toEqual(["d", "e"]);
      expect(await found({ parts: q.oneOf([{ m: 2, n: 1 }, "x", 7]) })).toEqual(["b", "d"]);
      expect(await found({ parts: q.notOneOf([{ m: 2, n: 1 }, { n: 1199 }, "x"]) })).toEqual(["c", "d", "e", "f"]);
    });

    test("more than a thousand objects are one filter", async () => {
      const objects = Array.from({ length: 1_200 }, (_, n) => ({ n }));
      expect(await found({ parts: q.oneOf(objects) })).toEqual(["a"]);
      expect(await found({ meta: q.oneOf(objects) })).toEqual(["a", "b"]);
      expect(await found({ meta: q.notOneOf(objects) })).toEqual(["e"]);
      expect(await found({ parts: q.notOneOf([...objects, 7]) })).toEqual(["c", "e", "f"]);
    }, 60_000);

    test("more than a thousand conditions are one filter", async () => {
      const either = Array.from({ length: 1_200 }, (_, idx) => ({ title: `t${idx}`, meta: idx }));
      expect(await found(q.any(...either, { title: "c" }, { title: "f" }))).toEqual(["c", "f"]);
      expect(await found(q.all(...either.map((each) => q.not(each)), { title: "c" }))).toEqual(["c"]);
      expect(await found(q.all(...either.map(({ title }) => ({ title: q.ne(title) })), { title: "c" }))).toEqual(["c"]);
    });

    test("a list of a few conditions is written side by side, as before", async () => {
      const [sent] = await sentQueries(driver, () => store.find(q.any({ title: "a" }, { title: "b" }, { title: "c" })));
      const { sql } = driver.dialect.eq("title", "a", "text");
      expect(sent?.sql).toContain(`((${sql}) OR (${sql}) OR (${sql}))`);
    });

    test("a list field is asked for all the objects of a list in one subquery", async () => {
      const [{ sql }] = await sentQueries(driver, () => store.find({ parts: q.oneOf([{ n: 1 }, { n: 2 }, { n: 3 }]) }));
      if (kind === "postgres") expect(sql.match(/EXISTS/g)).toHaveLength(1);
      else expect(sql.match(/EXISTS/g)).toHaveLength(3);
    });

    test("a skip without a limit reads every row from there on", async () => {
      const sort = { createdAt: 1 } as const;
      expect((await store.find({}, { sort, skip: 2 })).map(({ title }) => title)).toEqual(titles.slice(2));
      expect((await store.find({}, { sort, skip: 9 })).map(({ title }) => title)).toEqual([]);
      expect((await store.find({ title: q.ne("d") }, { sort, skip: 2, limit: 0 })).map(({ title }) => title)).toEqual([
        "c",
        "e",
        "f",
      ]);
      expect((await store.find({}, { sort, skip: 1, select: { title: true } })).map(({ title }) => title)).toEqual(
        titles.slice(1),
      );
      const ids = await store.findIds({}, { sort });
      expect(await store.findIds({}, { sort, skip: 3 })).toEqual(ids.slice(3));
      const batches: string[][] = [];
      for await (const rows of FindBatches.of(store, "longConf", {}, { sort, skip: 1 }, 2))
        batches.push(rows.map(({ title }: { title: string }) => title));
      expect(batches).toEqual([["b", "c"], ["d", "e"], ["f"]]);
    });
  });
};

for (const kind of ConformanceEnv.sqlDrivers("sql long filters")) describeDriver(kind);
