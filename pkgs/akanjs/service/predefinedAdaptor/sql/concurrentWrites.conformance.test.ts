import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { Int } from "akanjs/base";
import { ConstantRegistry, via } from "akanjs/constant";
import {
  by,
  type DatabaseCls,
  DatabaseRegistry,
  DocumentSchema,
  documentUpdateHelper,
  from,
  into,
  NoDocumentError,
} from "akanjs/document";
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

    test.each([undefined, { refuseOverwrite: true }] as const)(
      "a field the row held nothing for keeps what another write gives it while a save is on its way (%j)",
      async (options) => {
        const { id } = await store.create({ title: "Draft" });
        await store.updateOneByQuery({ id }, { score: documentUpdateHelper.unset() });
        const doc = await store.pickById(id);
        meanwhile("save", async () => await other.updateOneByQuery({ id }, { note: "kept", score: 7 }));
        const saved = await doc.set({ title: "Published" }).save(options);
        expect(await storedOf(id)).toMatchObject({ title: "Published", note: "kept", score: 7 });
        expect([saved.note, saved.score]).toEqual(["kept", 7]);
      },
    );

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

    describe("saved with refuseOverwrite", () => {
      const refusal = { statusCode: 409, message: "base.error.changedMeanwhile" };
      const save = { refuseOverwrite: true };

      test("of two that add to one list the later is refused, and adds to what is stored once it is refreshed", async () => {
        const { id } = await store.create({ title: "Draft", tags: ["a"] });
        const [first, second] = [await store.pickById(id), await other.pickById(id)];
        await first.set({ tags: [...first.tags, "b"] }).save(save);
        const add = async () => await second.set({ title: "Published", tags: [...second.tags, "c"] }).save(save);
        await expect(add()).rejects.toMatchObject({ ...refusal, data: { field: "tags" } });
        expect(await storedOf(id)).toMatchObject({ title: "Draft", tags: ["a", "b"] });
        await second.refresh();
        await add();
        expect(await storedOf(id)).toMatchObject({ title: "Published", tags: ["a", "b", "c"] });
      });

      test("a count two raise to the same number is counted once more, not lost", async () => {
        const { id } = await store.create({ title: "Draft", score: 1 });
        const [first, second] = [await store.pickById(id), await other.pickById(id)];
        await first.set({ score: first.score + 1 }).save(save);
        await expect(second.set({ score: second.score + 1 }).save(save)).rejects.toMatchObject(refusal);
      });

      test("a list two push to in place refuses the later, and one that changes nothing is saved", async () => {
        const { id } = await store.create({ title: "Draft", tags: ["a"] });
        const [first, second, third] = [await store.pickById(id), await other.pickById(id), await other.pickById(id)];
        first.tags.push("b");
        await first.save(save);
        second.tags.push("c");
        await expect(second.save(save)).rejects.toMatchObject({ ...refusal, data: { field: "tags" } });
        await third.save(save);
        expect((await storedOf(id)).tags).toEqual(["a", "b"]);
      });

      test("a write to another field, before the save or while its hooks run, refuses nothing and stays", async () => {
        const { id } = await store.create({ title: "Draft", score: 1 });
        const doc = await store.pickById(id);
        await other.updateOneByQuery({ id }, { note: "before" });
        meanwhile("save", async () => await other.updateOneByQuery({ id }, { score: 9 }));
        const saved = await doc.set({ title: "Published" }).save(save);
        expect(await storedOf(id)).toMatchObject({ title: "Published", score: 9, note: "before" });
        expect([saved.score, saved.note]).toEqual([9, "before"]);
      });

      test("a write to the same field while its hooks run refuses it", async () => {
        const { id } = await store.create({ title: "Draft", tags: ["a"] });
        const doc = await store.pickById(id);
        meanwhile("save", async () => await other.updateOneByQuery({ id }, { tags: ["a", "b"] }));
        await expect(doc.set({ tags: [...doc.tags, "c"] }).save(save)).rejects.toMatchObject(refusal);
        expect((await storedOf(id)).tags).toEqual(["a", "b"]);
      });

      test("a document saved again goes by what its last save stored, a hook's value included", async () => {
        schema.pre("save", function (this: { title: string }) {
          this.title = this.title.trim();
        });
        const { id } = await store.create({ title: "Draft", score: 1 });
        const doc = await store.pickById(id);
        await doc.set({ title: " Final " }).save(save);
        await doc.set({ title: "Published" }).save(save);
        expect((await storedOf(id)).title).toBe("Published");
        await other.updateOneByQuery({ id }, { score: 5 });
        await doc.set({ title: "Again" }).save(save);
        await expect(doc.set({ score: 2 }).save(save)).rejects.toMatchObject(refusal);
        expect(await storedOf(id)).toMatchObject({ title: "Again", score: 5 });
      });

      test("a field its read left out is written, and a document never read is refused before anything is", async () => {
        const { id } = await store.create({ title: "Draft", note: "first" });
        const doc = await store.findOne({ id }, { select: { title: true } });
        await doc.set({ note: "second" }).save(save);
        expect((await storedOf(id)).note).toBe("second");
        const built = store.hydrate({ id, title: "Built" });
        await expect(built.save(save)).rejects.toThrow("never read");
        expect((await storedOf(id)).title).toBe("Draft");
      });

      test("a field named beside the changed ones refuses the save once it is stored otherwise, before it or while its hooks run", async () => {
        const { id } = await store.create({ title: "Draft", tags: ["a"] });
        const [first, second] = [await store.pickById(id), await store.pickById(id)];
        const add = async (doc: typeof first) =>
          await doc.set({ tags: [...doc.tags, "b"] }).save({ refuseOverwrite: ["title", "note"] });
        await other.updateOneByQuery({ id }, { note: "taken" });
        await expect(add(first)).rejects.toMatchObject({ ...refusal, data: { field: "note" } });
        expect((await storedOf(id)).tags).toEqual(["a"]);
        await second.refresh();
        meanwhile("save", async () => await other.updateOneByQuery({ id }, { title: "Placed" }));
        await expect(add(second)).rejects.toMatchObject({ ...refusal, data: { field: "title" } });
        expect(await storedOf(id)).toMatchObject({ title: "Placed", tags: ["a"] });
        await second.refresh();
        await other.updateOneByQuery({ id }, { score: 9 });
        await add(second);
        expect(await storedOf(id)).toMatchObject({ title: "Placed", score: 9, tags: ["a", "b"] });
      });

      test("a named field goes by what the document itself saved last, also when nothing else changed", async () => {
        const { id } = await store.create({ title: "Draft" });
        const doc = await store.pickById(id);
        await doc.set({ note: "mine" }).save();
        await doc.set({ title: "Published" }).save({ refuseOverwrite: ["note"] });
        await other.updateOneByQuery({ id }, { note: "theirs" });
        await expect(doc.save({ refuseOverwrite: ["note"] })).rejects.toMatchObject(refusal);
        expect(await storedOf(id)).toMatchObject({ title: "Published", note: "theirs" });
      });

      test("a named field the document was not read with is refused before anything is written", async () => {
        const { id } = await store.create({ title: "Draft", note: "first" });
        const part = await store.findOne({ id }, { select: { title: true } });
        await expect(part.set({ title: "New" }).save({ refuseOverwrite: ["note"] })).rejects.toThrow("compare note of");
        const whole = await store.pickById(id);
        for (const field of ["nowhere", "updatedAt"])
          await expect(whole.set({ title: "New" }).save({ refuseOverwrite: [field] })).rejects.toThrow(
            `compare ${field}`,
          );
        expect((await storedOf(id)).title).toBe("Draft");
      });

      test("every one of many that raise a count at once is counted, each trying until it is let through", async () => {
        const { id } = await store.create({ title: "Draft", score: 0 });
        const raise = async (on: SqlDocumentStore) => {
          const doc = await on.pickById(id);
          for (;;) {
            try {
              return await doc.set({ score: doc.score + 1 }).save(save);
            } catch (error) {
              if ((error as Error).message !== refusal.message) throw error;
              await doc.refresh();
            }
          }
        };
        await Promise.all(Array.from({ length: 12 }, async (_, idx) => await raise(idx % 2 ? other : store)));
        expect((await storedOf(id)).score).toBe(12);
      });

      test("two transactions that read one row before either saves it take from it once each, or roll back", async () => {
        const { id } = await store.create({ title: "Wallet", score: 10 });
        const spend = async (on: SqlDriver, rows: SqlDocumentStore, amount: number) =>
          await on.database.transaction(async () => {
            await rows.create({ title: "Spent", score: amount });
            const doc = await rows.pickById(id);
            await Bun.sleep(30);
            await doc.set({ score: doc.score - amount }).save(save);
          });
        await Promise.allSettled([spend(driver, store, 3), spend(elsewhere, other, 4)]);
        const spent = (await store.find({ title: "Spent" })).reduce((sum, { score }) => sum + score, 0);
        expect(spent).toBeGreaterThan(0);
        expect((await storedOf(id)).score).toBe(10 - spent);
      });
    });

    describe("changed alone", () => {
      type Changed = { id: string; title: string; score: number; set: (patch: object) => Changed };
      const change = async (on: SqlDocumentStore, id: string, make: (doc: Changed) => unknown) =>
        await on.change(id, make as (doc: object) => unknown);

      test("every one of many that raise a count at once is counted, and none is asked for twice", async () => {
        const { id } = await store.create({ title: "Draft", score: 0 });
        let asked = 0;
        const raise = (doc: Changed) => {
          asked += 1;
          return doc.set({ score: doc.score + 1 });
        };
        await Promise.all(
          Array.from({ length: 30 }, async (_, idx) => await change(idx % 2 ? other : store, id, raise)),
        );
        expect([(await storedOf(id)).score, asked]).toEqual([30, 30]);
      });

      test("of two that check one field and change another the later meets what the first left, its hooks unrun", async () => {
        const saved: string[] = [];
        schema.pre("save", function (this: { title: string }) {
          saved.push(this.title);
        });
        const { id } = await store.create({ title: "Draft", tags: ["a"] });
        const place = async () => await change(store, id, (doc) => doc.set({ title: "Placed" }));
        const add = async () =>
          await change(store, id, (doc) => {
            if (doc.title !== "Draft") throw new Error("not a draft");
            return doc.set({ tags: ["a", "b"] });
          });
        const [placed, added] = await Promise.allSettled([place(), add()]);
        expect([placed.status, added.status]).toEqual(["fulfilled", "rejected"]);
        expect((added as PromiseRejectedResult).reason).toMatchObject({ message: "not a draft" });
        expect(await storedOf(id)).toMatchObject({ title: "Placed", tags: ["a"] });
        expect(saved).toEqual(["Draft", "Placed"]);
      });

      test("another write to the row waits for it and is not undone", async () => {
        const { id } = await store.create({ title: "Draft", score: 1 });
        let isDone = false;
        let writing: Promise<unknown> | undefined;
        schema.pre("save", async () => {
          writing = other.updateOneByQuery({ id }, { score: 9 }).then(() => (isDone = true));
          await Bun.sleep(40);
          expect(isDone).toBe(false);
        });
        const changed = await change(store, id, (doc) => doc.set({ title: "Published", score: 2 }));
        expect(changed).toMatchObject({ title: "Published", score: 2 });
        await writing;
        expect(await storedOf(id)).toMatchObject({ title: "Published", score: 9 });
      });

      test("transactions that take from one row and add to another all land, and one that fails leaves nothing", async () => {
        const [from, to] = [await store.create({ title: "From", score: 10 }), await store.create({ title: "To" })];
        const move = async (on: SqlDriver, rows: SqlDocumentStore, amount: number) =>
          await on.database.transaction(async () => {
            await change(rows, to.id, (doc) => doc.set({ score: doc.score + amount }));
            await change(rows, from.id, (doc) => {
              if (doc.score < amount) throw new Error("too little");
              return doc.set({ score: doc.score - amount });
            });
          });
        const moves = [
          move(driver, store, 3),
          move(elsewhere, other, 4),
          move(driver, store, 20),
          move(elsewhere, other, 1),
        ];
        const settled = await Promise.allSettled(moves);
        expect(settled.map(({ status }) => status)).toEqual(["fulfilled", "fulfilled", "rejected", "fulfilled"]);
        expect([(await storedOf(from.id)).score, (await storedOf(to.id)).score]).toEqual([2, 8]);
      });

      test("one that awaits, forgets to return the document or finds none writes nothing", async () => {
        const { id } = await store.create({ title: "Draft" });
        const awaiting = async (doc: Changed) => await Promise.resolve(doc.set({ title: "Late" }));
        await expect(change(store, id, awaiting)).rejects.toThrow("returns the document it was given");
        await expect(change(store, id, (doc) => void doc.set({ title: "Lost" }))).rejects.toThrow("at once");
        expect((await storedOf(id)).title).toBe("Draft");
        await store.remove(id);
        await expect(change(store, id, (doc) => doc)).rejects.toThrow(NoDocumentError);
      });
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
