import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { type Cls, Int } from "akanjs/base";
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
import { sentStatements } from "./sentStatements.fixture";
import { SqlDocumentStore } from "./SqlDocumentStore";

const q = createDocumentQueryHelper();

class NoneInput extends via((f) => ({ title: f(String), score: f(Int, { default: 0 }), tags: f([String]) })) {}
class NoneObject extends via(NoneInput, () => ({})) {}
class NoneLight extends via(NoneObject, ["title", "score"] as const, () => ({})) {}
class NoneFull extends via(NoneObject, NoneLight, () => ({})) {}
class NoneInsight extends via(NoneFull, (f) => ({
  count: f(Int, { default: 0, accumulate: {} }),
  low: f(Int, { default: 0, accumulate: { score: 1 } }),
  scores: f(Int, { default: 0, accumulate: { $sum: "score" } }),
})) {}
const noneConstant = ConstantRegistry.buildModel("noneConf", NoneInput, NoneObject, NoneFull, NoneLight, NoneInsight, {
  NoneInput,
  NoneObject,
  NoneFull,
  NoneLight,
  NoneInsight,
});
class NoneFilter extends from(NoneFull, () => ({ query: {}, sort: {} })) {}
class NoneDoc extends by(NoneFull) {}
class NoneModel extends into(NoneDoc, NoneFilter, noneConstant, () => ({})) {}
const noneDatabase = DatabaseRegistry.buildModel(
  "noneConf",
  NoneInput as unknown as DatabaseCls<InstanceType<typeof NoneInput>>,
  NoneDoc,
  NoneModel,
  NoneObject,
  NoneInsight as unknown as Parameters<typeof DatabaseRegistry.buildModel>[5],
  NoneFilter,
);
const schema = new DocumentSchema()
  .index({ removedAt: 1, title: 1, createdAt: -1 })
  .index({ removedAt: 1, tags: 1, createdAt: -1 });

const describeDriver = (kind: SqlDriverKind) => {
  describe(`a filter no row can meet (${kind})`, () => {
    let driver: SqlDriver;
    let store: SqlDocumentStore;
    beforeAll(async () => {
      driver = await ConformanceEnv.openSqlDriver(kind);
      store = new SqlDocumentStore(driver.database, noneConstant, noneDatabase, schema, driver.dialect);
      await store.ensure();
      for (const [title, score] of [
        ["a", 1],
        ["b", 2],
        ["c", 3],
      ] as const)
        await store.create({ title, score, tags: [title] });
    });
    afterAll(async () => {
      await driver?.close();
    });
    const titles = async (query: DocumentQuery) =>
      (await store.find(query, { sort: { title: 1 } })).map(({ title }) => title);

    const none: [name: string, query: DocumentQuery][] = [
      ["no ids", { id: q.oneOf([]) }],
      ["no values of a field, beside a condition some rows meet", { title: q.oneOf([]), score: q.gte(1), tags: "a" }],
      ["no elements of a list", { tags: q.oneOf([]) }],
      ["nothing but nulls", { title: q.oneOf([null]) }],
      ["one part of several", q.all({ score: 1 }, q.all({ title: "a" }, { id: q.oneOf([]) }))],
    ];
    test.each(none)("%s: every read answers without a statement, as the database would", async (_, query) => {
      const answers: unknown[] = [];
      const light = store.textReader(NoneLight as unknown as Cls);
      const sent = await sentStatements(driver, async () => {
        answers.push(await store.find(query), await store.find(query, { limit: 5, select: { title: true } }));
        answers.push(await store.findIds(query, { sort: { title: 1 }, limit: 5 }));
        answers.push(await store.findOne(query), await store.exists(query));
        answers.push(await store.count(query), await store.count(query, { withRemoved: true }));
        answers.push(await store.sum("score", query), await store.insight(query));
        answers.push(await store.group(query, { by: ["title"], sum: ["score"] }));
        answers.push(await store.latestPer(query, { by: "title" }));
        answers.push(light && (await light(query)));
      });
      expect(sent).toEqual([]);
      const insight = { count: 0, low: 0, scores: 0 };
      expect(answers).toEqual([[], [], [], null, null, 0, 0, 0, insight, [], [], light && "[]"]);
    });

    test("an insight still counts the rows its own empty condition leaves out", async () => {
      expect(await store.insight({})).toEqual({ count: 3, low: 1, scores: 6 });
    });

    test("what is wrong with a filter or a read is said all the same", async () => {
      const wrong = { id: q.oneOf([]), nope: 1 } as DocumentQuery;
      await expect(store.find(wrong)).rejects.toThrow("Unknown document field path: nope");
      await expect(store.count(wrong)).rejects.toThrow("Unknown document field path: nope");
      await expect(store.updateManyByQuery(wrong, { score: 1 })).rejects.toThrow("Unknown document field path: nope");
      await expect(store.group({ id: q.oneOf([]) }, {})).rejects.toThrow("group needs a field");
      await expect(store.updateManyByQuery({ id: q.oneOf([]) }, { title: null })).rejects.toThrow("not nullable");
    });

    test("an empty list that rows can do without leaves them in", async () => {
      expect(await titles(q.any({ title: q.oneOf([]) }, { score: 2 }))).toEqual(["b"]);
      expect(await titles(q.not({ title: q.oneOf([]) }))).toEqual(["a", "b", "c"]);
      expect(await titles({ title: q.notOneOf([]) })).toEqual(["a", "b", "c"]);
      expect(await store.count(q.any({ title: q.oneOf([]) }, { score: 2 }))).toBe(1);
    });

    test("a write reaches no row and sends no statement, and an upsert still inserts", async () => {
      const query = { title: q.oneOf([]) };
      const written: unknown[] = [];
      const sent = await sentStatements(driver, async () => {
        written.push(await store.updateManyByQuery(query, { score: 9 }));
        written.push(await store.updateManyByQuery(query, { score: 9 }, { batches: true }));
        written.push(await store.updateOneByQuery(query, { score: 9 }));
        written.push(await store.removeManyByQuery(query), await store.removeOneByQuery(query));
        written.push(await store.purgeManyByQuery(query));
      });
      expect(sent).toEqual([]);
      const counts = { acknowledged: true, matchedCount: 0, modifiedCount: 0 };
      const one = { ...counts, upsertedId: null };
      expect(written).toEqual([counts, counts, one, counts, one, 0]);
      expect(await store.count({ score: 9 })).toBe(0);
      const { upsertedId } = await store.updateOneByQuery(query, { title: "d", score: 4 }, { upsert: true });
      expect(upsertedId).toBeTruthy();
      expect(await titles({})).toEqual(["a", "b", "c", "d"]);
    });
  });
};

for (const kind of ConformanceEnv.sqlDrivers("a filter no row can meet")) describeDriver(kind);
