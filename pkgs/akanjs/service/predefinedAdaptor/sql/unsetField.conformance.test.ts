import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { dayjs, enumOf, FIELD_META, ID, Int } from "akanjs/base";
import { ConstantRegistry, serialize, via } from "akanjs/constant";
import {
  by,
  type DatabaseCls,
  DatabaseRegistry,
  DocumentQueryEvaluator,
  DocumentSchema,
  from,
  into,
} from "akanjs/document";
import { ConformanceEnv, type SqlDriver, type SqlDriverKind } from "../../../test/conformance";
import { LiveSyncHub } from "../../liveSyncHub";
import { SqlDocumentStore } from "./SqlDocumentStore";
import type { DocumentRecord } from "./types";

class UnsetGrade extends enumOf("unsetGrade", ["low", "high"] as const) {}
class UnsetInput extends via((f) => ({
  heading: f(String),
  priority: f(Int),
  isHidden: f(Boolean),
  dueAt: f(Date),
  owner: f(ID),
  grade: f(UnsetGrade),
  prints: f(Int, { default: 0 }),
  note: f(String).optional(),
  tags: f([String]),
  street: f(String, { validate: (street) => String(street).length > 0 }),
})) {}
class UnsetObject extends via(UnsetInput, () => ({})) {}
class UnsetLight extends via(UnsetObject, ["heading"] as const, () => ({})) {}
class UnsetFull extends via(UnsetObject, UnsetLight, () => ({})) {}
class UnsetInsight extends via(UnsetFull, (f) => ({ count: f(Int, { default: 0, accumulate: {} }) })) {}
const unsetConstant = ConstantRegistry.buildModel(
  "unsetConf",
  UnsetInput,
  UnsetObject,
  UnsetFull,
  UnsetLight,
  UnsetInsight,
  { UnsetInput, UnsetObject, UnsetFull, UnsetLight, UnsetInsight },
);
class UnsetFilter extends from(UnsetFull, () => ({ query: {}, sort: {} })) {}
class UnsetDoc extends by(UnsetFull) {
  clear() {
    this.heading = "";
    this.priority = 0;
    this.isHidden = false;
    return this;
  }
}
class UnsetModel extends into(UnsetDoc, UnsetFilter, unsetConstant, () => ({})) {}
const unsetDatabase = DatabaseRegistry.buildModel(
  "unsetConf",
  UnsetInput as unknown as DatabaseCls<InstanceType<typeof UnsetInput>>,
  UnsetDoc,
  UnsetModel,
  UnsetObject,
  UnsetInsight as unknown as Parameters<typeof DatabaseRegistry.buildModel>[5],
  UnsetFilter,
);

type Saved = DocumentRecord & {
  set: (patch: DocumentRecord) => Saved;
  save: () => Promise<Saved>;
  clear: () => Saved;
  refresh: () => Promise<Saved>;
};
const cleared = { heading: "", priority: 0, isHidden: false };

const describeDriver = (kind: SqlDriverKind) => {
  describe(`a save leaves a field nobody set unset (${kind})`, () => {
    let driver: SqlDriver;
    let store: SqlDocumentStore;
    let next = 0;
    let beforeSave: ((this: DocumentRecord) => void | Promise<void>) | null = null;
    const schema = new DocumentSchema();
    schema.pre("save", async function (this: DocumentRecord) {
      await beforeSave?.call(this);
    });

    beforeAll(async () => {
      driver = await ConformanceEnv.openSqlDriver(kind);
      store = new SqlDocumentStore(driver.database, unsetConstant, unsetDatabase, schema, driver.dialect);
      await store.ensure();
    });
    afterAll(async () => {
      await driver?.close();
    });

    const insert = async (doc: Record<string, unknown>) => {
      const id = (next++).toString(16).padStart(24, "0");
      await driver.database
        .getConnection()
        .prepare(`INSERT INTO "unsetConf" ("id", "createdAt", "updatedAt", "removedAt", "_doc") VALUES (?, ?, ?, ?, ?)`)
        .run(id, 1, 1, null, JSON.stringify(doc));
      return id;
    };
    const stored = async (id: string) => {
      const row = await driver.database
        .getConnection()
        .prepare(`SELECT "_doc" FROM "unsetConf" WHERE "id" = ?`)
        .get<{ _doc: string | Record<string, unknown> }>(id);
      return (typeof row?._doc === "string" ? JSON.parse(row._doc) : row?._doc) as Record<string, unknown>;
    };
    const read = async (id: string) => (await store.pickById(id)) as unknown as Saved;

    test("another field's save writes no value for a required one the row lacks, and the document still reads", async () => {
      const id = await insert({ title: "kept", prints: 1, tags: [] });
      const saved = await (await read(id)).set({ prints: 2 }).save();
      expect(await stored(id)).toEqual({ title: "kept", prints: 2, tags: [], note: null });
      expect(saved).toMatchObject({ heading: "", priority: 0, prints: 2 });
      await saved.set({ prints: 3 }).save();
      expect(await stored(id)).toEqual({ title: "kept", prints: 3, tags: [], note: null });
    });

    test("a stand-in the field itself refuses is stored by nobody, and the document reads and saves on", async () => {
      const refused = { grade: "", street: "" };
      const id = await insert({ title: "kept", tags: [] });
      const whole = { heading: "h", priority: 1, isHidden: true, dueAt: dayjs(5), owner: "u1" };
      const saved = (await store.update(id, { ...whole, ...refused })) as unknown as Saved;
      beforeSave = function () {
        this.street = String(this.street).trim();
      };
      const again = await saved.set({ ...refused, prints: 3 }).save();
      beforeSave = null;
      for (const doc of [saved, again, await again.set({ prints: 4 }).save()]) expect(doc).toMatchObject(refused);
      expect(await stored(id)).toMatchObject({ title: "kept", heading: "h", prints: 4 });
      for (const field of Object.keys(refused)) expect(await stored(id)).not.toHaveProperty(field);
      expect(DocumentQueryEvaluator.rowViewOf(again).doc).toMatchObject({ grade: null, street: null });
    });

    test("a null a required field was stored as stays null", async () => {
      const id = await insert({ heading: null, priority: null, prints: 1, tags: [] });
      await (await read(id)).set({ prints: 2 }).save();
      expect(await stored(id)).toMatchObject({ heading: null, priority: null, prints: 2 });
    });

    test("a value the caller gave is written, and so are a declared default and an empty list", async () => {
      const id = await insert({ title: "kept" });
      const dueAt = dayjs(5);
      await (await read(id)).set({ heading: "new", priority: 3, dueAt, owner: "u1", grade: "high" }).save();
      expect(await stored(id)).toEqual({
        title: "kept",
        heading: "new",
        priority: 3,
        dueAt: 5,
        owner: "u1",
        grade: "high",
        prints: 0,
        note: null,
        tags: [],
      });
      await (await read(id)).set({ heading: "", priority: 0 }).save();
      expect(await stored(id)).toMatchObject({ heading: "", priority: 0 });
    });

    test("a value equal to what the field read as is written once a method, set() or a hook assigns it", async () => {
      const assigning = {
        method: (doc: Saved) => doc.clear().save(),
        set: (doc: Saved) => doc.set(cleared).save(),
        hook: async (doc: Saved) => {
          beforeSave = function () {
            Object.assign(this, { heading: String(this.note ?? ""), priority: 0 });
            this.isHidden = false;
          };
          await doc.set({ prints: 2 }).save();
        },
      };
      for (const [how, assign] of Object.entries(assigning)) {
        const id = await insert({ title: how, tags: [] });
        await assign(await read(id));
        beforeSave = null;
        expect(await stored(id)).toMatchObject({ title: how, ...cleared });
        expect(await stored(id)).not.toHaveProperty("owner");
        expect(await store.count({ id, isHidden: false, priority: 0 } as never)).toBe(1);
      }
    });

    test("an assigned value is written by the next save alone, and one read again counts as unset again", async () => {
      const id = await insert({ title: "kept", tags: [] });
      const doc = await read(id);
      await doc.set({ priority: 0 }).save();
      await store.update(id, { priority: 7 });
      await doc.set({ prints: 2 }).save();
      expect(await stored(id)).toMatchObject({ priority: 7, prints: 2 });

      doc.isHidden = false;
      await doc.refresh();
      await doc.set({ prints: 3 }).save();
      expect(await stored(id)).toMatchObject({ prints: 3 });
      expect(await stored(id)).not.toHaveProperty("isHidden");
      await store.update(id, { isHidden: true });
      expect((await doc.refresh()).isHidden).toBe(true);
    });

    test("the document a save returns writes nothing again that was stored by then", async () => {
      const filled = await insert({ title: "kept", tags: [] });
      beforeSave = function () {
        this.heading ||= "from the hook";
      };
      const first = await (await read(filled)).set({ prints: 1 }).save();
      beforeSave = null;
      await store.update(filled, { heading: "from another" });
      await first.set({ prints: 2 }).save();
      expect(await stored(filled)).toMatchObject({ heading: "from another", prints: 2 });

      const overtaken = await insert({ title: "kept", tags: [] });
      beforeSave = async () => {
        beforeSave = null;
        await store.update(overtaken, { priority: 7, isHidden: false });
      };
      const second = await (await read(overtaken)).set({ prints: 1 }).save();
      expect(second).toMatchObject({ priority: 7, isHidden: false });
      await store.update(overtaken, { priority: 9, isHidden: true });
      await second.set({ prints: 2 }).save();
      expect(await stored(overtaken)).toMatchObject({ priority: 9, isHidden: true, prints: 2 });
      expect(await stored(overtaken)).not.toHaveProperty("heading");
    });

    test("a projected document leaves unset what it read as unset, and writes what it is assigned", async () => {
      const id = await insert({ title: "kept", tags: [] });
      const pick = async () =>
        (await store.find({ id } as never, { select: { heading: true, priority: true } }))[0] as unknown as Saved;
      await (await pick()).set({ priority: 0 }).save();
      expect(await stored(id)).toMatchObject({ priority: 0 });
      expect(await stored(id)).not.toHaveProperty("heading");
    });

    test("a null for a required field is refused, on a row without a value there too", async () => {
      const id = await insert({ title: "kept", tags: [] });
      await expect(store.update(id, { heading: null })).rejects.toThrow("Field is not nullable: heading");
    });

    test("a document with unset fields looks, copies and travels as one that holds those values", async () => {
      const row = {
        title: "kept",
        dueAt: 5,
        owner: "b".repeat(24),
        grade: "high",
        prints: 1,
        note: null,
        tags: ["a"],
        street: "s",
      };
      const [unset, whole] = [await read(await insert(row)), await read(await insert({ ...row, ...cleared }))];
      const { id: _unsetId, ...copied } = { ...unset };
      const { id: _wholeId, ...expected } = { ...whole };
      unset.id = whole.id;

      expect(Object.keys(unset)).toEqual(Object.keys(whole));
      expect(Object.entries(unset).map(([key]) => key)).toEqual(Object.entries(whole).map(([key]) => key));
      expect(copied).toEqual(expected);
      expect("heading" in unset && Object.hasOwn(unset, "heading")).toBe(true);
      expect(JSON.stringify(unset)).toBe(JSON.stringify(whole));
      expect(Bun.inspect(unset)).toBe(Bun.inspect(whole));
      expect(structuredClone(unset)).toEqual(structuredClone(whole));
      expect(unset).toEqual(whole);
      expect({ ...new UnsetFull(unset as never) }).toEqual({ ...new UnsetFull(whole as never) });
      const wire = (doc: Saved) => JSON.stringify(serialize(UnsetFull as never, 0, doc, "object", {}));
      expect(wire(unset)).toBe(wire(whole));

      const created = (await store.create(copied as never)) as unknown as Saved;
      expect(await stored(String(created.id))).toMatchObject({ title: "kept", ...cleared });
      const target = await insert({ title: "other", tags: [] });
      await (await read(target)).set(copied).save();
      expect(await stored(target)).toMatchObject(cleared);
    });

    test("live sync judges a document as its row is stored, on the server that wrote it and on another", async () => {
      const id = await insert({ title: "kept", tags: [] });
      const previous = await read(id);
      const next = await (await read(id)).set({ note: "n" }).save();
      const hub = new LiveSyncHub();
      const fields = unsetDatabase.doc[FIELD_META];
      hub.join({ refName: "unsetConf", roomId: "shown", query: { isHidden: false, note: "n" }, fields } as never);
      hub.join({ refName: "unsetConf", roomId: "noted", query: { note: "n" }, fields } as never);
      const heard = (doc: Saved) => store.deserialize(store.serialize(doc)) as unknown as Saved;
      const rooms = (now: Saved, before?: Saved) => hub.route("unsetConf", now, before).map(({ roomId }) => roomId);

      expect(rooms(next, previous)).toEqual(["noted"]);
      expect(rooms(heard(next), heard(previous))).toEqual(["noted"]);
      expect(heard(next)).toMatchObject(cleared);
      expect(DocumentQueryEvaluator.rowViewOf(heard(next)).doc).toMatchObject({ heading: null, isHidden: null });
      const shown = await next.clear().save();
      expect(rooms(shown, next)).toEqual(["shown", "noted"]);
      expect(rooms(heard(shown), heard(next))).toEqual(["shown", "noted"]);
    });

    test("an update by id writes the value it is given, the one an unset field reads as included", async () => {
      const id = await insert({ title: "kept", tags: [] });
      await store.update(id, { priority: 0 });
      expect(await stored(id)).toMatchObject({ priority: 0 });
      expect(await stored(id)).not.toHaveProperty("heading");
    });
  });
};

for (const kind of ConformanceEnv.sqlDrivers("a save and unset fields")) describeDriver(kind);
