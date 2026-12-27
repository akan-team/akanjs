import { afterAll, beforeAll, describe, expect, spyOn, test } from "bun:test";
import { Int } from "akanjs/base";
import { ConstantRegistry, via } from "akanjs/constant";
import { by, type DatabaseCls, DatabaseRegistry, DocumentSchema, from, into } from "akanjs/document";
import { ConformanceEnv, type SqlDriver, type SqlDriverKind } from "../../../test/conformance";
import { sentQueries } from "./sentStatements.fixture";
import { SqlDocumentStore } from "./SqlDocumentStore";
import type { DocumentRecord } from "./types";

const manyKeys = Array.from({ length: 101 }, (_, idx) => `key${idx}`);

const modelOf = (ref: string, secrets: string[]) => {
  class HiddenInput extends via((f) => ({
    title: f(String),
    note: f(String).optional(),
    phase: f(String, { default: "open" }).optional(),
    prints: f(Int),
    tags: f([String]),
    ...(Object.fromEntries(secrets.map((key) => [key, f.secret(String).optional()])) as Record<never, never>),
  })) {}
  class HiddenObject extends via(HiddenInput, () => ({})) {}
  class HiddenLight extends via(HiddenObject, ["title"] as const, () => ({})) {}
  class HiddenFull extends via(HiddenObject, HiddenLight, () => ({})) {}
  class HiddenInsight extends via(HiddenFull, (f) => ({ count: f(Int, { default: 0, accumulate: {} }) })) {}
  const constant = ConstantRegistry.buildModel(ref, HiddenInput, HiddenObject, HiddenFull, HiddenLight, HiddenInsight, {
    HiddenInput,
    HiddenObject,
    HiddenFull,
    HiddenLight,
    HiddenInsight,
  });
  class HiddenFilter extends from(HiddenFull, () => ({ query: {}, sort: {} })) {}
  class HiddenDoc extends by(HiddenFull) {}
  class HiddenModel extends into(HiddenDoc, HiddenFilter, constant, () => ({})) {}
  const database = DatabaseRegistry.buildModel(
    ref,
    HiddenInput as unknown as DatabaseCls<InstanceType<typeof HiddenInput>>,
    HiddenDoc,
    HiddenModel,
    HiddenObject,
    HiddenInsight as unknown as Parameters<typeof DatabaseRegistry.buildModel>[5],
    HiddenFilter,
  );
  return { constant, database, Doc: HiddenDoc };
};
const models = {
  hiddenOne: modelOf("hiddenOne", ["token's", "code"]),
  hiddenMany: modelOf("hiddenMany", manyKeys),
};
type Ref = keyof typeof models;
type Saved = DocumentRecord & { set: (patch: DocumentRecord) => Saved; save: () => Promise<Saved> };

const describeDriver = (kind: SqlDriverKind) => {
  describe(`a model with a secret field (${kind})`, () => {
    let driver: SqlDriver;
    let next = 0;
    const stores = {} as Record<Ref, SqlDocumentStore>;
    beforeAll(async () => {
      driver = await ConformanceEnv.openSqlDriver(kind);
      for (const ref of Object.keys(models) as Ref[]) {
        const { constant, database } = models[ref];
        stores[ref] = new SqlDocumentStore(driver.database, constant, database, new DocumentSchema(), driver.dialect);
        await stores[ref].ensure();
      }
    });
    afterAll(async () => {
      await driver?.close();
    });

    const insert = async (ref: Ref, doc: Record<string, unknown>) => {
      const id = (next++).toString(16).padStart(24, "0");
      await driver.database
        .getConnection()
        .prepare(`INSERT INTO "${ref}" ("id", "createdAt", "updatedAt", "removedAt", "_doc") VALUES (?, ?, ?, ?, ?)`)
        .run(id, 1, 1, null, JSON.stringify(doc));
      return id;
    };
    const stored = async (ref: Ref, id: string) => {
      const row = await driver.database
        .getConnection()
        .prepare(`SELECT "_doc" FROM "${ref}" WHERE "id" = ?`)
        .get<{ _doc: string | Record<string, unknown> }>(id);
      return (typeof row?._doc === "string" ? JSON.parse(row._doc) : row?._doc) as Record<string, unknown>;
    };
    /** How often a read wrote an expression of a field, or of the document without some, into its query. */
    const written = async (run: () => Promise<unknown>) => {
      const spies = [spyOn(driver.dialect, "projectExpr"), spyOn(driver.dialect, "docWithout")];
      try {
        await run();
        return spies.map((spy) => spy.mock.calls.length);
      } finally {
        for (const spy of spies) spy.mockRestore();
      }
    };

    test("is read in one piece without that field, by a text that is written once", async () => {
      const store = stores.hiddenOne;
      const id = await insert("hiddenOne", { title: "a", prints: 1, tags: ["x"], "token's": "s1", code: "s2" });
      expect(await written(() => store.pickById(id))).toEqual([0, 1]);
      expect(await written(() => store.pickById(id))).toEqual([0, 0]);
      expect(await written(() => store.find({ title: "a" }, { limit: 3 }))).toEqual([0, 0]);

      const [asked, ...others] = await sentQueries(driver, () => store.pickById(id));
      const statement = driver.database.getConnection().prepare(asked.sql);
      const rows = await statement.all(...asked.params);
      expect(others).toEqual([]);
      expect(rows).toHaveLength(1);
      expect(JSON.stringify(rows)).not.toMatch(/s1|s2/);

      const doc = await store.pickById(id);
      expect(doc).toMatchObject({ title: "a", prints: 1, tags: ["x"] });
      expect(doc).not.toHaveProperty("code");
      expect(doc).not.toHaveProperty("token's");
    });

    test("is read field by field by a read that names some, by a text for each choice of them", async () => {
      const store = stores.hiddenOne;
      const id = await insert("hiddenOne", { title: "b", prints: 2, tags: [], code: "s3" });
      const pick = (select: Record<string, boolean>) => store.pickOne({ id }, { select });
      expect(await written(() => pick({ title: true, code: true }))).toEqual([2, 0]);
      expect(await written(() => pick({ title: true, code: true }))).toEqual([0, 0]);
      expect(await written(() => pick({ title: true }))).toEqual([1, 0]);
      expect(await pick({ title: true, code: true })).toMatchObject({ title: "b", code: "s3" });
      expect(await pick({ title: true })).not.toHaveProperty("code");
      expect(await written(() => store.pickById(id))).toEqual([0, 0]);
    });

    test("reads a missing key, a stored null and a key nobody declared as a whole row does", async () => {
      const store = stores.hiddenOne;
      const [lacking, nulls] = [
        await insert("hiddenOne", { prints: 3, tags: [], leftOver: "from before" }),
        await insert("hiddenOne", { title: null, note: null, phase: null, prints: null, tags: null }),
      ];
      const lacks = await store.pickById(lacking);
      expect(lacks).toMatchObject({ title: "", phase: "open", prints: 3 });
      expect(lacks.note ?? null).toBeNull();
      expect(lacks).not.toHaveProperty("leftOver");
      expect(await store.pickById(nulls)).toMatchObject({ title: "", phase: null, prints: 0, tags: [] });
    });

    test("is saved without a word of the field it was read without", async () => {
      const id = await insert("hiddenOne", { title: "c", prints: 4, tags: [], "token's": "s4", code: "s5" });
      const doc = (await stores.hiddenOne.pickById(id)) as unknown as Saved;
      await doc.set({ prints: 5 }).save();
      expect(await stored("hiddenOne", id)).toMatchObject({ prints: 5, "token's": "s4", code: "s5" });
      await doc.set({ code: "s6" }).save();
      expect(await stored("hiddenOne", id)).toMatchObject({ prints: 5, "token's": "s4", code: "s6" });
    });

    test("with more of them than one call takes is read field by field, and holds none of them", async () => {
      const store = stores.hiddenMany;
      const secrets = Object.fromEntries(manyKeys.map((key) => [key, `secret ${key}`]));
      const id = await insert("hiddenMany", { title: "d", prints: 6, tags: ["y"], ...secrets });
      expect(await written(() => store.pickById(id))).toEqual([5, 0]);
      expect(await written(() => store.pickById(id))).toEqual([0, 0]);
      const doc = await store.pickById(id);
      expect(doc).toMatchObject({ title: "d", prints: 6, tags: ["y"] });
      expect(JSON.stringify(doc)).not.toContain("secret");
    });

    test("that gains a field after a first read is read with it, and one more secret stays out", async () => {
      const { constant, database, Doc } = modelOf(`hiddenLater${kind}`, ["code"]);
      const store = new SqlDocumentStore(driver.database, constant, database, new DocumentSchema(), driver.dialect);
      await store.ensure();
      const { id } = await store.create({ title: "e", prints: 7, tags: [], code: "s7" });
      await store.pickById(id);
      via((f) => ({ added: f(String, { default: "new" }), pin: f.secret(String).optional() }), Doc as never);
      await store.update(id, { pin: "s8" });
      const doc = await store.pickById(id);
      expect(doc).toMatchObject({ title: "e", added: "new" });
      expect(doc).not.toHaveProperty("pin");
      expect(doc).not.toHaveProperty("code");
    });
  });
};

for (const kind of ConformanceEnv.sqlDrivers("a model with a secret field")) describeDriver(kind);
