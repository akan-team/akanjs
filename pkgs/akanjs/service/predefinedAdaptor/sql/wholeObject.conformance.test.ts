import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { Any, Int } from "akanjs/base";
import { ConstantRegistry, via } from "akanjs/constant";
import {
  by,
  createDocumentQueryHelper,
  createDocumentUpdateHelper,
  type DatabaseCls,
  DatabaseRegistry,
  type DocumentQuery,
  DocumentSchema,
  from,
  into,
} from "akanjs/document";
import { ConformanceEnv, type SqlDriver, type SqlDriverKind } from "../../../test/conformance";
import { declaredIndexRefusal } from "./declaredIndexRefusal";
import { SqlDocumentStore } from "./SqlDocumentStore";

const q = createDocumentQueryHelper();
const u = createDocumentUpdateHelper();

class WholePlace extends via((f) => ({
  city: f(String),
  floor: f(Int, { default: 0 }),
  note: f(String).optional(),
})) {}
class WholeInput extends via((f) => ({
  label: f(String),
  place: f(WholePlace).optional(),
  places: f([WholePlace], { default: [] }),
  tags: f([String], { default: [] }),
  meta: f(Any).optional(),
})) {}
class WholeObject extends via(WholeInput, () => ({})) {}
class WholeLight extends via(WholeObject, ["label"] as const, () => ({})) {}
class WholeFull extends via(WholeObject, WholeLight, () => ({})) {}
class WholeInsight extends via(WholeFull, (f) => ({ count: f(Int, { default: 0, accumulate: {} }) })) {}
const wholeConstant = ConstantRegistry.buildModel(
  "wholeConf",
  WholeInput,
  WholeObject,
  WholeFull,
  WholeLight,
  WholeInsight,
  { WholeInput, WholeObject, WholeFull, WholeLight, WholeInsight },
);
class WholeFilter extends from(WholeFull, () => ({ query: {}, sort: {} })) {}
class WholeDoc extends by(WholeFull) {}
class WholeModel extends into(WholeDoc, WholeFilter, wholeConstant, () => ({})) {}
const wholeDatabase = DatabaseRegistry.buildModel(
  "wholeConf",
  WholeInput as unknown as DatabaseCls<InstanceType<typeof WholeInput>>,
  WholeDoc,
  WholeModel,
  WholeObject,
  WholeInsight as unknown as Parameters<typeof DatabaseRegistry.buildModel>[5],
  WholeFilter,
);
const schemaOf = () =>
  new DocumentSchema()
    .index({ removedAt: 1, place: 1, createdAt: -1 })
    .index({ removedAt: 1, meta: 1, createdAt: -1 })
    .index({ removedAt: 1, tags: 1, place: 1, createdAt: -1 })
    .index({ createdAt: -1 }, { name: "wholeConf_texts", where: { meta: q.oneOf([spelled, '{"c":3}']) } });

const spelled = '{"a":1,"b":{"c":null,"d":[1,2]}}';
const seoul = { city: "Seoul", floor: 2 };
const busan = { city: "Busan", floor: 1 };
const metas: [label: string, meta: unknown][] = [
  ["object", { a: 1, b: { d: [1, 2], c: null } }],
  ["object with more", { a: 1, b: { d: [1, 2], c: null }, e: 0 }],
  ["object without the null", { a: 1, b: { d: [1, 2] } }],
  ["its list turned", { a: 1, b: { d: [2, 1], c: null } }],
  ["its text", spelled],
  ["text that is no JSON", "{a"],
  ["a list", [{ a: 1, b: 2 }]],
  ["a number", 7],
  ["null", null],
  ["odd keys", { "a.b": 1, 'say "hi"': 2, 10: 3, 9: 4 }],
];

const describeDriver = (kind: SqlDriverKind) => {
  describe(`a whole object in a filter (${kind})`, () => {
    let driver: SqlDriver;
    let store: SqlDocumentStore;
    const labelsOf = async (query: DocumentQuery, sort?: Record<string, 1 | -1>) =>
      (await store.find(query, { skip: null, limit: null, sort })).map(({ label }) => label as string).sort();

    beforeAll(async () => {
      driver = await ConformanceEnv.openSqlDriver(kind);
      store = new SqlDocumentStore(driver.database, wholeConstant, wholeDatabase, schemaOf(), driver.dialect);
      await store.ensure();
      for (const [label, meta] of metas) await store.create({ label, meta });
      await store.create({ label: "s", place: { floor: 2, city: "Seoul" }, tags: ["x"], places: [seoul, busan] });
      await store.create({ label: "b", place: busan, tags: ["x"], places: [{ ...busan, note: "by the sea" }] });
    });
    afterAll(async () => {
      await driver?.close();
    });

    test("finds the rows that hold the same values, whatever the order of the keys", async () => {
      expect(await labelsOf({ meta: { b: { c: null, d: [1, 2] }, a: 1 } })).toEqual(["object"]);
      expect(await labelsOf({ meta: { a: 1, b: { d: [1, 2] } } })).toEqual(["object without the null"]);
      expect(await labelsOf({ meta: { b: 2, a: 1 } })).toEqual([]);
      expect(await labelsOf({ meta: q.eq([{ b: 2, a: 1 }]) })).toEqual(["a list"]);
      expect(await labelsOf({ meta: { 9: 4, 10: 3, 'say "hi"': 2, "a.b": 1 } })).toEqual(["odd keys"]);
      expect(await labelsOf({ meta: q.oneOf([{ b: { c: null, d: [1, 2] }, a: 1 }, 7]) })).toEqual([
        "a number",
        "object",
      ]);
    });

    test("finds the objects, not the texts that spell them, beside an index that names those", async () => {
      expect(await labelsOf({ meta: q.oneOf([{ a: 1, b: { c: null, d: [1, 2] } }, { c: 3 }]) })).toEqual(["object"]);
      expect(await labelsOf({ meta: q.oneOf(['{"c":3}', spelled]) })).toEqual(["its text"]);
    });

    test("leaves an empty field out of the rows that hold another value", async () => {
      const others = metas.map(([label]) => label).filter((label) => label !== "object" && label !== "null");
      expect(await labelsOf({ meta: q.ne({ b: { c: null, d: [1, 2] }, a: 1 }) })).toEqual(others.sort());
      expect(await labelsOf({ meta: q.notOneOf([{ b: { c: null, d: [1, 2] }, a: 1 }]) })).toEqual(others.sort());
    });

    test("reads the same through an index on the field, sorted or behind a member of a list", async () => {
      const [seoulTurned, newest] = [{ note: null, floor: 2, city: "Seoul" }, { createdAt: -1 } as const];
      const place = (await store.find({ label: "s" }))[0]?.place as Record<string, unknown>;
      const turned = Object.fromEntries(Object.entries(place).reverse());
      expect(turned).toEqual(seoulTurned);
      expect(await labelsOf({ place: turned }, newest)).toEqual(["s"]);
      expect(await labelsOf({ place: q.oneOf([turned, { city: "x" }]) }, newest)).toEqual(["s"]);
      expect(await labelsOf({ tags: "x", place: turned }, newest)).toEqual(["s"]);
    });

    test("an element of a list is the whole object, not a part of it", async () => {
      expect(await labelsOf({ places: q.has({ floor: 1, note: null, city: "Busan" }) })).toEqual(["s"]);
      expect(await labelsOf({ places: q.has({ city: "Busan" }) })).toEqual([]);
      expect(await labelsOf({ places: q.has([{ note: "by the sea", ...busan }]) })).toEqual(["b"]);
      expect(await labelsOf({ label: q.oneOf(["s", "b"]), places: q.notOneOf([{ note: null, ...seoul }]) })).toEqual([
        "b",
      ]);
    });

    test("addToSet and pull tell objects apart by their values", async () => {
      const listOf = async () => (await store.find({ label: "set" }))[0]?.meta;
      await store.create({ label: "set", meta: [{ a: 1, b: 2 }, "x", true, null] });
      await store.updateOneByQuery({ label: "set" }, { meta: u.addToSet({ b: 2, a: 1 }) });
      expect(await listOf()).toEqual([{ a: 1, b: 2 }, "x", true, null]);
      await store.updateOneByQuery({ label: "set" }, { meta: u.addToSet({ a: 1 }) });
      expect(await listOf()).toEqual([{ a: 1, b: 2 }, "x", true, null, { a: 1 }]);
      await store.updateOneByQuery({ label: "set" }, { meta: u.pull({ b: 2, a: 1 }) });
      expect(await listOf()).toEqual(["x", true, null, { a: 1 }]);
      await store.updateOneByQuery({ label: "set" }, { meta: u.pull(null) });
      expect(await listOf()).toEqual(["x", true, { a: 1 }]);
    });
  });
};

for (const kind of ConformanceEnv.sqlDrivers("whole object")) describeDriver(kind);

test("an index of the rows that hold one object is refused before a boot", async () => {
  const schema = new DocumentSchema().index({ createdAt: -1 }, { name: "wholeConf_seoul", where: { place: seoul } });
  for (const mode of ["single", "cluster"] as const)
    expect(await declaredIndexRefusal(wholeDatabase, schema, [mode])).toContain('"place" with a whole object');
  const byField = new DocumentSchema().index({ createdAt: -1 }, { where: { "place.city": "Seoul" } });
  expect(await declaredIndexRefusal(wholeDatabase, byField, ["single", "cluster"])).toBeNull();
});
