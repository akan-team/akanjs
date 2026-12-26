import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { Any, dayjs, Int } from "akanjs/base";
import { ConstantRegistry, via } from "akanjs/constant";
import {
  by,
  createDocumentUpdateHelper,
  type DatabaseCls,
  DatabaseRegistry,
  DocumentSchema,
  type DocumentUpdate,
  from,
  into,
} from "akanjs/document";
import { ConformanceEnv, type SqlDriver, type SqlDriverKind } from "../../../test/conformance";
import { SqlDocumentStore } from "./SqlDocumentStore";

const u = createDocumentUpdateHelper();

class NestedPlace extends via((f) => ({ city: f(String).optional(), floor: f(Int, { default: 0 }) })) {}
class NestedStat extends via((f) => ({
  views: f(Int, { default: 0 }),
  city: f(String).optional(),
  tags: f([String], { default: [] }),
  place: f(NestedPlace).optional(),
  seenAt: f(Date).optional(),
})) {}
class NestedInput extends via((f) => ({
  title: f(String),
  tags: f([String], { default: [] }),
  stat: f(NestedStat).optional(),
  counts: f(Map, { of: Int }).optional(),
  meta: f(Any).optional(),
})) {}
class NestedObject extends via(NestedInput, () => ({})) {}
class NestedLight extends via(NestedObject, ["title"] as const, () => ({})) {}
class NestedFull extends via(NestedObject, NestedLight, () => ({})) {}
class NestedInsight extends via(NestedFull, (f) => ({ count: f(Int, { default: 0, accumulate: {} }) })) {}
const nestedConstant = ConstantRegistry.buildModel(
  "nestedConf",
  NestedInput,
  NestedObject,
  NestedFull,
  NestedLight,
  NestedInsight,
  { NestedInput, NestedObject, NestedFull, NestedLight, NestedInsight },
);
class NestedFilter extends from(NestedFull, () => ({ query: {}, sort: {} })) {}
class NestedDoc extends by(NestedFull) {}
class NestedModel extends into(NestedDoc, NestedFilter, nestedConstant, () => ({})) {}
const nestedDatabase = DatabaseRegistry.buildModel(
  "nestedConf",
  NestedInput as unknown as DatabaseCls<InstanceType<typeof NestedInput>>,
  NestedDoc,
  NestedModel,
  NestedObject,
  NestedInsight as unknown as Parameters<typeof DatabaseRegistry.buildModel>[5],
  NestedFilter,
);

const describeDriver = (kind: SqlDriverKind) => {
  describe(`a write below an object that is not there (${kind})`, () => {
    let driver: SqlDriver;
    let store: SqlDocumentStore;

    beforeAll(async () => {
      driver = await ConformanceEnv.openSqlDriver(kind);
      store = new SqlDocumentStore(
        driver.database,
        nestedConstant,
        nestedDatabase,
        new DocumentSchema(),
        driver.dialect,
      );
      await store.ensure();
    });
    afterAll(async () => {
      await driver?.close();
    });

    const storedOf = async (id: string) => {
      const [row] = (await store.exportRows("", 1000)).filter((found) => found.id === id);
      return row?._doc ?? {};
    };
    const absent = async () => (await store.create({ title: "absent" })).id as string;
    const emptied = async () => {
      const id = await absent();
      const doc = (await store.pickById(id)) as { set: (patch: object) => { save: () => Promise<unknown> } };
      await doc.set({ title: "emptied" }).save();
      expect(await storedOf(id)).toMatchObject({ stat: null, counts: null, meta: null });
      return id;
    };

    const writes: [name: string, update: DocumentUpdate, stored: Record<string, unknown>][] = [
      ["set", { "stat.city": "Seoul" }, { stat: { city: "Seoul" } }],
      ["set of a date", { "stat.seenAt": dayjs(5) }, { stat: { seenAt: 5 } }],
      ["inc on a Map", { "counts.x": u.inc(2) }, { counts: { x: 2 } }],
      ["mul", { "stat.views": u.mul(3) }, { stat: { views: 0 } }],
      ["min", { "stat.views": u.min(4) }, { stat: { views: 4 } }],
      ["max", { "stat.views": u.max(4) }, { stat: { views: 4 } }],
      ["push", { "stat.tags": u.push("a") }, { stat: { tags: ["a"] } }],
      ["addToSet", { "stat.tags": u.addToSet("a") }, { stat: { tags: ["a"] } }],
      ["two levels", { "stat.place.city": "Seoul" }, { stat: { place: { city: "Seoul" } } }],
      ["an untyped field", { "meta.a.b": 1 }, { meta: { a: { b: 1 } } }],
      [
        "several at once",
        { title: "all", "stat.city": "Seoul", "stat.views": u.inc(1), "counts.x": u.inc(1), "stat.place.floor": 2 },
        { title: "all", stat: { city: "Seoul", views: 1, place: { floor: 2 } }, counts: { x: 1 } },
      ],
    ];
    test.each(writes)("%s makes the parents it needs, absent or null", async (_name, update, stored) => {
      for (const make of [absent, emptied]) {
        const id = await make();
        expect(await store.updateOneByQuery({ id }, update)).toMatchObject({ modifiedCount: 1 });
        expect(await storedOf(id)).toMatchObject(stored);
        await store.updateManyByQuery({ id }, { "counts.y": u.inc(5) });
        expect((await storedOf(id)).counts).toMatchObject({ y: 5 });
      }
    });

    test("a null inside the object is one as well, and what is beside it stays", async () => {
      const { id } = await store.create({
        title: "beside",
        stat: { views: 3, place: null },
        meta: { a: null, b: [1] },
      });
      await store.updateOneByQuery({ id }, { "stat.place.city": "Seoul", "stat.views": u.inc(1), "meta.a.c": true });
      expect(await storedOf(id as string)).toMatchObject({
        title: "beside",
        stat: { views: 4, place: { city: "Seoul" } },
        meta: { a: { c: true }, b: [1] },
      });
    });

    test("what takes something away leaves a null as it is", async () => {
      const id = await emptied();
      await store.updateOneByQuery({ id }, { "stat.tags": u.pull("a"), "counts.x": u.unset(), "meta.a": u.unset() });
      expect(await storedOf(id)).toMatchObject({ stat: null, counts: null, meta: null });
    });

    test("what takes something away makes no object where there is none", async () => {
      const id = await absent();
      await store.updateManyByQuery({ id }, { "stat.tags": u.pull("a"), "stat.place": u.unset(), title: "kept" });
      expect(await storedOf(id)).toEqual({ title: "kept", tags: [] });

      const { id: other } = await store.create({ title: "other", stat: { tags: ["a", "b"] } });
      await store.updateManyByQuery({ id: other as string }, { "stat.tags": u.pull("a") });
      expect(await storedOf(other as string)).toMatchObject({ stat: { tags: ["b"] } });
    });

    test("a path through a field that holds no object is refused, not lost", async () => {
      const id = await absent();
      for (const update of [{ "title.x": 1 }, { "tags.0": "a" }, { "stat.views.x": u.inc(1) }, { "stat.tags.0": "a" }])
        await expect(store.updateOneByQuery({ id }, update)).rejects.toMatchObject({ code: "invalidQuery" });
      await store.updateOneByQuery({ id }, { "title.x": u.unset() });
      expect(await storedOf(id)).toMatchObject({ title: "absent" });
    });
  });
};

for (const kind of ConformanceEnv.sqlDrivers("nested write")) describeDriver(kind);
