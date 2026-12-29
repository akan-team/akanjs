import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from "bun:test";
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
import { ConformanceEnv, type SqlDriver, type SqlDriverKind } from "../../../../test/conformance";
import { sentStatements } from "../sentStatements.fixture";
import { SqlDocumentStore } from "../SqlDocumentStore";

setDefaultTimeout(60_000);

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
        //? `CROSS`: SQLite 3.43 would ask the index once for each row, and it weighs every match again each time.
        `SELECT d."refId" AS "id", bm25(search_fts, 10, 1, 3, 0, 0) AS "score" FROM search_fts
         CROSS JOIN search_doc d ON d."fid" = search_fts."rowid" WHERE search_fts MATCH ? AND d."ref" = ?`,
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
  ] as const)("ranks the newest where %s, and the older rows come after them", async (_, model, storeOf, query) => {
    const store = storeOf();
    const scores = await scoresOf(model);
    expect(scores).toHaveLength(matches);
    expect(ranked(scores)[0]).toBe(oldest);
    const expected = [...ranked(scores.filter(({ id }) => id !== oldest)), oldest];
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

class NearInput extends via((f) => ({
  headline: f(String, { text: "title" }),
  dept: f(String),
  buyer: f(ID),
  seller: f(ID),
})) {}
class NearObject extends via(NearInput, () => ({})) {}
class NearLight extends via(NearObject, ["headline"] as const, () => ({})) {}
class NearFull extends via(NearObject, NearLight, () => ({})) {}
class NearInsight extends via(NearFull, (f) => ({ count: f(Int, { default: 0, accumulate: {} }) })) {}
const nearConstant = ConstantRegistry.buildModel("nearConf", NearInput, NearObject, NearFull, NearLight, NearInsight, {
  NearInput,
  NearObject,
  NearFull,
  NearLight,
  NearInsight,
});
class NearFilter extends from(NearFull, () => ({ query: {}, sort: {} })) {}
class NearDoc extends by(NearFull) {}
class NearModel extends into(NearDoc, NearFilter, nearConstant, () => ({})) {}
const nearDatabase = DatabaseRegistry.buildModel(
  "nearConf",
  NearInput as unknown as DatabaseCls<InstanceType<typeof NearInput>>,
  NearDoc,
  NearModel,
  NearObject,
  NearInsight as unknown as Parameters<typeof DatabaseRegistry.buildModel>[5],
  NearFilter,
);

const describeNear = (kind: SqlDriverKind, tokenizer?: string) => {
  describe(`a search by relevance among many rows that look alike to the index (${kind}${tokenizer ? `, ${tokenizer}` : ""})`, () => {
    const few = 30;
    const many = limit + 50;
    const [x, y] = ["a".repeat(24), "b".repeat(24)];
    let driver: SqlDriver;
    let store: SqlDocumentStore;

    beforeAll(async () => {
      driver = await ConformanceEnv.openSqlDriver(kind, tokenizer ? { search: { tokenizer } } : {});
      const schema = new DocumentSchema()
        .index({ dept: 1, createdAt: -1 })
        .index({ buyer: 1, createdAt: -1 })
        .index({ seller: 1, createdAt: -1 });
      store = new SqlDocumentStore(driver.database, nearConstant, nearDatabase, schema, driver.dialect);
      await store.ensure();
      const ofRow = (own: string, other: string) => `CASE WHEN "i" < ${few} THEN '${own}' ELSE '${other}' END`;
      const [idOf, objectOf, rows] =
        kind === "sqlite"
          ? [
              `printf('%024x', "i")`,
              "json_object",
              `WITH RECURSIVE "n"("i") AS (SELECT 0 UNION ALL SELECT "i" + 1 FROM "n" WHERE "i" < ${few + many - 1})`,
            ]
          : [
              `lpad(to_hex("i"), 24, '0')`,
              "jsonb_build_object",
              `WITH "n"("i") AS (SELECT * FROM generate_series(0, ${few + many - 1}))`,
            ];
      await driver.database.getConnection().execute(
        `INSERT INTO "nearConf" ("id", "createdAt", "updatedAt", "_doc") ${rows}
         SELECT ${idOf}, "i", "i", ${objectOf}('headline', 'common row', 'dept', ${ofRow("영업", "영업 1팀")},
           'buyer', ${ofRow(y, x)}, 'seller', ${ofRow(x, y)}) FROM "n"`,
      );
    });
    afterAll(async () => {
      await driver?.close();
    });

    const idsOf = (from: number, count: number) =>
      Array.from({ length: count }, (_, idx) => (from + count - 1 - idx).toString(16).padStart(24, "0"));

    test.each([
      ["a value that is part of another one", { dept: "영업" }],
      ["a value that another field holds more often", { seller: x }],
      ["one of two values", { dept: q.oneOf(["영업", "none"]) }],
    ])("finds the few rows with %s", async (_, scope) => {
      const query = q.all(scope, q.search("common"));
      expect(await store.count(query)).toBe(few);
      const page = async (skip: number, size: number) => await store.findIds(query, { sort: {}, skip, limit: size });
      expect(await page(0, 20)).toEqual(idsOf(0, few).slice(0, 20));
      expect(await page(20, 20)).toEqual(idsOf(0, few).slice(20));
      expect(await page(limit, 20)).toEqual([]);
    });

    test("gives each of the many rows once, on pages of any size", async () => {
      const query = q.all({ seller: y }, q.search("common"));
      expect(await store.count(query)).toBe(many);
      for (const size of [4_999, limit, limit + 10]) {
        const found: string[] = [];
        for (let skip = 0; skip < many; skip += size)
          found.push(...((await store.findIds(query, { sort: {}, skip, limit: size })) as string[]));
        expect([found.length, new Set(found).size]).toEqual([many, many]);
        expect(found).toEqual(idsOf(few, many));
      }
    });

    test("leaves no row out that was changed, removed or brought back", async () => {
      const query = q.all({ seller: y }, q.search("common"));
      const [first, second] = idsOf(few, many).slice(-2);
      await store.removeOneByQuery({ id: first });
      await store.updateOneByQuery({ id: second }, { seller: x });
      const last = async () => await store.findIds(query, { sort: {}, skip: limit, limit: 100 });
      expect(await last()).toEqual(idsOf(few, many).slice(limit, -2));
      await store.updateOneByQuery({ id: second }, { seller: y });
      expect(await last()).toEqual(idsOf(few, many).slice(limit, -2).concat(second));
    });
  });
};

describeNear("sqlite");
describeNear("sqlite", "trigram");
for (const kind of ConformanceEnv.sqlDrivers("newest matches")) if (kind !== "sqlite") describeNear(kind);
