import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { dayjs, enumOf, ID, Int } from "akanjs/base";
import { ConstantRegistry, via } from "akanjs/constant";
import { by, type DatabaseCls, DatabaseRegistry, DocumentSchema, from, into } from "akanjs/document";
import { ConformanceEnv, type SqlDriver, type SqlDriverKind } from "../../../test/conformance";
import { SqlDocumentStore } from "./SqlDocumentStore";
import type { DocumentRecord } from "./types";

class UnsetGrade extends enumOf("unsetGrade", ["low", "high"] as const) {}
class UnsetInput extends via((f) => ({
  heading: f(String),
  priority: f(Int),
  dueAt: f(Date),
  owner: f(ID),
  grade: f(UnsetGrade),
  prints: f(Int, { default: 0 }),
  note: f(String).optional(),
  tags: f([String]),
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
class UnsetDoc extends by(UnsetFull) {}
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

type Saved = DocumentRecord & { set: (patch: DocumentRecord) => { save: () => Promise<Saved> } };

const describeDriver = (kind: SqlDriverKind) => {
  describe(`a save leaves a field nobody set unset (${kind})`, () => {
    let driver: SqlDriver;
    let store: SqlDocumentStore;
    let next = 0;

    beforeAll(async () => {
      driver = await ConformanceEnv.openSqlDriver(kind);
      store = new SqlDocumentStore(driver.database, unsetConstant, unsetDatabase, new DocumentSchema(), driver.dialect);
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
      expect(await stored(id)).toEqual({ title: "kept", prints: 2, tags: [], note: null, grade: null });
      expect(saved).toMatchObject({ heading: "", priority: 0, prints: 2 });
      await saved.set({ prints: 3 }).save();
      expect(await stored(id)).toEqual({ title: "kept", prints: 3, tags: [], note: null, grade: null });
    });

    test("a document whose row lacks a required enum is saved a second time", async () => {
      const id = await insert({ title: "kept", tags: [] });
      const saved = await (await read(id)).set({ prints: 2 }).save();
      await saved.set({ prints: 3 }).save();
      expect(await stored(id)).toMatchObject({ prints: 3, grade: null });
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

    test("an update by id writes the value it is given, the one an unset field reads as included", async () => {
      const id = await insert({ title: "kept", tags: [] });
      await store.update(id, { priority: 0 });
      expect(await stored(id)).toMatchObject({ priority: 0 });
      expect(await stored(id)).not.toHaveProperty("heading");
    });
  });
};

for (const kind of ConformanceEnv.sqlDrivers("a save and unset fields")) describeDriver(kind);
