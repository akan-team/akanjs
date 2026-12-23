import { Database } from "bun:sqlite";
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { ID, Int } from "akanjs/base";
import { ConstantRegistry, via } from "akanjs/constant";
import {
  by,
  type DatabaseCls,
  DatabaseRegistry,
  type DocumentQuery,
  DocumentSchema,
  from,
  into,
} from "akanjs/document";
import { ConformanceEnv, type SqlDriver, type SqlDriverKind, type SqlDriverOptions } from "../../../test/conformance";
import { queryPlanOf, sentQueries, sentStatements } from "./sentStatements.fixture";
import { SqlDocumentStore } from "./SqlDocumentStore";
import type { FindManyOptions } from "./types";

class PageInput extends via((f) => ({ label: f(String), ownerId: f(ID), score: f(Int, { default: 0 }) })) {}
class PageObject extends via(PageInput, () => ({})) {}
class PageLight extends via(PageObject, ["label"] as const, () => ({})) {}
class PageFull extends via(PageObject, PageLight, () => ({})) {}
class PageInsight extends via(PageFull, (f) => ({ count: f(Int, { default: 0, accumulate: {} }) })) {}
const pageConstant = ConstantRegistry.buildModel("pageConf", PageInput, PageObject, PageFull, PageLight, PageInsight, {
  PageInput,
  PageObject,
  PageFull,
  PageLight,
  PageInsight,
});
class PageFilter extends from(PageFull, () => ({ query: {}, sort: {} })) {}
class PageDoc extends by(PageFull) {}
class PageModel extends into(PageDoc, PageFilter, pageConstant, () => ({})) {}
const pageDatabase = DatabaseRegistry.buildModel(
  "pageConf",
  PageInput as unknown as DatabaseCls<InstanceType<typeof PageInput>>,
  PageDoc,
  PageModel,
  PageObject,
  PageInsight as unknown as Parameters<typeof DatabaseRegistry.buildModel>[5],
  PageFilter,
);

const idsIn = (answer: string | null | undefined) =>
  (JSON.parse(answer ?? "null") as { id: string }[] | null)?.map(({ id }) => id);

const describeDriver = (kind: SqlDriverKind, storage: string, options: SqlDriverOptions = {}) => {
  describe(`sql deep pages (${kind}, ${storage})`, () => {
    let driver: SqlDriver;
    let store: SqlDocumentStore;
    const walksIndex = kind === "sqlite";

    beforeAll(async () => {
      driver = await ConformanceEnv.openSqlDriver(kind, options);
      const schema = new DocumentSchema()
        .index({ removedAt: 1, createdAt: -1 })
        .index({ removedAt: 1, ownerId: 1, createdAt: -1 });
      store = new SqlDocumentStore(driver.database, pageConstant, pageDatabase, schema, driver.dialect);
      await store.ensure();
      const row = `INSERT INTO "pageConf" ("id", "createdAt", "updatedAt", "removedAt", "_doc") VALUES (?, ?, ?, ?, ?)`;
      await driver.database.transaction(async () => {
        for (let idx = 0; idx < 700; idx++) {
          const id = ((idx * 7919) % 700).toString(16).padStart(24, "0");
          const doc = JSON.stringify({ label: `row ${idx}`, ownerId: `u${idx % 2}`, score: idx % 5 });
          const createdAt = 1_000 * Math.floor(idx / 7);
          await driver.database
            .getConnection()
            .prepare(row)
            .run(id, createdAt, 5_000, idx % 50 ? null : 9_000, doc);
        }
      });
    });
    afterAll(async () => {
      await driver?.close();
    });

    //? macOS 15's own SQLite (3.43) does not read a page through an index on a document's field alone, so it is not walked.
    const { version } = new Database(":memory:").query("SELECT sqlite_version() AS version").get() as {
      version: string;
    };
    const coversFields = Bun.semver.order(version, "3.46.0") >= 0;
    const shapes: [name: string, query: DocumentQuery, options: FindManyOptions, walks: boolean][] = [
      ["latest first", {}, {}, true],
      ["oldest first", {}, { sort: { createdAt: 1 } }, true],
      ["an indexed owner's, latest first", { ownerId: "u1" }, { sort: { createdAt: -1 } }, coversFields],
      ["selected fields", {}, { select: { label: true } }, true],
      ["one time on every row", {}, { sort: { updatedAt: -1 } }, false],
      ["a condition no index holds", { score: 3 }, {}, false],
      ["two sort fields", {}, { sort: { createdAt: -1, score: 1 } }, false],
      ["removed rows too", {}, { withRemoved: true }, false],
    ];
    for (const [name, query, options, walks] of shapes)
      test(`${name}: a page far down holds the rows the whole list has there`, async () => {
        const all = await store.findIds(query, { ...options, limit: null });
        for (const skip of [99, 100, 101, 106, 107, 113, 137, 250, 342, 343, 680, 686, 700, 5_000])
          for (const limit of [1, 20]) {
            const page = { ...options, skip, limit };
            const expected = all.slice(skip, skip + limit);
            expect([skip, limit, await store.findIds(query, page)]).toEqual([skip, limit, expected]);
            const rows = (await store.find(query, page)) as { id: string }[];
            expect([skip, limit, rows.map(({ id }) => String(id))]).toEqual([skip, limit, expected]);
            const answer = await store.textReader(PageLight)?.(query, page);
            if (kind === "sqlite") expect([skip, limit, idsIn(answer)]).toEqual([skip, limit, expected]);
          }
        const [near, far, answered] = await sentStatements(driver, async () => {
          await store.find(query, { ...options, skip: 99, limit: 20 });
          await store.find(query, { ...options, skip: 100, limit: 20 });
          await store.textReader(PageLight)?.(query, { ...options, skip: 100, limit: 20 });
        });
        const isDeep = walks && walksIndex;
        expect([near.startsWith("WITH"), far.startsWith("WITH")]).toEqual([false, isDeep]);
        if (kind === "sqlite") expect(answered.startsWith("WITH")).toBe(isDeep);
      });

    if (kind === "postgres")
      for (const [name, query, options] of [shapes[0], shapes[1], shapes[2], shapes[3]])
        test(`${name}: every page is read through the index in its order, and nothing else is sorted`, async () => {
          for (const skip of [0, 300]) {
            const [sent] = await sentQueries(driver, async () => {
              await store.find(query, { ...options, skip, limit: 20 });
            });
            const plan = await queryPlanOf(driver, sent, ["bitmapscan", "sort"]);
            expect(plan).toMatch(/Index Scan (?:Backward )?using/);
            expect(plan).not.toMatch(/(?<!Incremental )Sort {2}\(/);
            expect(plan).not.toContain("Filter:");
          }
        });

    test("a page far down, read in a transaction, holds the rows the transaction wrote", async () => {
      const before = await store.findIds({}, { skip: 120, limit: 3 });
      const failed = driver.database.transaction(async () => {
        await store.create({ label: "newest", ownerId: "u1" });
        expect(await store.findIds({}, { skip: 121, limit: 3 })).toEqual(before);
        throw new Error("rollback-probe");
      });
      await expect(failed).rejects.toThrow("rollback-probe");
      expect(await store.findIds({}, { skip: 120, limit: 3 })).toEqual(before);
    });
  });
};

for (const kind of ConformanceEnv.sqlDrivers("sql deep pages")) describeDriver(kind, "stored");
describeDriver("sqlite", "in memory", { memory: true });
