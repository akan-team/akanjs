import { afterEach, beforeEach, describe, expect, type Mock, spyOn, test } from "bun:test";
import { Int } from "akanjs/base";
import { Logger } from "akanjs/common";
import { ConstantRegistry, via } from "akanjs/constant";
import {
  by,
  createDocumentQueryHelper,
  type DatabaseCls,
  DatabaseRegistry,
  type DocumentQuery,
  DocumentSchema,
  documentUpdateHelper as u,
  from,
  into,
} from "akanjs/document";
import { ConformanceEnv, type SqlDriver, type SqlDriverKind } from "../../../test/conformance";
import { SqlDocumentStore } from "./SqlDocumentStore";

const q = createDocumentQueryHelper();

class NoticeAudience extends via((f) => ({ roles: f([String]) })) {}
class NoticeInput extends via((f) => ({
  title: f(String),
  tags: f([String]).optional(),
  readBy: f([String]),
  audience: f(NoticeAudience).optional(),
  seats: f([[Int]]),
})) {}
class NoticeObject extends via(NoticeInput, () => ({})) {}
class NoticeLight extends via(NoticeObject, ["title"] as const, () => ({})) {}
class NoticeFull extends via(NoticeObject, NoticeLight, () => ({})) {}
class NoticeInsight extends via(NoticeFull, (f) => ({ count: f(Int, { default: 0, accumulate: {} }) })) {}
const noticeConstant = ConstantRegistry.buildModel(
  "noticeConf",
  NoticeInput,
  NoticeObject,
  NoticeFull,
  NoticeLight,
  NoticeInsight,
  { NoticeInput, NoticeObject, NoticeFull, NoticeLight, NoticeInsight },
);
class NoticeFilter extends from(NoticeFull, () => ({ query: {}, sort: {} })) {}
class NoticeDoc extends by(NoticeFull) {}
class NoticeModel extends into(NoticeDoc, NoticeFilter, noticeConstant, () => ({})) {}
const noticeDatabase = DatabaseRegistry.buildModel(
  "noticeConf",
  NoticeInput as unknown as DatabaseCls<InstanceType<typeof NoticeInput>>,
  NoticeDoc,
  NoticeModel,
  NoticeObject,
  NoticeInsight as unknown as Parameters<typeof DatabaseRegistry.buildModel>[5],
  NoticeFilter,
);

const rows = [
  { title: "both", tags: ["keep", "old"], readBy: ["ann"], audience: { roles: ["admin"] }, seats: [[1, 2]] },
  { title: "none", tags: [], readBy: [], audience: { roles: [] }, seats: [] },
  { title: "old", tags: ["old"], readBy: ["bob"], audience: { roles: ["guest"] }, seats: [[3]] },
  { title: "unset", tags: null, readBy: [], audience: null, seats: [] },
];
const titles = rows.map(({ title }) => title);

const describeDriver = (kind: SqlDriverKind) => {
  describe(`one value asked of a whole list (${kind})`, () => {
    let driver: SqlDriver;
    let store: SqlDocumentStore;
    let warn: Mock<Logger["warn"]>;
    const storeOf = (schema = new DocumentSchema()) =>
      new SqlDocumentStore(driver.database, noticeConstant, noticeDatabase, schema, driver.dialect);
    const found = async (query: DocumentQuery) =>
      (await store.find(query, { sort: { title: 1 } })).map((doc) => String((doc as { title?: unknown }).title));
    const told = () => warn.mock.calls.map(([text]) => String(text)).filter((text) => text.includes("is a list"));

    beforeEach(async () => {
      driver = await ConformanceEnv.openSqlDriver(kind);
      store = storeOf();
      await store.ensure();
      await store.createMany(rows);
      warn = spyOn(Logger.prototype, "warn").mockImplementation(() => undefined);
    });
    afterEach(async () => {
      warn.mockRestore();
      await store.close();
      await driver.close();
    });

    test("answers as before, and the log names each field and operator once with what to write", async () => {
      for (let time = 0; time < 2; time++) {
        expect(await found({ tags: q.eq("keep") })).toEqual([]);
        expect(await found({ tags: q.ne("keep") })).toEqual(["both", "none", "old"]);
      }
      expect(await found({ tags: { ne: "old" } })).toEqual(["both", "none", "old"]);
      expect(told()).toEqual([
        'noticeConf.tags is a list, and q.eq() compares the whole of it with one value, which matches no row. A later version refuses it. Write { "tags": q.has(value) }',
        'noticeConf.tags is a list, and q.ne() compares the whole of it with one value, which matches every row with a list, one that holds the value too. A later version refuses it. Write q.not({ "tags": q.has(value) })',
      ]);
    });

    test("names a list inside an object and one inside a list by its field", async () => {
      expect(await found({ "audience.roles": q.ne("admin") })).toEqual(["both", "none", "old"]);
      expect(await found({ "audience.roles": q.notOneOf(["admin"]) })).toEqual(["both", "none", "old"]);
      expect(await found({ "seats.0": q.eq(1) })).toEqual([]);
      expect(await found({ "seats.1": q.eq(1) })).toEqual([]);
      expect(told().map((text) => text.split(" compares")[0])).toEqual([
        "noticeConf.audience.roles is a list, and q.ne()",
        "noticeConf.audience.roles is a list, and q.notOneOf()",
        "noticeConf.seats.0 is a list, and q.eq()",
      ]);
    });

    test("what it says to write finds the rows that were meant", async () => {
      expect(await found({ tags: q.has("keep") })).toEqual(["both"]);
      expect(await found(q.not({ tags: q.has("keep") }))).toEqual(["none", "old", "unset"]);
      expect(await found({ "audience.roles": q.has("admin") })).toEqual(["both"]);
      expect(await found(q.not({ "audience.roles": q.has("admin") }))).toEqual(["none", "old", "unset"]);
      expect(told()).toEqual([]);
    });

    test("says nothing of a whole list, of no value, of one item, or of an index as it is declared", async () => {
      expect(await found({ tags: q.eq(["old"]) })).toEqual(["old"]);
      expect(await found({ tags: q.ne(["old"]) })).toEqual(["both", "none"]);
      expect(await found({ tags: q.eq(null) })).toEqual(["unset"]);
      expect(await found({ tags: q.ne(null) })).toEqual(["both", "none", "old"]);
      expect(await found({ tags: "old" })).toEqual(["both", "old"]);
      expect(await found({ tags: q.notOneOf(["keep"]) })).toEqual(["none", "old", "unset"]);
      expect(await found({ "tags.0": q.eq("old") })).toEqual(["old"]);
      expect(await found({ "seats.0.0": q.ne(3) })).toEqual(["both"]);
      expect(await found({ title: q.ne("old") })).toEqual(["both", "none", "unset"]);
      const schema = new DocumentSchema();
      schema.index({ title: 1 }, { where: { tags: q.ne("keep") } });
      await storeOf(schema).ensure();
      expect(told()).toEqual([]);
    });

    test("an update that is right on every row goes on, and is named", async () => {
      const read = await store.updateManyByQuery({ readBy: q.ne("ann") }, { readBy: u.addToSet("ann") });
      expect(read.modifiedCount).toBe(4);
      expect(await found({ readBy: "ann" })).toEqual(titles);
      expect((await store.findOne({ title: "both" }))?.readBy).toEqual(["ann"]);
      expect(told()).toHaveLength(1);
    });

    const removals: [name: string, query: DocumentQuery][] = [
      ["q.ne", { title: q.oneOf(titles), tags: q.ne("keep") }],
      ["the operator as a key", { tags: { ne: "keep" } }],
      ["q.not of q.eq", q.not({ tags: q.eq("keep") })],
      ["q.any", q.all({ title: "both" }, q.any({ title: "x" }, { tags: q.ne("keep") }))],
      ["a list inside an object", { "audience.roles": q.ne("admin") }],
      ["q.notOneOf of one", { "audience.roles": q.notOneOf(["admin"]) }],
    ];
    test.each(removals)("a removal it would let reach every row is refused: %s", async (_, query) => {
      for (const remove of [
        async () => await store.removeManyByQuery(query),
        async () => await store.removeManyByQuery(query, { batches: true }),
        async () => await store.removeOneByQuery(query),
        async () => await store.purgeManyByQuery(query),
      ])
        await expect(remove()).rejects.toThrow(/would remove rows whatever "[\w.]+" holds.* Write q\.not\(\{/);
      expect(await found({})).toEqual(titles);
    });

    test("a removal that names the rows it means, or none, goes on", async () => {
      expect((await store.removeManyByQuery({ tags: q.eq("keep") })).modifiedCount).toBe(0);
      expect((await store.removeManyByQuery(q.not({ tags: q.ne("keep") }))).modifiedCount).toBe(0);
      expect((await store.removeManyByQuery({ title: "old", tags: q.ne(["keep"]) })).modifiedCount).toBe(1);
      expect((await store.removeManyByQuery(q.not({ tags: q.has("keep") }))).modifiedCount).toBe(2);
      expect(await found({})).toEqual(["both"]);
      expect(await store.purgeManyByQuery({ tags: q.ne(null) })).toBe(3);
    });
  });
};

for (const kind of ConformanceEnv.sqlDrivers("one value asked of a whole list")) describeDriver(kind);
