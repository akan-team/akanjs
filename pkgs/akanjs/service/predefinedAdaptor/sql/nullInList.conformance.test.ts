import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { ID, Int } from "akanjs/base";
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

class NulledInput extends via((f) => ({
  title: f(String),
  team: f(ID).optional(),
  tags: f([String]).optional(),
  hits: f(Int, { default: 0 }),
})) {}
class NulledObject extends via(NulledInput, () => ({})) {}
class NulledLight extends via(NulledObject, ["title"] as const, () => ({})) {}
class NulledFull extends via(NulledObject, NulledLight, () => ({})) {}
class NulledInsight extends via(NulledFull, (f) => ({ count: f(Int, { default: 0, accumulate: {} }) })) {}
const nulledConstant = ConstantRegistry.buildModel(
  "nulledConf",
  NulledInput,
  NulledObject,
  NulledFull,
  NulledLight,
  NulledInsight,
  { NulledInput, NulledObject, NulledFull, NulledLight, NulledInsight },
);
class NulledFilter extends from(NulledFull, () => ({ query: {}, sort: {} })) {}
class NulledDoc extends by(NulledFull) {}
class NulledModel extends into(NulledDoc, NulledFilter, nulledConstant, () => ({})) {}
const nulledDatabase = DatabaseRegistry.buildModel(
  "nulledConf",
  NulledInput as unknown as DatabaseCls<InstanceType<typeof NulledInput>>,
  NulledDoc,
  NulledModel,
  NulledObject,
  NulledInsight as unknown as Parameters<typeof DatabaseRegistry.buildModel>[5],
  NulledFilter,
);

const rows = [
  { title: "mine", team: "t1", tags: ["x", "y"] },
  { title: "theirs", team: "t2", tags: ["y"] },
  { title: "nobody's", team: null, tags: null },
  { title: "never set" },
  { title: "tagged", tags: ["y"] },
];
const titles = rows.map(({ title }) => title).sort();
const cases: [name: string, query: DocumentQuery, found: string[]][] = [
  ["one of a team and a null", { team: q.oneOf(["t1", null]) }, ["mine"]],
  ["one of a null alone", { team: q.oneOf([null, null]) }, []],
  ["the same as operators", { team: { oneOf: ["t1", null] } }, ["mine"]],
  ["none of a team and a null", { team: q.notOneOf(["t1", null]) }, ["theirs"]],
  ["none of an empty list", { team: q.notOneOf([]) }, titles],
  ["not one of a team and a null", q.not({ team: q.oneOf(["t1", null]) }), ["theirs"]],
  ["not one of a null alone, as of an empty list", q.not({ team: q.oneOf([null]) }), titles],
  ["not none of a team and a null", q.not({ team: q.notOneOf(["t1", null]) }), ["mine"]],
  ["a list field with one of a value and a null", { tags: q.oneOf(["x", null]) }, ["mine"]],
  ["a list field with one of a null alone", { tags: q.oneOf([null]) }, []],
  [
    "a list field with none of a value and a null",
    { tags: q.notOneOf(["x", null]) },
    ["never set", "nobody's", "tagged", "theirs"],
  ],
  ["a list field beside a team", { tags: q.oneOf(["y", null]), team: q.oneOf([null, "t2"]) }, ["theirs"]],
  ["a value of a list field beside one of a null alone", { tags: "y", team: q.oneOf([null]) }, []],
  ["a value of a list field beside one of a team and a null", { tags: "y", team: q.oneOf(["t1", null]) }, ["mine"]],
  ["the rows without a team", q.empty("team"), ["never set", "nobody's", "tagged"]],
];

const describeDriver = (kind: SqlDriverKind, indexed: boolean) => {
  describe(`a null in a list finds no row without a value (${kind}${indexed ? ", with indexes" : ""})`, () => {
    let driver: SqlDriver;
    let store: SqlDocumentStore;
    beforeEach(async () => {
      driver = await ConformanceEnv.openSqlDriver(kind);
      const schema = new DocumentSchema();
      if (indexed)
        schema
          .index({ removedAt: 1, team: 1, createdAt: -1 })
          .index({ removedAt: 1, tags: 1, team: 1 })
          .index({ removedAt: 1, createdAt: -1 }, { name: "nulledConf_owned", where: { team: q.ne(null) } });
      store = new SqlDocumentStore(driver.database, nulledConstant, nulledDatabase, schema, driver.dialect);
      await store.ensure();
      for (const row of rows) await store.create({ ...row });
    });
    afterEach(async () => {
      await driver?.close();
    });
    const titlesOf = (docs: { title?: unknown }[]) => docs.map(({ title }) => String(title)).sort();

    test("in a read, a page and a count", async () => {
      for (const [name, query, found] of cases) {
        expect([name, titlesOf(await store.find(query))]).toEqual([name, found]);
        expect([name, titlesOf(await store.find(query, { sort: { createdAt: -1 }, limit: 20 }))]).toEqual([
          name,
          found,
        ]);
        expect([name, await store.count(query)]).toEqual([name, found.length]);
      }
    });

    test("in an update by query", async () => {
      for (const [name, query, found] of cases) {
        const { modifiedCount } = await store.updateManyByQuery(query, { hits: u.inc(1) });
        expect([name, modifiedCount]).toEqual([name, found.length]);
        expect([name, titlesOf(await store.find({ hits: q.gt(0) }))]).toEqual([name, found]);
        await store.updateManyByQuery({}, { hits: 0 });
      }
    });

    test("in a purge by query", async () => {
      for (const [name, query, found] of cases) {
        expect([name, await store.purgeManyByQuery(query)]).toEqual([name, found.length]);
        const left = titles.filter((title) => !found.includes(title));
        expect([name, titlesOf(await store.find({}))]).toEqual([name, left]);
        for (const row of rows) if (found.includes(row.title)) await store.create({ ...row });
      }
    });

    test("none of a null alone is refused, so no write by it reaches every row", async () => {
      for (const query of [
        { team: q.notOneOf([null]) },
        { tags: q.notOneOf([null, null]) },
        { tags: "y", team: { notOneOf: [null] } },
        q.any({ title: "mine" }, { team: q.notOneOf([null]) }),
      ]) {
        const refused = "with: notOneOf was given null";
        await expect(store.find(query)).rejects.toThrow(refused);
        await expect(store.purgeManyByQuery(query)).rejects.toThrow(refused);
        await expect(store.updateManyByQuery(query, { hits: 1 })).rejects.toThrow(refused);
        await expect(store.removeManyByQuery(query)).rejects.toThrow(refused);
      }
      expect(titlesOf(await store.find({ hits: 0 }))).toEqual(titles);
    });

    test("an upsert by such a list inserts a row when only one without a value is there", async () => {
      const upsert = async (team: DocumentQuery) =>
        await store.updateOneByQuery({ ...team, title: "nobody's" }, { hits: u.inc(1) }, { upsert: true });
      expect((await upsert({ team: null })).upsertedId).toBeNull();
      expect((await upsert({ team: q.oneOf(["t9", null]) })).upsertedId).not.toBeNull();
      expect(titlesOf(await store.find({ title: "nobody's" }))).toEqual(["nobody's", "nobody's"]);
    });
  });
};

for (const kind of ConformanceEnv.sqlDrivers("sql null in a list"))
  for (const indexed of [false, true]) describeDriver(kind, indexed);
