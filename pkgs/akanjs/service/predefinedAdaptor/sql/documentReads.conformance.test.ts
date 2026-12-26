import { afterAll, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { type Cls, Int } from "akanjs/base";
import { ConstantRegistry, via } from "akanjs/constant";
import {
  by,
  type DatabaseCls,
  DatabaseRegistry,
  type DocumentQuery,
  DocumentSchema,
  from,
  into,
  NoDocumentError,
} from "akanjs/document";
import { ConformanceEnv, type SqlDriver, type SqlDriverKind } from "../../../test/conformance";
import { sentStatements } from "./sentStatements.fixture";
import { SqlDocumentStore } from "./SqlDocumentStore";
import type { DocumentRecord, FindManyOptions } from "./types";

class ReadInput extends via((f) => ({
  title: f(String),
  status: f(String, { default: "open" }),
  score: f(Int, { default: 0 }),
})) {}
class ReadObject extends via(ReadInput, () => ({})) {}
class ReadLight extends via(ReadObject, ["title", "score"] as const, () => ({})) {}
class ReadFull extends via(ReadObject, ReadLight, () => ({})) {}
class ReadInsight extends via(ReadFull, (f) => ({
  count: f(Int, { default: 0, accumulate: {} }),
  scoreSum: f(Int, { default: 0, accumulate: { $sum: "score", status: "open" } }),
})) {}
const readConstant = ConstantRegistry.buildModel("readConf", ReadInput, ReadObject, ReadFull, ReadLight, ReadInsight, {
  ReadInput,
  ReadObject,
  ReadFull,
  ReadLight,
  ReadInsight,
});
class ReadFilter extends from(ReadFull, () => ({ query: {}, sort: {} })) {}
class ReadDoc extends by(ReadFull) {}
class ReadModel extends into(ReadDoc, ReadFilter, readConstant, () => ({})) {}
const readDatabase = DatabaseRegistry.buildModel(
  "readConf",
  ReadInput as unknown as DatabaseCls<InstanceType<typeof ReadInput>>,
  ReadDoc,
  ReadModel,
  ReadObject,
  ReadInsight as unknown as Parameters<typeof DatabaseRegistry.buildModel>[5],
  ReadFilter,
);
const light = ReadLight as unknown as Cls;

class OwnFind extends SqlDocumentStore {
  override async find(query?: DocumentQuery, options?: FindManyOptions) {
    return (await super.find(query, options)).map((doc) => Object.assign(doc, { foundBy: "own" }));
  }
}
class OwnIds extends SqlDocumentStore {
  override async findIds(query?: DocumentQuery, options?: FindManyOptions) {
    return (await super.findIds(query, options)).map((id) => `own-${id}`);
  }
}
class OwnDocuments extends SqlDocumentStore {
  override hydrate(...args: Parameters<SqlDocumentStore["hydrate"]>) {
    return Object.assign(super.hydrate(...args), { builtBy: "own" });
  }
}

const describeDriver = (kind: SqlDriverKind) => {
  describe(`sql document reads (${kind})`, () => {
    let driver: SqlDriver;
    let store: SqlDocumentStore;
    let ids: string[];
    const storeOf = (Store: typeof SqlDocumentStore) =>
      new Store(driver.database, readConstant, readDatabase, new DocumentSchema(), driver.dialect);

    beforeAll(async () => {
      driver = await ConformanceEnv.openSqlDriver(kind);
      store = storeOf(SqlDocumentStore);
      await store.ensure();
    });
    beforeEach(async () => {
      await driver.database.getConnection().execute(`DELETE FROM "readConf"`);
      const made = await store.createMany([
        { title: "first", score: 1, createdAt: new Date(1_000) },
        { title: "second", score: 2, createdAt: new Date(2_000) },
        { title: "third", score: 4, createdAt: new Date(3_000), status: "done" },
        { title: "gone", score: 8, createdAt: new Date(4_000) },
      ]);
      ids = made.map(({ id }) => String(id));
      await store.remove(ids[3] ?? "");
    });
    afterAll(async () => {
      await driver?.close();
    });

    const titlesOf = (docs: DocumentRecord[]) => docs.map(({ title }) => title);
    // Postgres has no expression that packs a row into text, so its lists are always read as documents.
    const isText = kind === "sqlite";
    const textOf = async (query?: DocumentQuery) =>
      isText
        ? titlesOf(JSON.parse((await store.textReader(light)?.(query, { sort: { score: 1 } })) ?? "[]"))
        : store.textReader(light);
    const everyRead = async () => ({
      find: titlesOf(await store.find({}, { sort: { score: 1 } })),
      selected: titlesOf(await store.find({}, { sort: { score: 1 }, select: { title: true } })),
      text: await textOf({}),
      findIds: await store.findIds({}, { sort: { score: 1 } }),
      findOne: (await store.findOne({}))?.title,
      count: await store.count({}),
      sum: await store.sum("score", {}),
      insight: await store.insight({}),
      group: (await store.group({}, { by: ["status"], sum: ["score"] })).map(({ key, sum }) => [key.status, sum.score]),
      latestPer: titlesOf(await store.latestPer({}, { by: "status" })),
    });

    test("every read without a query is of the live rows, and an insight's condition narrows its own sum alone", async () => {
      expect(titlesOf(await store.find())).toEqual(["third", "second", "first"]);
      expect(await textOf()).toEqual(isText ? ["first", "second", "third"] : null);
      expect(await store.findIds()).toEqual([ids[2], ids[1], ids[0]] as string[]);
      expect((await store.findOne())?.title).toBe("third");
      expect(await store.exists()).toBe(ids[2] as string);
      expect([await store.count(), await store.sum("score")]).toEqual([3, 7]);
      expect(await store.insight()).toEqual({ count: 3, scoreSum: 3 });
      expect((await store.group(undefined, { by: ["status"] })).map(({ count }) => count)).toEqual([1, 2]);
      expect(titlesOf(await store.latestPer(undefined, { by: "status" }))).toEqual(["third", "second"]);
      expect([await store.count({}, { withRemoved: true }), await store.exists({ title: "gone" })]).toEqual([4, null]);
      expect(await store.exists({ title: "gone" }, { withRemoved: true })).toBe(ids[3] as string);
    });

    test("one document or id is the first of the sort past the skip, and is asked for alone", async () => {
      const sorted = { sort: { score: 1 }, skip: 1 } as const;
      expect((await store.findOne({}, sorted))?.title).toBe("second");
      expect((await store.pickOne({}, sorted)).title).toBe("second");
      expect(await store.findId({}, sorted)).toBe(ids[1] as string);
      expect((await store.findOne({}, { limit: 3 } as object))?.title).toBe("third");
      const asked = await sentStatements(driver, async () => {
        await store.findOne({}, sorted);
        await store.findId({}, sorted);
      });
      expect(asked).toHaveLength(2);
      for (const sql of asked) expect(sql).toContain("LIMIT");
    });

    test("a sample is of the matches in no order, and one of them where one is asked for", async () => {
      const open = { status: "open" };
      expect(titlesOf(await store.find(open, { sample: 1, limit: 5 })).toSorted()).toEqual(["first", "second"]);
      expect(await store.findIds({}, { sample: 1, limit: 2 })).toHaveLength(2);
      expect(["first", "second"]).toContain((await store.findOne(open, { sample: true }))?.title);
      expect(ids.slice(0, 2)).toContain((await store.findId(open, { sample: true })) ?? "");
      const [sampledDoc, sampledId, sorted] = await sentStatements(driver, async () => {
        await store.findOne(open, { sample: true });
        await store.findId(open, { sample: true });
        await store.findOne(open, { sample: false });
      });
      for (const sql of [sampledDoc, sampledId]) expect(sql).toMatch(/ORDER BY random\(\) LIMIT/);
      expect(sorted).not.toContain("random()");
    });

    test("a pick that finds nothing names the table and what was asked for", async () => {
      const missing = "f".repeat(24);
      expect(await store.findOne({ title: "none" })).toBeNull();
      expect(await store.findId({ title: "none" })).toBeNull();
      await expect(store.pickOne({ title: "none" })).rejects.toThrow('No Document (readConf): {"title":"none"}');
      const refusal = await store.pickById(missing).catch((error: unknown) => error);
      expect(refusal).toBeInstanceOf(NoDocumentError);
      expect(refusal).toMatchObject({
        message: `No Document (readConf): ${missing}`,
        lookup: { refName: "readConf", id: missing },
      });
    });

    test("every read inside a transaction sees what it wrote, and none beside it does", async () => {
      const before = await everyRead();
      const { promise: written, resolve: isWritten } = Promise.withResolvers<void>();
      const { promise: released, resolve: release } = Promise.withResolvers<void>();
      let inside: typeof before | undefined;
      const transaction = driver.database.transaction(async () => {
        await store.create({ title: "fourth", score: 16, createdAt: new Date(9_000) });
        inside = await everyRead();
        isWritten();
        await released;
        throw new Error("rollback-probe");
      });
      await Promise.race([written, transaction.catch(() => undefined)]);
      const beside = await everyRead();
      release();
      await expect(transaction).rejects.toThrow("rollback-probe");
      expect(inside).toEqual({
        find: ["first", "second", "third", "fourth"],
        selected: ["first", "second", "third", "fourth"],
        text: isText ? ["first", "second", "third", "fourth"] : null,
        findIds: [...ids.slice(0, 3), expect.any(String)],
        findOne: "fourth",
        count: 4,
        sum: 23,
        insight: { count: 4, scoreSum: 19 },
        group: [
          ["done", 4],
          ["open", 19],
        ],
        latestPer: ["fourth", "third"],
      });
      expect(beside).toEqual(before);
      expect(await everyRead()).toEqual(before);
    });

    test("a read that is refused rejects, and none throws where it is called", async () => {
      const refused = { title: { $where: "1" } } as unknown as DocumentQuery;
      const reads = [
        () => store.find(refused),
        () => store.findIds(refused),
        () => store.findOne(refused),
        () => store.findId(refused),
        () => store.pickOne(refused),
        () => store.exists(refused),
        ...(isText ? [() => store.textReader(light)?.(refused)] : []),
        () => store.count(refused),
        () => store.sum("score", refused),
        () => store.sum("nothing"),
        () => store.insight(refused),
        () => store.group(refused, { by: ["status"] }),
        () => store.group({}, {}),
        () => store.latestPer(refused, { by: "status" }),
        () => store.latestPer({}, { by: "nothing" as never }),
      ].map((read) => read());
      const settled = await Promise.allSettled(reads);
      expect(settled.map(({ status }) => status)).toEqual(reads.map(() => "rejected"));
    });

    test("the newest of each value is a document: it saves what it changed alone, and cannot tell what is modified", async () => {
      const [, second] = await store.latestPer({}, { by: "status" });
      expect(() => second.isModified()).toThrow("isModified() is unavailable");
      await store.updateOneByQuery({ id: ids[1] } as DocumentQuery, { score: 20 });
      await second.set({ title: "renamed" }).save();
      expect(await store.pickById(ids[1] ?? "")).toMatchObject({ title: "renamed", score: 20 });
    });

    describe("of a store of an app's own", () => {
      test("one document is what its `find` answers, and no list goes round it as text", async () => {
        const own = storeOf(OwnFind);
        for (const doc of [
          await own.findOne({ title: "first" }),
          await own.pickOne({ title: "first" }),
          await own.pickById(ids[0] ?? ""),
        ])
          expect(doc).toMatchObject({ title: "first", foundBy: "own" });
        expect([own.textReader(light) === null, store.textReader(light) === null]).toEqual([true, !isText]);
      });

      test("one id is what its `findIds` answers", async () => {
        const own = storeOf(OwnIds);
        expect(await own.findId({ title: "first" })).toBe(`own-${ids[0]}`);
        expect(await own.exists({ title: "first" })).toBe(`own-${ids[0]}`);
      });

      test("every document read is what its `hydrate` builds", async () => {
        const own = storeOf(OwnDocuments);
        const [found] = await own.find({ title: "first" });
        const built = {
          found,
          selected: (await own.find({ title: "first" }, { select: { title: true } }))[0],
          newest: (await own.latestPer({ title: "first" }, { by: "status" }))[0],
          deserialized: own.deserialize(store.serialize(found)),
          rehydrated: own.rehydrate(found),
        };
        for (const [how, doc] of Object.entries(built))
          expect({ how, title: doc.title, builtBy: doc.builtBy }).toEqual({ how, title: "first", builtBy: "own" });
        expect(own.textReader(light)).toBeNull();
      });
    });
  });
};

for (const kind of ConformanceEnv.sqlDrivers("document reads")) describeDriver(kind);
