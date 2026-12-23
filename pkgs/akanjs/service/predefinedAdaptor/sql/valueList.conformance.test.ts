import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { Int } from "akanjs/base";
import { ConstantRegistry, via } from "akanjs/constant";
import {
  by,
  type DatabaseCls,
  DatabaseRegistry,
  type DocumentQuery,
  documentQueryHelper as q,
  DocumentSchema,
  from,
  into,
} from "akanjs/document";
import { ConformanceEnv, type SqlDriver, type SqlDriverKind } from "../../../test/conformance";
import { queryPlanOf, sentQueries } from "./sentStatements.fixture";
import { SqlDocumentStore } from "./SqlDocumentStore";

class ListedInput extends via((f) => ({ status: f(String), team: f(String), rank: f(Int), score: f(Int) })) {}
class ListedObject extends via(ListedInput, () => ({})) {}
class ListedLight extends via(ListedObject, ["status"] as const, () => ({})) {}
class ListedFull extends via(ListedObject, ListedLight, () => ({})) {}
class ListedInsight extends via(ListedFull, (f) => ({ count: f(Int, { default: 0, accumulate: {} }) })) {}
const listedConstant = ConstantRegistry.buildModel(
  "listedConf",
  ListedInput,
  ListedObject,
  ListedFull,
  ListedLight,
  ListedInsight,
  { ListedInput, ListedObject, ListedFull, ListedLight, ListedInsight },
);
class ListedFilter extends from(ListedFull, () => ({ query: {}, sort: {} })) {}
class ListedDoc extends by(ListedFull) {}
class ListedModel extends into(ListedDoc, ListedFilter, listedConstant, () => ({})) {}
const listedDatabase = DatabaseRegistry.buildModel(
  "listedConf",
  ListedInput as unknown as DatabaseCls<InstanceType<typeof ListedInput>>,
  ListedDoc,
  ListedModel,
  ListedObject,
  ListedInsight as unknown as Parameters<typeof DatabaseRegistry.buildModel>[5],
  ListedFilter,
);

const statuses = ["open", "doing", "blocked", "done", "it's", "보류"];
const rowNum = 6000;
const rowOf = (idx: number) => ({
  status: statuses[(idx * 7) % statuses.length] as string,
  team: `t${idx % 3}`,
  rank: idx % 11,
  score: (idx * 31) % 50,
});

const describeDriver = (kind: SqlDriverKind) => {
  describe(`a page of a list of values (${kind})`, () => {
    let driver: SqlDriver;
    let store: SqlDocumentStore;
    let rows: (ReturnType<typeof rowOf> & { id: string; createdAt: number })[];

    beforeAll(async () => {
      driver = await ConformanceEnv.openSqlDriver(kind);
      const schema = new DocumentSchema()
        .index({ removedAt: 1, createdAt: -1 })
        .index({ removedAt: 1, status: 1, createdAt: -1 })
        .index({ removedAt: 1, team: 1, rank: 1, score: -1 });
      store = new SqlDocumentStore(driver.database, listedConstant, listedDatabase, schema, driver.dialect);
      await store.ensure();
      const stored = Array.from({ length: rowNum }, (_, idx) => ({
        id: ((idx * 2_654_435_761) % 4_294_967_296).toString(16).padStart(24, "0"),
        // Four rows share a time, so the id has to settle their order across the values.
        createdAt: 1_700_000_000_000 + Math.floor(idx / 4),
        updatedAt: 1_700_000_000_000,
        removedAt: idx % 5 === 4 ? 1_700_000_000_000 : null,
        _doc: rowOf(idx),
      }));
      await store.importRows(stored);
      await driver.database.getConnection().execute(kind === "postgres" ? `ANALYZE "listedConf"` : "ANALYZE");
      rows = stored
        .filter((row) => row.removedAt === null)
        .map(({ id, createdAt, _doc }) => ({ id, createdAt, ..._doc }));
    }, 60_000);
    afterAll(async () => {
      await driver?.close();
    });

    const order =
      (keys: ("createdAt" | "score" | "id")[], direction: 1 | -1) => (a: (typeof rows)[number], b: typeof a) => {
        for (const key of keys) if (a[key] !== b[key]) return a[key] < b[key] ? -direction : direction;
        return 0;
      };
    const latest = order(["createdAt", "id"], -1);
    const pages: {
      name: string;
      query: DocumentQuery;
      isMatch: (row: (typeof rows)[number]) => boolean;
      sort?: Record<string, 1 | -1>;
      compare?: typeof latest;
    }[] = [
      {
        name: "several values, latest first",
        query: { status: q.oneOf(["open", "doing", "it's", "보류", "open"]) },
        isMatch: ({ status }) => ["open", "doing", "it's", "보류"].includes(status),
      },
      {
        name: "values some of which no row has, oldest first",
        query: { status: q.oneOf(["done", "gone"]) },
        isMatch: ({ status }) => status === "done",
        sort: { createdAt: 1 },
        compare: order(["createdAt", "id"], 1),
      },
      {
        name: "numbers beside another condition, by score",
        query: q.all({ team: "t1" }, { rank: q.oneOf([2, 3, 5]) }),
        isMatch: ({ team, rank }) => team === "t1" && [2, 3, 5].includes(rank),
        sort: { score: -1 },
        compare: order(["score", "id"], -1),
      },
    ];
    for (const { name, query, isMatch, sort, compare = latest } of pages)
      test(`lists ${name}`, async () => {
        const expected = rows.filter(isMatch).sort(compare);
        for (const [skip, limit] of [
          [0, 20],
          [20, 20],
          [90, 30],
          [expected.length - 5, 20],
          [expected.length + 5, 20],
        ] as const)
          expect(await store.findIds(query, { sort, skip, limit })).toEqual(
            expected.slice(skip, skip + limit).map(({ id }) => id),
          );
        const [doc] = await store.find(query, { sort, limit: 1, select: { status: true, score: true } });
        expect(doc).toMatchObject({ id: expected[0]?.id, status: expected[0]?.status, score: expected[0]?.score });
        expect(await store.findIds(query, { sort })).toEqual(expected.map(({ id }) => id));
      });

    test.skipIf(kind === "sqlite")("reads each value's rows to the end of the page, not every row", async () => {
      const [sent] = await sentQueries(driver, () =>
        store.find({ status: q.oneOf(["open", "doing", "done"]) }, { limit: 20 }),
      );
      const plan = await queryPlanOf(driver, sent as NonNullable<typeof sent>);
      expect(plan.match(/listedConf_removedAt_status_createdAt/g)).toHaveLength(3);
      expect(plan).not.toMatch(/Seq Scan|Bitmap/);
    });

    test("reads a page far down, or a long list, in one read as before", async () => {
      const long = Array.from({ length: 21 }, (_, idx) => `s${idx}`);
      for (const [query, options] of [
        [{ status: q.oneOf(["open", "doing"]) }, { limit: 20, skip: 1000 }],
        [{ status: q.oneOf(long) }, { limit: 20 }],
        [{ status: q.oneOf(["open", "doing"]) }, { limit: 20, withRemoved: true }],
      ] as const) {
        const [sent] = await sentQueries(driver, () => store.find(query, options));
        expect(sent?.sql).not.toContain("UNION ALL");
      }
    });
  });
};

for (const kind of ConformanceEnv.sqlDrivers("value lists")) describeDriver(kind);
