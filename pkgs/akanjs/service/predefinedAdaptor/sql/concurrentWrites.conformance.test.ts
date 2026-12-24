import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { Int } from "akanjs/base";
import { ConstantRegistry, via } from "akanjs/constant";
import { by, type DatabaseCls, DatabaseRegistry, DocumentSchema, from, into, NoDocumentError } from "akanjs/document";
import { ConformanceEnv, type SqlDriver, type SqlDriverKind } from "../../../test/conformance";
import { SqlDocumentStore } from "../database.adaptor";

class RaceInput extends via((f) => ({
  title: f(String),
  score: f(Int, { default: 0 }),
  note: f(String).optional(),
  tags: f([String], { default: [] }),
})) {}
class RaceObject extends via(RaceInput, () => ({})) {}
class RaceLight extends via(RaceObject, ["title"] as const, () => ({})) {}
class RaceFull extends via(RaceObject, RaceLight, () => ({})) {}
class RaceInsight extends via(RaceFull, (f) => ({
  count: f(Int, { default: 0, accumulate: {} }),
})) {}
const raceConstant = ConstantRegistry.buildModel("raceConf", RaceInput, RaceObject, RaceFull, RaceLight, RaceInsight, {
  RaceInput,
  RaceObject,
  RaceFull,
  RaceLight,
  RaceInsight,
});
class RaceFilter extends from(RaceFull, () => ({ query: {}, sort: {} })) {}
class RaceDoc extends by(RaceFull) {}
class RaceModel extends into(RaceDoc, RaceFilter, raceConstant, () => ({})) {}
const raceDatabase = DatabaseRegistry.buildModel(
  "raceConf",
  RaceInput as unknown as DatabaseCls<InstanceType<typeof RaceInput>>,
  RaceDoc,
  RaceModel,
  RaceObject,
  RaceInsight as unknown as Parameters<typeof DatabaseRegistry.buildModel>[5],
  RaceFilter,
);

const describeDriver = (kind: SqlDriverKind) => {
  describe(`sql writes that meet another (${kind})`, () => {
    let driver: SqlDriver;
    let elsewhere: SqlDriver;
    let store: SqlDocumentStore;
    let other: SqlDocumentStore;
    let schema: DocumentSchema;
    const storeOn = async (on: SqlDriver, declared = new DocumentSchema()) => {
      const opened = new SqlDocumentStore(on.database, raceConstant, raceDatabase, declared, on.dialect);
      await opened.ensure();
      return opened;
    };
    // Runs once, in a pre hook: after the write read its row and before it stores one.
    const meanwhile = (type: "save" | "remove", race: () => Promise<unknown>) => {
      let raced = false;
      schema.pre(type, async () => {
        if (raced) return;
        raced = true;
        await race();
      });
    };
    const storedOf = async (id: string) => await store.findOne({ id }, { withRemoved: true });

    beforeEach(async () => {
      driver = await ConformanceEnv.openSqlDriver(kind);
      schema = new DocumentSchema();
      store = await storeOn(driver, schema);
      elsewhere = await driver.sibling();
      other = await storeOn(elsewhere);
    });
    afterEach(async () => {
      await elsewhere?.close();
      await driver?.close();
    });

    test("a document saved a second time writes what changed since the first, not over a write between them", async () => {
      const { id } = await store.create({ title: "Draft", score: 1 });
      const doc = await store.pickById(id);
      await doc.set({ score: 2 }).save();
      await other.updateOneByQuery({ id }, { score: 9 });
      await doc.set({ note: "reviewed" }).save();
      const stored = await storedOf(id);
      expect([stored.score, stored.note]).toEqual([9, "reviewed"]);
    });

    test("a document whose save was rolled back is written whole when it is saved again", async () => {
      const { id } = await store.create({ title: "Draft", score: 1 });
      const doc = (await store.pickById(id)).set({ score: 2 });
      const rolledBack = driver.database.transaction(async () => {
        await doc.save();
        throw new Error("rollback-probe");
      });
      await expect(rolledBack).rejects.toThrow("rollback-probe");
      await doc.save();
      expect((await storedOf(id)).score).toBe(2);
    });

    test("a document set back to the value it was read with writes it", async () => {
      const { id } = await store.create({ title: "Draft", score: 1 });
      const doc = await store.pickById(id);
      await doc.set({ score: 2 }).save();
      await doc.set({ score: 1 }).save();
      expect((await storedOf(id)).score).toBe(1);
    });

    test("a document refreshed after its save writes back the value it saved before", async () => {
      const { id } = await store.create({ title: "Draft", score: 1 });
      const doc = await store.pickById(id);
      await doc.set({ score: 2 }).save();
      await other.updateOneByQuery({ id }, { score: 9 });
      await doc.refresh();
      expect(doc.score).toBe(9);
      await doc.set({ score: 2 }).save();
      expect((await storedOf(id)).score).toBe(2);
    });

    test("inside a transaction a second save starts from the first, and after a rollback from before it", async () => {
      const { id } = await store.create({ title: "Draft", score: 1 });
      const doc = await store.pickById(id);
      await doc.set({ title: "Published" }).save();
      const flip = async (fail: boolean) =>
        await driver.database.transaction(async () => {
          await doc.set({ score: 2 }).save();
          await doc.set({ score: 1, note: fail ? "undone" : "kept" }).save();
          if (fail) throw new Error("rollback-probe");
        });
      await expect(flip(true)).rejects.toThrow("rollback-probe");
      await other.updateOneByQuery({ id }, { title: "Renamed" });
      await doc.save();
      const retried = await storedOf(id);
      expect([retried.title, retried.score, retried.note]).toEqual(["Renamed", 1, "undone"]);
      await flip(false);
      const committed = await storedOf(id);
      expect([committed.title, committed.score, committed.note]).toEqual(["Renamed", 1, "kept"]);
    });

    test("a field a save hook set stays as the hook left it when the document is saved again", async () => {
      schema.pre("save", function (this: { title: string; note?: string }) {
        this.note = `about ${this.title}`;
      });
      schema.pre("save", function (this: { title: string }) {
        this.title = this.title.trim();
      });
      const { id } = await store.create({ title: "Draft" });
      const doc = await store.pickById(id);
      await doc.set({ title: " Final " }).save();
      await other.updateOneByQuery({ id }, { title: "Renamed" });
      await doc.set({ score: 3 }).save();
      const stored = await storedOf(id);
      expect([stored.title, stored.score, stored.note]).toEqual(["Renamed", 3, "about Renamed"]);
    });

    test("a save that a removal overtakes is refused, and the removed row is left as it was", async () => {
      const { id } = await store.create({ title: "Draft", score: 1 });
      const heard: unknown[] = [];
      schema.post("save", () => void heard.push("post"));
      store.onWrite((written) => void heard.push(written?.doc.title));
      meanwhile("save", async () => await other.remove(id));
      const saving = (await store.pickById(id)).set({ title: "Published" }).save();
      await expect(saving).rejects.toBeInstanceOf(NoDocumentError);
      const stored = await storedOf(id);
      expect([stored.title, stored.removedAt === null]).toEqual(["Draft", false]);
      expect(heard).toEqual([]);
    });

    test("of two removals of one document one removes it, and its hooks run once", async () => {
      const { id } = await store.create({ title: "Draft" });
      let removals = 0;
      schema.post("remove", () => void removals++);
      const outcomes = await Promise.allSettled([store.remove(id), store.remove(id), store.remove(id)]);
      expect(outcomes.map(({ status }) => status).sort()).toEqual(["fulfilled", "rejected", "rejected"]);
      for (const outcome of outcomes)
        if (outcome.status === "rejected") expect(outcome.reason).toBeInstanceOf(NoDocumentError);
      expect(removals).toBe(1);
    });

    test("a removal overtaken by another keeps the time the first one stamped", async () => {
      const { id } = await store.create({ title: "Draft" });
      let first: unknown;
      meanwhile("remove", async () => {
        first = (await other.remove(id)).removedAt;
        await Bun.sleep(5);
      });
      await expect(store.remove(id)).rejects.toBeInstanceOf(NoDocumentError);
      expect((await storedOf(id)).removedAt).toEqual(first);
    });

    test("a save waiting on a removal another transaction holds is refused once that commits", async () => {
      const { id } = await store.create({ title: "Draft" });
      let release!: () => void;
      const held = new Promise<void>((resolve) => {
        release = resolve;
      });
      let entered!: () => void;
      const removed = new Promise<void>((resolve) => {
        entered = resolve;
      });
      const doc = await store.pickById(id);
      const removal = driver.database.transaction(async () => {
        await store.remove(id);
        entered();
        await held;
      });
      await removed;
      const saving = doc.set({ title: "Published" }).save();
      const outcome = saving.then(
        () => null,
        (error: unknown) => error,
      );
      await Bun.sleep(20);
      release();
      await removal;
      expect(await outcome).toBeInstanceOf(NoDocumentError);
      expect((await storedOf(id)).title).toBe("Draft");
    });

    test("a save beside another answers, and tells its listeners, the row both left behind", async () => {
      const { id } = await store.create({ title: "Draft", score: 1, tags: ["a"] });
      const heard: unknown[] = [];
      schema.post("save", function (this: { title: string; score: number }) {
        heard.push(["post", this.title, this.score]);
      });
      store.onWrite((written) => {
        if (written) heard.push(["listener", written.doc.title, written.doc.score]);
      });
      meanwhile("save", async () => await other.updateOneByQuery({ id }, { score: 7, tags: ["b"] }));
      const saved = await (await store.pickById(id)).set({ title: "Published" }).save();
      expect([saved.title, saved.score, saved.tags]).toEqual(["Published", 7, ["b"]]);
      expect(heard).toEqual([
        ["listener", "Published", 7],
        ["post", "Published", 7],
      ]);
      await other.updateOneByQuery({ id }, { score: 8 });
      await saved.set({ note: "seen" }).save();
      expect((await storedOf(id)).score).toBe(8);
    });

    test("upserts by one filter at the same moment store one row, and each of them counts", async () => {
      const hits: unknown[] = [];
      schema.post("create", function (this: { title: string }) {
        hits.push(this.title);
      });
      const results = await Promise.all(
        Array.from({ length: 12 }, (_, idx) =>
          (idx % 2 ? other : store).updateOneByQuery(
            { title: idx % 3 ? "Visits" : "Sales" },
            ({ inc }) => ({ score: inc(1) }),
            { upsert: true },
          ),
        ),
      );
      const rows = (await store.find({}, { sort: { title: 1 } })) as { title: string; score: number }[];
      expect(rows.map(({ title, score }) => [title, score])).toEqual([
        ["Sales", 4],
        ["Visits", 8],
      ]);
      expect(results.filter(({ upsertedId }) => upsertedId)).toHaveLength(2);
      expect(new Set(hits).size).toBe(hits.length);
    });
  });
};

for (const kind of ConformanceEnv.sqlDrivers("concurrent writes")) describeDriver(kind);
