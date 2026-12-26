import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { Any, dayjs, enumOf, Float, Int } from "akanjs/base";
import { ConstantRegistry, serialize, via } from "akanjs/constant";
import {
  by,
  createDocumentId,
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
const buildModel = DatabaseRegistry.buildModel.bind(DatabaseRegistry);
type InsightCls = Parameters<typeof buildModel>[5];

class OwnerInput extends via((f) => ({ name: f(String) })) {}
class OwnerObject extends via(OwnerInput, () => ({})) {}
class OwnerLight extends via(OwnerObject, ["name"] as const, () => ({})) {}
class OwnerFull extends via(OwnerObject, OwnerLight, () => ({})) {}
class OwnerInsight extends via(OwnerFull, (f) => ({ count: f(Int, { default: 0, accumulate: {} }) })) {}
ConstantRegistry.buildModel("ownerConf", OwnerInput, OwnerObject, OwnerFull, OwnerLight, OwnerInsight, {
  OwnerInput,
  OwnerObject,
  OwnerFull,
  OwnerLight,
  OwnerInsight,
});

class ValueLevel extends enumOf("valueLevel", ["low", "high"] as const) {}
class ValueStat extends via((f) => ({ mean: f(Float, { default: 1 }), city: f(String), note: f(String).optional() })) {}
class ValueInput extends via((f) => ({
  title: f(String),
  avg: f(Float, { default: 2 }),
  mode: f(String, { default: "plain" }),
  day: f(Date, { default: () => dayjs(9) }),
  scores: f([Float]),
  owner: f(OwnerFull),
  level: f(ValueLevel),
  origin: f(ValueLevel, { immutable: true }),
  size: f(Int, { validate: (size) => Number(size) > 0 }),
  ratio: f(Float).optional(),
  dueAt: f(Date).optional(),
  stat: f(ValueStat).optional(),
  rates: f(Map, { of: Float }).optional(),
  meta: f(Any).optional(),
})) {}
class ValueObject extends via(ValueInput, () => ({})) {}
class ValueLight extends via(ValueObject, ["title"] as const, () => ({})) {}
class ValueFull extends via(ValueObject, ValueLight, () => ({})) {}
class ValueInsight extends via(ValueFull, (f) => ({ count: f(Int, { default: 0, accumulate: {} }) })) {}
const valueConstant = ConstantRegistry.buildModel(
  "valueConf",
  ValueInput,
  ValueObject,
  ValueFull,
  ValueLight,
  ValueInsight,
  { ValueInput, ValueObject, ValueFull, ValueLight, ValueInsight },
);
class ValueFilter extends from(ValueFull, () => ({ query: {}, sort: {} })) {}
class ValueDoc extends by(ValueFull) {}
class ValueModel extends into(ValueDoc, ValueFilter, valueConstant, () => ({})) {}
const valueDatabase = buildModel(
  "valueConf",
  ValueInput as unknown as DatabaseCls<InstanceType<typeof ValueInput>>,
  ValueDoc,
  ValueModel,
  ValueObject,
  ValueInsight as unknown as InsightCls,
  ValueFilter,
);

interface Saved extends Record<string, unknown> {
  id: string;
  set: (patch: object) => Saved;
  save: () => Promise<Saved>;
  isModified: (field: string) => boolean;
}

const describeDriver = (kind: SqlDriverKind) => {
  describe(`what a document can hold (${kind})`, () => {
    let driver: SqlDriver;
    let store: SqlDocumentStore;
    let hooked: unknown[] = [];
    const owner = createDocumentId();

    beforeAll(async () => {
      driver = await ConformanceEnv.openSqlDriver(kind);
      const schema = new DocumentSchema();
      schema.pre("save", function (this: Record<string, unknown>) {
        if (this.title === "hooked") this.avg = Number.NaN;
        if (this.title === "repaired") this.avg = 0;
        if (this.title === "looked") hooked = [this.level, (this as unknown as Saved).isModified("level")];
      });
      store = new SqlDocumentStore(driver.database, valueConstant, valueDatabase, schema, driver.dialect);
      await store.ensure();
    });
    afterAll(async () => {
      await driver?.close();
    });

    const storedOf = async (id: string) => (await store.exportRows("", 1000)).find((row) => row.id === id)?._doc ?? {};
    const make = async (data: Record<string, unknown> = {}) =>
      (await store.create({ title: "made", owner, level: "low", origin: "low", size: 1, ...data })) as unknown as Saved;
    const pick = async (id: string) => (await store.pickById(id)) as unknown as Saved;
    const imported = async (doc: Record<string, unknown>) => {
      const id = createDocumentId();
      await store.importRows([
        {
          id,
          createdAt: 1,
          updatedAt: 1,
          removedAt: null,
          _doc: { title: "old", owner, level: "low", origin: "low", size: 1, ...doc },
        },
      ]);
      return id;
    };
    const refusalOf = (field: string) => ({ error: "base.error.invalidField", statusCode: 400, data: { field } });

    const unstorable: [field: string, value: unknown][] = [
      ["avg", Number.NaN],
      ["avg", Number.POSITIVE_INFINITY],
      ["ratio", Number.NaN],
      ["day", dayjs("no day")],
      ["dueAt", new Date(Number.NaN)],
      ["scores", [1, Number.NaN]],
      ["stat", { mean: Number.NaN, city: "Seoul" }],
      ["rates", new Map([["a", Number.NaN]])],
      ["meta", { deep: [{ share: Number.NEGATIVE_INFINITY }] }],
    ];
    test.each(unstorable)("%s refuses what would be stored as null (%p)", async (field, value) => {
      const count = await store.count();
      await expect(make({ [field]: value })).rejects.toMatchObject(refusalOf(field));
      const data = { title: "a", owner, level: "low", origin: "low", size: 1, [field]: value };
      await expect(store.createMany([data])).rejects.toMatchObject(refusalOf(field));
      await expect(store.upsertById({ id: createDocumentId(), ...data })).rejects.toMatchObject(refusalOf(field));
      expect(await store.count()).toBe(count);
      const doc = await make();
      const before = await storedOf(doc.id);
      const read = await pick(doc.id);
      await expect(read.set({ title: "next", [field]: value }).save()).rejects.toMatchObject(refusalOf(field));
      await expect(store.updateOneByQuery({ id: doc.id }, { [field]: value } as DocumentUpdate)).rejects.toMatchObject(
        refusalOf(field),
      );
      await expect(store.updateManyByQuery({ id: doc.id }, { [field]: u.set(value) })).rejects.toMatchObject(
        refusalOf(field),
      );
      expect(await storedOf(doc.id)).toEqual(before);
    });

    test("a save hook that computes no number is refused as well, and one that puts it right is not", async () => {
      expect(await storedOf((await make({ title: "repaired", avg: Number.NaN })).id)).toMatchObject({ avg: 0 });
      await expect(make({ title: "hooked" })).rejects.toMatchObject(refusalOf("avg"));
      const doc = await make();
      await expect((await pick(doc.id)).set({ title: "hooked" }).save()).rejects.toMatchObject(refusalOf("avg"));
      expect(await storedOf(doc.id)).toMatchObject({ title: "made", avg: 2 });
    });

    test("an update by query refuses arithmetic with no number, and no value in a field that needs one", async () => {
      const { id } = await make({ avg: 5 });
      const refused: [update: DocumentUpdate, refusal: object][] = [
        [{ avg: u.inc(Number.NaN) }, refusalOf("avg")],
        [{ avg: u.max(Number.POSITIVE_INFINITY) }, refusalOf("avg")],
        [{ scores: u.push(Number.NaN) }, refusalOf("scores")],
        [{ "stat.mean": Number.NaN }, refusalOf("stat.mean")],
        [{ avg: null }, { code: "invalidDocument", message: "Field is not nullable: avg" }],
        [{ title: u.set(undefined) }, { code: "invalidDocument", message: "Field is not nullable: title" }],
        [{ createdAt: null }, { code: "invalidDocument", message: "Field is not nullable: createdAt" }],
        [{ updatedAt: u.unset() }, { code: "invalidDocument", message: "Field is not nullable: updatedAt" }],
        [{ owner: u.unset() }, { code: "invalidDocument", message: "Field is not nullable: owner" }],
      ];
      const before = await storedOf(id);
      for (const [update, refusal] of refused) {
        await expect(store.updateOneByQuery({ id }, update)).rejects.toMatchObject(refusal);
        await expect(store.updateManyByQuery({ id }, update)).rejects.toMatchObject(refusal);
      }
      expect(await storedOf(id)).toEqual(before);
    });

    test("an update by query still clears a field that may be empty, and resets one that has a default", async () => {
      const { id } = await make({ avg: 5, ratio: 1, dueAt: dayjs(5), stat: { city: "Seoul" }, meta: { a: null } });
      await store.updateOneByQuery({ id }, { ratio: null, dueAt: u.unset(), meta: { b: null }, avg: u.unset() });
      const doc = await pick(id);
      expect(doc).toMatchObject({ ratio: null, dueAt: null, meta: { b: null }, avg: 2 });
      await doc.set({ stat: null }).save();
      expect(await storedOf(id)).toMatchObject({ ratio: null, stat: null, avg: 2 });
      await store.updateOneByQuery({ id }, { removedAt: null });
    });

    test("a row that already holds null where a value is needed reads, saves and is removed again", async () => {
      const nulls = { title: null, avg: null, mode: null, day: null, scores: null };
      const id = await imported({ ...nulls, stat: { mean: null, city: null, note: null } });
      const defaults = { title: "", avg: 2, mode: "plain", scores: [], stat: { mean: 1, city: "", note: null } };
      const doc = await pick(id);
      expect(doc).toMatchObject(defaults);
      expect((doc.day as { valueOf: () => number }).valueOf()).toBe(9);
      const relation = { id: owner, name: "o", createdAt: dayjs(1), updatedAt: dayjs(1) };
      expect(serialize(ValueFull as never, 0, { ...doc, owner: relation }, "object", {})).toMatchObject({ avg: 2 });
      await doc.set({ ratio: 3 }).save();
      expect(await storedOf(id)).toMatchObject({ ...defaults, title: null, day: 9, ratio: 3 });
      const removed = await imported(nulls);
      await store.remove(removed);
      expect(await store.findOne({ id: removed })).toBeNull();
    });

    test("a row that holds nothing where no default is a valid value stays empty there, and is saved again", async () => {
      const nothing = { level: null, size: null, origin: null };
      const missing = { level: undefined, size: undefined, origin: undefined };
      for (const empty of [nothing, missing]) {
        const id = await imported(empty);
        const [doc, kept] = [await pick(id), await storedOf(id)];
        const read = { level: doc.level, size: doc.size, origin: doc.origin };
        expect(read).toEqual({ level: "", size: 0, origin: "" });
        const first = await doc.set({ title: "looked" }).save();
        expect(hooked).toEqual(["", false]);
        expect(first).toMatchObject({ title: "looked", ...read });
        const relation = { id: owner, name: "o", createdAt: dayjs(1), updatedAt: dayjs(1) };
        expect(serialize(ValueFull as never, 0, { ...first, owner: relation }, "object", {})).toMatchObject(read);
        expect(await first.set({ title: "second" }).save()).toMatchObject({ title: "second", ...read });
        const { level, size, origin, title } = await storedOf(id);
        expect({ level, size, origin, title }).toEqual({
          level: kept.level,
          size: kept.size,
          origin: kept.origin,
          title: "second",
        });
        for (const patch of [{ level: "none" }, { size: -1 }])
          await expect((await pick(id)).set(patch).save()).rejects.toMatchObject(
            refusalOf(Object.keys(patch)[0] ?? ""),
          );
        await (await pick(id)).set({ level: "high", size: 2 }).save();
        expect(await storedOf(id)).toMatchObject({ level: "high", size: 2 });
        await store.remove(id);
      }
    });

    test("a row whose required relation is gone is saved and removed, and never given up by a write", async () => {
      for (const id of [await imported({ owner: null }), await imported({ owner: undefined })]) {
        const doc = await pick(id);
        expect(doc.owner).toBeNull();
        await doc.set({ title: "next" }).save();
        expect(await storedOf(id)).toMatchObject({ title: "next", owner: null });
        await store.remove(id);
      }
      const kept = await make();
      await expect((await pick(kept.id)).set({ owner: null }).save()).rejects.toThrow("Field is not nullable: owner");
      await expect(make({ owner: null })).rejects.toThrow("Field is not nullable: owner");
    });

    test("a row whose date is no date is still saved", async () => {
      const id = await imported({ dueAt: "someday" });
      await (await pick(id)).set({ title: "next" }).save();
      expect(await storedOf(id)).toMatchObject({ title: "next" });
    });
  });
};

for (const kind of ConformanceEnv.sqlDrivers("stored value")) describeDriver(kind);
