import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { ID, Int } from "akanjs/base";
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
import { ConformanceEnv, type SqlDriver } from "../../../../test/conformance";
import { sentStatements } from "../sentStatements.fixture";
import { SqlDocumentStore } from "../SqlDocumentStore";

class RankedInput extends via((f) => ({
  headline: f(String, { text: "title" }),
  org: f(ID),
  phase: f(String),
})) {}
class RankedObject extends via(RankedInput, () => ({})) {}
class RankedLight extends via(RankedObject, ["headline"] as const, () => ({})) {}
class RankedFull extends via(RankedObject, RankedLight, () => ({})) {}
class RankedInsight extends via(RankedFull, (f) => ({ count: f(Int, { default: 0, accumulate: {} }) })) {}

const modelOf = (refName: string) => {
  const constant = ConstantRegistry.buildModel(
    refName,
    RankedInput,
    RankedObject,
    RankedFull,
    RankedLight,
    RankedInsight,
    { RankedInput, RankedObject, RankedFull, RankedLight, RankedInsight },
  );
  class RankedFilter extends from(RankedFull, () => ({ query: {}, sort: {} })) {}
  class RankedDoc extends by(RankedFull) {}
  class RankedModel extends into(RankedDoc, RankedFilter, constant, () => ({})) {}
  const database = DatabaseRegistry.buildModel(
    refName,
    RankedInput as unknown as DatabaseCls<InstanceType<typeof RankedInput>>,
    RankedDoc,
    RankedModel,
    RankedObject,
    RankedInsight as unknown as Parameters<typeof DatabaseRegistry.buildModel>[5],
    RankedFilter,
  );
  return { refName, constant, database };
};
const plain = modelOf("rankedConf");
const scoped = modelOf("rankedScopeConf");

const limit = 20_000;
const matches = limit + 1;
const others = 50;
const oldest = "0".repeat(24);

describe("a search by relevance with more matches than it scores (sqlite)", () => {
  let driver: SqlDriver;
  let wide: SqlDocumentStore;
  let within: SqlDocumentStore;

  const open = async ({ refName, constant, database }: typeof plain, schema: DocumentSchema) => {
    const store = new SqlDocumentStore(driver.database, constant, database, schema, driver.dialect);
    await store.ensure();
    //* The oldest row is the shortest one with the word, so it has the best score of all. The last rows lack the word.
    await driver.database.getConnection().execute(
      `INSERT INTO "${refName}" ("id", "createdAt", "updatedAt", "_doc")
       WITH RECURSIVE "n"("i") AS (SELECT 0 UNION ALL SELECT "i" + 1 FROM "n" WHERE "i" < ${matches + others - 1})
       SELECT printf('%024x', "i"), "i", "i", json_object(
         'headline', CASE WHEN "i" = 0 THEN 'common' WHEN "i" < ${matches}
           THEN 'common' || substr(' one two three four five', 1, 4 + "i" % 20) || ' row' || "i" ELSE 'rare' END,
         'org', CASE WHEN "i" < ${matches} THEN 'big' ELSE 'small' END, 'phase', 'p' || "i" % 3) FROM "n"`,
    );
    return store;
  };
  beforeAll(async () => {
    driver = await ConformanceEnv.openSqlDriver("sqlite");
    wide = await open(plain, new DocumentSchema());
    within = await open(scoped, new DocumentSchema().index({ org: 1, createdAt: -1 }));
  });
  afterAll(async () => {
    await driver?.close();
  });

  const scoresOf = async ({ refName }: typeof plain) =>
    await driver.database
      .getConnection()
      .prepare(
        `SELECT d."refId" AS "id", bm25(search_fts, 10, 1, 3, 0, 0) AS "score" FROM search_fts
         JOIN search_doc d ON d."fid" = search_fts."rowid" WHERE search_fts MATCH ? AND d."ref" = ?`,
      )
      .all<{ id: string; score: number }>(
        refName === scoped.refName ? `scope : "${refName}xbig" AND common` : `scope : "${refName}x" AND common`,
        refName,
      );
  const ranked = (found: { id: string; score: number }[]) =>
    found.toSorted((a, b) => a.score - b.score || (a.id < b.id ? 1 : -1)).map(({ id }) => id);
  const isCut = async (store: SqlDocumentStore, query: DocumentQuery) =>
    (await sentStatements(driver, async () => await store.findIds(query, { sort: {}, limit: 20 })))
      .at(-1)
      ?.includes(`LIMIT ${limit}`);

  test.each([
    ["the search is the whole filter", plain, () => wide, q.search("common")],
    ["the rest of the filter is in the index", scoped, () => within, q.all({ org: "big" }, q.search("common"))],
  ] as const)("ranks the newest where %s, and its pages end with them", async (_, model, storeOf, query) => {
    const store = storeOf();
    const scores = await scoresOf(model);
    expect(scores).toHaveLength(matches);
    expect(ranked(scores)[0]).toBe(oldest);
    const expected = ranked(scores.filter(({ id }) => id !== oldest));
    for (const [skip, size] of [
      [0, 20],
      [20, 20],
      [limit - 5, 20],
      [limit, 20],
    ] as const)
      expect(await store.findIds(query, { sort: {}, skip, limit: size })).toEqual(expected.slice(skip, skip + size));
    expect(await store.count(query)).toBe(matches);
    expect(await store.findIds(query, { sort: {} })).toEqual(ranked(scores));
  });

  test("scores every match where the rest of the filter is tested on the rows", async () => {
    expect(await isCut(wide, q.search("common"))).toBe(true);
    expect(await isCut(within, q.all({ org: "big" }, q.search("common")))).toBe(true);
    expect(await isCut(within, q.search("common"))).toBe(true);

    expect(await isCut(wide, q.all({ phase: "p0" }, q.search("common")))).toBe(false);
    expect(await isCut(wide, q.all(q.search("common"), q.search("row7")))).toBe(false);
    expect(await isCut(within, q.all({ org: "big", phase: "p0" }, q.search("common")))).toBe(false);
    expect(await isCut(within, q.all({ org: q.ne("small") }, q.search("common")))).toBe(false);
    expect(await isCut(wide, q.search("rare"))).toBe(false);
  });

  test("scores every match with one match fewer, and in a scope while the index is paused", async () => {
    const inBig = q.all({ org: "big" }, q.search("common"));
    const index = driver.database.getSearchIndex();
    await index?.suspend(scoped.database);
    expect(await isCut(within, inBig)).toBe(false);
    await index?.resume(scoped.constant, scoped.database);
    expect(await isCut(within, inBig)).toBe(true);

    await wide.removeOneByQuery({ id: (limit - 1).toString(16).padStart(24, "0") });
    expect(await isCut(wide, q.search("common"))).toBe(false);
    expect((await wide.findIds(q.search("common"), { sort: {}, limit: 1 }))[0]).toBe(oldest);
  });
});
