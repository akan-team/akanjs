import { afterEach, describe, expect, test } from "bun:test";
import { Int } from "akanjs/base";
import { ConstantRegistry, via } from "akanjs/constant";
import { by, type DatabaseCls, DatabaseRegistry, DocumentSchema, from, into, type SchemaOf } from "akanjs/document";
import { SqlDocumentStore } from "akanjs/service";
import { queryPlanOf, sentQueries } from "../../service/predefinedAdaptor/sql/sentStatements.fixture";
import { ConformanceEnv, type SqlDriver, type SqlDriverKind } from "../../test/conformance";
import { modelSchemaOf } from "./modelSchema";

class SortedInput extends via((f) => ({ title: f(String), rank: f(Int).optional(), code: f(String) })) {}
class SortedObject extends via(SortedInput, () => ({})) {}
class SortedLight extends via(SortedObject, ["title"] as const, () => ({})) {}
class SortedFull extends via(SortedObject, SortedLight, () => ({})) {}
class SortedInsight extends via(SortedFull, (f) => ({ count: f(Int, { default: 0, accumulate: {} }) })) {}
const sortedConstant = ConstantRegistry.buildModel(
  "sortedConf",
  SortedInput,
  SortedObject,
  SortedFull,
  SortedLight,
  SortedInsight,
  { SortedInput, SortedObject, SortedFull, SortedLight, SortedInsight },
);
class SortedFilter extends from(SortedFull, () => ({
  query: {},
  sort: {
    ranked: { rank: 1 },
    unranked: { rank: -1 },
    rankedLatest: { rank: -1, createdAt: -1 },
    byCode: { code: 1, id: -1 },
  },
})) {}
class SortedDoc extends by(SortedFull) {}
class SortedModel extends into(SortedDoc, SortedFilter, sortedConstant, () => ({})) {
  static override _onSchema(schema: SchemaOf<SortedModel, SortedDoc>) {
    schema.index({ removedAt: 1, title: 1, rank: 1 }, { name: "sortedConf_titleRank" });
    schema.index({ title: 1, rank: -1 }, { where: { rank: { gte: 0 } } });
    schema.index({ removedAt: 1, title: 1, rank: -1, createdAt: -1 });
    schema.index({ title: 1, rank: 1, code: 1 });
    schema.index({ code: 1, rank: 1 }, { unique: true });
    schema.index({ rank: 1 });
  }
}
const sortedDatabase = DatabaseRegistry.buildModel(
  "sortedConf",
  SortedInput as unknown as DatabaseCls<InstanceType<typeof SortedInput>>,
  SortedDoc,
  SortedModel,
  SortedObject,
  SortedInsight as unknown as Parameters<typeof DatabaseRegistry.buildModel>[5],
  SortedFilter,
);

test("the index of a sort ends with what settles its ties", () => {
  const fields = modelSchemaOf(sortedConstant, sortedDatabase).indexes.map((index) => Object.entries(index.fields));
  expect(fields).toContainEqual([
    ["removedAt", 1],
    ["rank", 1],
    ["id", 1],
  ]);
  expect(fields).toContainEqual([
    ["removedAt", 1],
    ["rank", -1],
    ["createdAt", -1],
  ]);
  expect(fields).toContainEqual([
    ["removedAt", 1],
    ["code", 1],
    ["id", -1],
  ]);
});

test("an index declared for one of the sorts ends with the id as well, and any other stays as it was written", () => {
  const { indexes } = modelSchemaOf(sortedConstant, sortedDatabase);
  expect(indexes.slice(0, 6).map(({ fields }) => Object.entries(fields).flat().join(" "))).toEqual([
    "removedAt 1 title 1 rank 1 id 1",
    "title 1 rank -1 id 1",
    "removedAt 1 title 1 rank -1 createdAt -1",
    "title 1 rank 1 code 1",
    "code 1 rank 1",
    "rank 1",
  ]);
});

class ParentInput extends via((f) => ({ name: f(String) })) {}
class ParentObject extends via(ParentInput, () => ({})) {}
class LightParent extends via(ParentObject, ["name"] as const, () => ({})) {}

const childSchemaOf = (
  declare: (schema: DocumentSchema) => void,
  sort: Record<string, Record<string, 1 | -1>> = {},
) => {
  class ChildInput extends via((f) => ({
    title: f(String),
    team: f(LightParent, { cascade: "removeWith" }),
  })) {}
  class ChildObject extends via(ChildInput, () => ({})) {}
  class ChildLight extends via(ChildObject, ["title"] as const, () => ({})) {}
  class ChildFull extends via(ChildObject, ChildLight, () => ({})) {}
  class ChildInsight extends via(ChildFull, () => ({})) {}
  class ChildFilter extends from(ChildFull, () => ({ query: {}, sort })) {}
  const model = { _onSchema: declare, _libsOnSchema: () => undefined };
  const constant = { full: ChildFull } as unknown as Parameters<typeof modelSchemaOf>[0];
  return modelSchemaOf(constant, { model, filter: ChildFilter } as unknown as Parameters<typeof modelSchemaOf>[1]);
};

test("the index that finds a removed parent's rows is made only where none begins with it", () => {
  const isMade = (declare: (schema: DocumentSchema) => void, sort?: Record<string, Record<string, 1 | -1>>) =>
    childSchemaOf(declare, sort).indexes.some(({ fields }) => Object.keys(fields).join(" ") === "removedAt team");

  expect(isMade(() => undefined)).toBe(true);
  expect(isMade((schema) => schema.index({ removedAt: 1, team: 1, createdAt: -1 }))).toBe(false);
  expect(isMade((schema) => schema.index({ removedAt: 1, team: 1, title: 1 }, { unique: true }))).toBe(false);
  expect(isMade(() => undefined, { byTeam: { team: 1 } })).toBe(false);

  expect(isMade((schema) => schema.index({ team: 1, createdAt: -1 }))).toBe(true);
  expect(isMade((schema) => schema.index({ removedAt: 1, title: 1, team: 1 }))).toBe(true);
  expect(isMade((schema) => schema.index({ removedAt: 1, team: 1, title: 1 }, { where: { title: "a" } }))).toBe(true);
});

const describeDriver = (kind: SqlDriverKind) => {
  describe(`the index of a sort (${kind})`, () => {
    let driver: SqlDriver;
    afterEach(async () => {
      await driver?.close();
    });

    test("a page sorted by a field most rows leave empty comes off the index, in the order of the sort", async () => {
      driver = await ConformanceEnv.openSqlDriver(kind);
      const schema = modelSchemaOf(sortedConstant, sortedDatabase);
      const store = new SqlDocumentStore(driver.database, sortedConstant, sortedDatabase, schema, driver.dialect);
      await store.ensure();
      const rows = Array.from({ length: 3000 }, (_, idx) => ({
        title: `t${idx}`,
        code: `c${idx}`,
        ...(idx % 10 ? {} : { rank: idx }),
      }));
      const ids = (await store.createMany(rows)).map(({ id }) => String(id));
      const unranked = ids.filter((_, idx) => idx % 10);
      await driver.database.getConnection().execute(kind === "postgres" ? `ANALYZE "sortedConf"` : "ANALYZE");
      for (const { sort, expected } of [
        { sort: { rank: 1 } as const, expected: [...unranked].sort().slice(0, 20) },
        {
          sort: { rank: -1 } as const,
          expected: ids
            .filter((_, idx) => idx % 10 === 0)
            .reverse()
            .slice(0, 20),
        },
      ]) {
        expect(await store.findIds({}, { sort, limit: 20 })).toEqual(expected);
        const [sent] = await sentQueries(driver, () => store.find({}, { sort, limit: 20 }));
        const plan = await queryPlanOf(driver, sent);
        expect(plan).toContain("sortedConf_removedAt_rank_id");
        expect(plan).not.toMatch(/Sort Key|TEMP B-TREE/);
      }
    });

    test("a list of a rare value reads the index declared for it, also where an earlier release built it", async () => {
      driver = await ConformanceEnv.openSqlDriver(kind);
      const storeOf = (schema: DocumentSchema) =>
        new SqlDocumentStore(driver.database, sortedConstant, sortedDatabase, schema, driver.dialect);
      const declared = { removedAt: 1, title: 1, rank: 1 } as const;
      const earlier = storeOf(new DocumentSchema().index(declared, { name: "sortedConf_titleRank" }));
      await earlier.ensure();
      const rows = Array.from({ length: 3000 }, (_, idx) => ({
        title: idx % 1000 === 7 ? "rare" : `common${idx % 2}`,
        code: `c${idx}`,
        rank: idx,
      }));
      const ids = (await earlier.createMany(rows)).map(({ id }) => String(id));
      driver = await driver.restart();
      const store = storeOf(modelSchemaOf(sortedConstant, sortedDatabase));
      await store.ensure();
      if ("analyze" in driver.database) await driver.database.analyze();
      else await driver.database.getConnection().execute(`ANALYZE "sortedConf"`);
      for (const [query, expected] of [
        [{ title: "rare", rank: { lt: 2500 } }, [ids[7], ids[1007], ids[2007]]],
        [{ title: "lost", rank: { lt: 2500 } }, []],
        [{ title: "rare" }, [ids[7], ids[1007], ids[2007]]],
      ] as const) {
        const page = { sort: { rank: 1 }, limit: 20 } as const;
        expect(await store.findIds(query, page)).toEqual([...expected]);
        //? Postgres knows how rare the value is and may as well sort the three rows another index finds.
        if (kind === "postgres") continue;
        const [sent] = await sentQueries(driver, () => store.find(query, page));
        const plan = await queryPlanOf(driver, sent);
        expect(plan).toContain("sortedConf_titleRank");
        expect(plan).not.toMatch(/Sort Key|TEMP B-TREE/);
      }
    });
  });
};

for (const kind of ConformanceEnv.sqlDrivers("sort indexes")) describeDriver(kind);
