import { afterEach, describe, expect, test } from "bun:test";
import { Int } from "akanjs/base";
import { ConstantRegistry, via } from "akanjs/constant";
import { by, type DatabaseCls, DatabaseRegistry, from, into } from "akanjs/document";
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
class SortedModel extends into(SortedDoc, SortedFilter, sortedConstant, () => ({})) {}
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
  });
};

for (const kind of ConformanceEnv.sqlDrivers("sort indexes")) describeDriver(kind);
