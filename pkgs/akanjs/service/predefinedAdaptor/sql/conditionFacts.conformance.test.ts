import { afterEach, describe, expect, test } from "bun:test";
import { Any, dayjs, Float, ID, Int } from "akanjs/base";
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
import { SqlDocumentStore } from "./SqlDocumentStore";

const q = createDocumentQueryHelper();
class FactInput extends via((f) => ({
  meta: f(Any).optional(),
  note: f(String).optional(),
  num: f(Float).optional(),
  at: f(Date).optional(),
  yes: f(Boolean).optional(),
  kind: f(String),
  tags: f([String]),
  marks: f([String]).optional(),
  org: f(ID).optional(),
  rank: f(Int),
})) {}
class FactObject extends via(FactInput, () => ({})) {}
class LightFact extends via(FactObject, ["kind"] as const, () => ({})) {}
class Fact extends via(FactObject, LightFact, () => ({})) {}
class FactInsight extends via(Fact, (f) => ({ count: f(Int, { default: 0, accumulate: {} }) })) {}
const constant = ConstantRegistry.buildModel("factRow", FactInput, FactObject, Fact, LightFact, FactInsight, {
  FactInput,
  FactObject,
  Fact,
  LightFact,
  FactInsight,
});
class FactFilter extends from(Fact, () => ({ query: {}, sort: {} })) {}
class FactDoc extends by(Fact) {}
class FactModel extends into(FactDoc, FactFilter, constant, () => ({})) {}
const database = DatabaseRegistry.buildModel(
  "factRow",
  FactInput as unknown as DatabaseCls<InstanceType<typeof FactInput>>,
  FactDoc,
  FactModel,
  FactObject,
  FactInsight as unknown as Parameters<typeof DatabaseRegistry.buildModel>[5],
  FactFilter,
);

const metas = [null, { a: 1 }, '{"a":1}', { c: 3 }, '{"c":3}', 1, true, "1", 0, false, "", ["x"], "x", '["x"]', "null"];
const docOf = (idx: number) => ({
  meta: metas[idx % metas.length],
  note: ["n", null, "m"][idx % 3],
  num: [0, 1, null, 2.5][idx % 4],
  at: idx % 5 ? (idx % 5) * 1000 : null,
  yes: [true, false, null][idx % 3],
  kind: ["a", "b", "z", "z"][idx % 4],
  tags: [["x", "y"], ["x"], [], ["w"]][(idx >> 2) % 4],
  marks: [["x"], null, [], ["y", "x"]][idx % 4],
  org: idx % 2 ? "o1" : null,
  rank: idx % 7,
});
const rows = Array.from({ length: 420 }, (_, idx) => ({
  id: idx.toString(16).padStart(24, "0"),
  createdAt: 1000 + idx,
  updatedAt: 1000 + idx,
  removedAt: null,
  _doc: Object.fromEntries(Object.entries(docOf(idx)).filter(([, value]) => value !== null)),
}));

/** The condition of an index, and a filter that says the same or something close to it. */
const pairs: [name: string, where: DocumentQuery, asked: DocumentQuery][] = [
  ["a list of an object, and its text", { meta: '{"a":1}' }, { meta: q.oneOf([{ a: 1 }]) }],
  ["an object, and its text", { meta: '{"a":1}' }, { meta: q.eq({ a: 1 }) }],
  ["any object but one, and any text but its", { meta: q.ne('{"a":1}') }, { meta: q.ne({ a: 1 }) }],
  ["objects, and their texts", { meta: q.oneOf(['{"a":1}', '{"c":3}']) }, { meta: q.oneOf([{ a: 1 }, { c: 3 }]) }],
  ["all but an object, and all but its text", { meta: q.ne('{"a":1}') }, { meta: q.notOneOf([{ a: 1 }]) }],
  ["truths, and numbers", { meta: q.oneOf([1, 0]) }, { meta: q.oneOf([true, false]) }],
  ["numbers, and their texts", { meta: q.oneOf(["1", "x"]) }, { meta: q.oneOf([1, "x"]) }],
  ["any value, and a list of none", { note: q.ne(null) }, { note: q.notOneOf([null]) }],
  ["any text but `null`, and any value", { meta: q.ne("null") }, { meta: q.notOneOf([null]) }],
  ["no value, and a list of none", { note: null }, { note: q.oneOf([null]) }],
  ["no value, and a list of what is not there", { org: null }, { org: q.oneOf([undefined]) }],
  ["any value, and what is not there", { org: q.ne(null) }, { org: undefined }],
  ["any value, and an equality with what is not there", { org: q.ne(null) }, { org: q.eq(undefined) }],
  ["a value or none", { note: q.oneOf(["n", null]) }, { note: q.oneOf([null, "n"]) }],
  ["a value, and it or none", { note: "n" }, { note: q.oneOf(["n", null]) }],
  ["a list field without a value, and one that is not it", { marks: q.ne("x") }, { marks: q.notOneOf(["x"]) }],
  ["a list field with a value, and one that is it", { marks: q.eq("x") }, { marks: q.oneOf(["x"]) }],
  ["a list that is one value, and one that has it", { tags: q.eq("x") }, { tags: "x" }],
  ["a list that is one value, and one that has it by name", { marks: q.eq("x") }, { marks: q.has("x") }],
  ["a list with nothing in a place, and one that is not there", { marks: null }, { marks: q.eq(null) }],
  ["a list that is not there, and one with nothing in a place", { marks: q.eq(null) }, { marks: null }],
  ["any list, and one that holds no empty value", { marks: q.ne(null) }, { marks: q.notOneOf([null]) }],
  ["truths in another order", { yes: q.oneOf([true, false]) }, { yes: q.oneOf([false, true]) }],
  ["one truth", { yes: true }, { yes: q.oneOf([true]) }],
  ["numbers in another order", { num: q.oneOf([0, 1]) }, { num: q.oneOf([1, -0]) }],
  [
    "times in another order",
    { at: q.oneOf([dayjs(1000), dayjs(2000)]) },
    { at: q.oneOf([new Date(2000), new Date(1000)]) },
  ],
  ["values said twice", { note: q.oneOf(["n", "m"]) }, { note: q.oneOf(["m", "n", "m"]) }],
];
const besides: DocumentQuery[] = [
  {},
  { kind: q.oneOf(["a", "b"]) },
  { kind: "a", rank: q.gte(1) },
  { tags: q.has("x") },
  { tags: q.oneOf(["x", "w"]) },
  { kind: q.ne("z") },
];

for (const kind of ConformanceEnv.sqlDrivers("conditions of an index"))
  describe(`a filter close to the condition of an index (${kind})`, () => {
    const drivers: SqlDriver[] = [];
    const storeOn = async (driverKind: SqlDriverKind, where?: DocumentQuery) => {
      const driver = await ConformanceEnv.openSqlDriver(driverKind, {});
      drivers.push(driver);
      const schema = new DocumentSchema().index({ removedAt: 1, createdAt: -1 }).index({ removedAt: 1, kind: 1 });
      if (where)
        schema
          .index({ removedAt: 1, kind: 1, createdAt: -1 }, { name: "factRow_kinds", where })
          .index({ createdAt: -1 }, { name: "factRow_times", where })
          .index({ tags: 1, createdAt: -1 }, { name: "factRow_tags", where })
          .index({ kind: 1, rank: 1 }, { name: "factRow_ranks", where });
      const store = new SqlDocumentStore(driver.database, constant, database, schema, driver.dialect);
      await store.ensure();
      await store.importRows(rows as never);
      return store;
    };
    const answerOf = async (read: () => Promise<unknown>) => {
      try {
        return await read();
      } catch (error) {
        return String(error);
      }
    };
    afterEach(async () => {
      for (const driver of drivers.splice(0)) await driver.close();
    });

    test.each(pairs)("%s: the rows are those a table without that index gives", async (_, where, asked) => {
      const [plain, looked] = [await storeOn(kind), await storeOn(kind, where)];
      for (const beside of besides) {
        const query = q.all(beside, asked);
        for (const read of [
          (store: SqlDocumentStore) => store.findIds(query, { sort: { createdAt: -1 }, limit: 20 }),
          (store: SqlDocumentStore) => store.findIds(query, { sort: { createdAt: 1 }, limit: null }),
          (store: SqlDocumentStore) => store.findIds(query, { sort: { rank: 1 }, limit: 30 }),
          (store: SqlDocumentStore) => store.count(query),
        ])
          expect([beside, await answerOf(() => read(looked))]).toEqual([beside, await answerOf(() => read(plain))]);
      }
      for (const beside of [{ tags: q.has("x") }, { kind: q.oneOf(["a", "b"]) }] as DocumentQuery[]) {
        const write = (store: SqlDocumentStore) => store.removeManyByQuery(q.all(beside, asked));
        expect(await answerOf(() => write(looked))).toEqual(await answerOf(() => write(plain)));
        expect(await looked.findIds({}, { limit: null })).toEqual(await plain.findIds({}, { limit: null }));
      }
    });
  });
