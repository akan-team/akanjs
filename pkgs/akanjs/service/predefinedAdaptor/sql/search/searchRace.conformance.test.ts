import { afterAll, beforeAll, describe, expect, spyOn, test } from "bun:test";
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
import { queryPlanOf, sentQueries } from "../sentStatements.fixture";
import { SqlDocumentStore } from "../SqlDocumentStore";
import type { FindManyOptions } from "../types";

const modelOf = (refName: string) => {
  class FoundInput extends via((f) => ({
    headline: f(String, { text: "title" }),
    org: f(ID),
    phase: f(String),
    place: f(Int),
  })) {}
  class FoundObject extends via(FoundInput, () => ({})) {}
  class FoundLight extends via(FoundObject, ["headline"] as const, () => ({})) {}
  class FoundFull extends via(FoundObject, FoundLight, () => ({})) {}
  class FoundInsight extends via(FoundFull, (f) => ({ count: f(Int, { default: 0, accumulate: {} }) })) {}
  const constant = ConstantRegistry.buildModel(refName, FoundInput, FoundObject, FoundFull, FoundLight, FoundInsight, {
    FoundInput,
    FoundObject,
    FoundFull,
    FoundLight,
    FoundInsight,
  });
  class FoundFilter extends from(FoundFull, () => ({ query: {}, sort: {} })) {}
  class FoundDoc extends by(FoundFull) {}
  class FoundModel extends into(FoundDoc, FoundFilter, constant, () => ({})) {}
  const database = DatabaseRegistry.buildModel(
    refName,
    FoundInput as unknown as DatabaseCls<InstanceType<typeof FoundInput>>,
    FoundDoc,
    FoundModel,
    FoundObject,
    FoundInsight as unknown as Parameters<typeof DatabaseRegistry.buildModel>[5],
    FoundFilter,
  );
  return { constant, database };
};
const { constant, database } = modelOf("foundConf");
//* Its rows are told apart by the token "box", a word that another model may hold in a field it is searched by.
const short = modelOf("bo");
const schema = new DocumentSchema()
  .index({ removedAt: 1, createdAt: -1 })
  .index({ removedAt: 1, org: 1, createdAt: -1 })
  .index({ removedAt: 1, phase: 1, createdAt: -1 })
  .index({ removedAt: 1, place: 1, id: 1 })
  .index({ removedAt: 1, place: 1, createdAt: -1 });

const rowCount = 6000;
const idOf = (idx: number) => ((idx * 7919) % rowCount).toString(16).padStart(24, "0");
const rows = Array.from({ length: rowCount }, (_, idx) => ({
  id: idOf(idx),
  createdAt: 1_700_000_000_000 + Math.floor(idx / 4) * 1000,
  isRemoved: idx % 9 === 0,
  //* "common" is in half of the rows, "early" in the oldest seventh alone, "scarce" in ten.
  headline: `row ${idx % 2 ? "common" : "other"}${idx < 900 ? " early" : ""}${idx % 600 === 5 ? " scarce" : ""} café${idx % 40}`,
  org: `o${idx % 3}`,
  phase: idx % 500 === 7 ? "stuck" : idx % 2 ? "open" : "done",
  place: (idx * 3571) % 100,
}));
type Row = (typeof rows)[number];

const describeDriver = (kind: SqlDriverKind, tokenizer?: string) => {
  describe(`a text search in the order of a sort (${kind}, ${tokenizer ?? "words"})`, () => {
    let driver: SqlDriver;
    let store: SqlDocumentStore;
    beforeAll(async () => {
      driver = await ConformanceEnv.openSqlDriver(kind, tokenizer ? { search: { tokenizer } } : {});
      store = new SqlDocumentStore(driver.database, constant, database, schema, driver.dialect);
      await store.ensure();
      const batch = 500;
      await driver.database.transaction(async () => {
        const insert = driver.database
          .getConnection()
          .prepare(
            `INSERT INTO "foundConf" ("id", "createdAt", "updatedAt", "removedAt", "_doc") VALUES ${new Array(batch).fill("(?, ?, ?, ?, ?)").join(", ")}`,
          );
        for (let at = 0; at < rowCount; at += batch)
          await insert.run(
            ...rows
              .slice(at, at + batch)
              .flatMap(({ id, createdAt, isRemoved, ...doc }) => [
                id,
                createdAt,
                createdAt,
                isRemoved ? createdAt : null,
                JSON.stringify(doc),
              ]),
          );
      });
      if (kind === "postgres") await driver.database.getConnection().execute(`ANALYZE`);
    });
    afterAll(async () => {
      await driver?.close();
    });

    const sorted = (found: Row[], sort: NonNullable<FindManyOptions["sort"]>) =>
      found
        .toSorted((a, b) => {
          const terms = Object.entries(sort) as [keyof Row, 1 | -1][];
          const [, last] = terms[terms.length - 1] as [keyof Row, 1 | -1];
          for (const [path, way] of [...terms, ["id", last] as const])
            if (a[path] !== b[path]) return a[path] < b[path] ? -way : way;
          return 0;
        })
        .map(({ id }) => id);
    const cases: [name: string, query: DocumentQuery, matches: (row: Row) => boolean][] = [
      ["a common word", q.search("common"), ({ headline }) => headline.includes("common")],
      ["a word of the oldest rows", q.search("early"), ({ headline }) => headline.includes("early")],
      ["a scarce word", q.search("scarce"), ({ headline }) => headline.includes("scarce")],
      ["the start of a word", q.search("comm", { prefix: true }), ({ headline }) => headline.includes("common")],
      ["no word at all", q.search("nowhere"), () => false],
      [
        "a common word in one org",
        q.all({ org: "o1" }, q.search("common")),
        ({ headline, org }) => org === "o1" && headline.includes("common"),
      ],
      [
        "a common word in a phase few rows have",
        q.all({ phase: "stuck" }, q.search("common")),
        ({ headline, phase }) => phase === "stuck" && headline.includes("common"),
      ],
      [
        "a common word in a place few rows have",
        q.all({ place: 3 }, q.search("common")),
        ({ headline, place }) => place === 3 && headline.includes("common"),
      ],
      [
        "a common word in a stretch of places",
        q.all({ place: q.gte(97) }, q.search("common")),
        ({ headline, place }) => place >= 97 && headline.includes("common"),
      ],
      [
        "two searches",
        q.all(q.search("common"), q.search("early")),
        ({ headline }) => headline.includes("common") && headline.includes("early"),
      ],
    ];
    const sorts = [{ createdAt: -1 }, { createdAt: 1 }, { place: 1 }, { headline: 1 }] as const;

    test.each(cases)("%s gives the rows a sort of every match gives, page by page", async (_, query, matches) => {
      for (const sort of sorts) {
        const expected = sorted(
          rows.filter((row) => !row.isRemoved && matches(row)),
          sort,
        );
        for (const [skip, limit] of [
          [0, 20],
          [20, 20],
          [Math.max(0, expected.length - 5), 20],
          [0, 5000],
        ] as const)
          expect(await store.findIds(query, { sort, skip, limit })).toEqual(expected.slice(skip, skip + limit));
        expect(await store.count(query)).toBe(expected.length);
      }
    });

    test.if(kind === "sqlite")("a search that is the whole filter is counted without a row of the model", async () => {
      const readsOf = async (query: DocumentQuery) => {
        //? A count is kept until the next write.
        await driver.database
          .getConnection()
          .execute(`UPDATE "foundConf" SET "updatedAt" = 1 WHERE "id" = '${idOf(1)}'`);
        const [sent] = await sentQueries(driver, async () => await store.count(query));
        return (await queryPlanOf(driver, sent)).includes("foundConf");
      };
      expect(await readsOf(q.search("common"))).toBe(false);
      expect(await readsOf(q.all({}, q.search("common", { prefix: true })))).toBe(false);
      expect(await readsOf(q.all({ org: "o1" }, q.search("common")))).toBe(true);
      expect(await readsOf(q.all(q.search("common"), q.search("early")))).toBe(true);
    });

    test("a count of matches follows a write, a removal, a return and a pause of the index", async () => {
      const [first, second] = await store.findIds(q.search("scarce"), { sort: { createdAt: 1 } });
      const countOf = async () => await store.count(q.search("scarce"));
      const before = await countOf();
      await store.removeOneByQuery({ id: first });
      expect(await countOf()).toBe(before - 1);
      await store.updateOneByQuery({ id: second }, { headline: "plain" });
      expect(await countOf()).toBe(before - 2);
      const index = driver.database.getSearchIndex();
      await index?.suspend(database);
      await store.updateOneByQuery({ id: first }, { removedAt: null }, { withRemoved: true });
      await store.removeOneByQuery({ id: (await store.findIds(q.search("scarce"), { limit: 1 }))[0] });
      expect(await countOf()).toBe(before - 3);
      await index?.resume(constant, database);
      expect(await countOf()).toBe(before - 2);
    });

    test.if(kind === "sqlite")("reads along the sort where the page fills soon, and only there", async () => {
      const planOf = async (query: DocumentQuery, sort: FindManyOptions["sort"], skip = 0) => {
        const sent = await sentQueries(driver, async () => await store.find(query, { sort, limit: 20, skip }));
        const page = sent.at(-1);
        if (!page) throw new Error("nothing was sent");
        return { isScored: page.sql.includes("bm25("), looks: sent.length - 1, plan: await queryPlanOf(driver, page) };
      };
      const latest = { createdAt: -1 } as const;
      const common = await planOf(q.search("common"), latest);
      expect(common).toMatchObject({ isScored: false, looks: 3 });
      expect(common.plan).toContain("foundConf_removedAt_createdAt");
      expect((await planOf(q.all({ org: "o1" }, q.search("common")), latest)).plan).toContain(
        "removedAt_org_createdAt",
      );
      expect(await planOf(q.all({ place: 3 }, q.search("common")), latest)).toMatchObject({
        isScored: false,
        looks: 2,
      });
      expect((await planOf(q.search("common"), { place: 1 })).plan).toContain("removedAt_place_id");

      expect(await planOf(q.search("early"), latest)).toMatchObject({ isScored: true, looks: 3 });
      expect(await planOf(q.search("scarce"), latest)).toMatchObject({ isScored: true, looks: 1 });
      //? By words the index knows of the phase as well, and finds few hits in it.
      expect(await planOf(q.all({ phase: "stuck" }, q.search("common")), latest)).toMatchObject(
        tokenizer ? { isScored: false, looks: 2 } : { isScored: true, looks: 1 },
      );
      //? By relevance it is asked whether there are more matches than are scored.
      expect(await planOf(q.search("common"), {})).toMatchObject({ isScored: true, looks: 1 });
      expect(await planOf(q.search("common"), { headline: 1 })).toMatchObject({ isScored: true, looks: 0 });
    });
  });
};

const describeCounts = (kind: SqlDriverKind) => {
  describe(`a count of matches (${kind})`, () => {
    let driver: SqlDriver;
    let other: SqlDriver;
    beforeAll(async () => {
      driver = await ConformanceEnv.openSqlDriver(kind);
      other = await driver.sibling();
    });
    afterAll(async () => {
      await other?.close();
      await driver?.close();
    });
    const storeOn = async (server: SqlDriver, model = { constant, database }, indexes = schema) => {
      const store = new SqlDocumentStore(server.database, model.constant, model.database, indexes, server.dialect);
      await store.ensure();
      return store;
    };
    const row = { headline: "gold", org: "o1", phase: "open", place: 1 };

    test("holds no row of another model, whatever words that one is searched by", async () => {
      const shorts = await storeOn(driver, short, new DocumentSchema());
      const store = await storeOn(driver);
      await shorts.create(row);
      for (const phase of ["box", "a red box", "Box office"]) await store.create({ ...row, phase });
      expect(await shorts.findIds(q.search("gold"))).toHaveLength(1);
      expect(await shorts.count(q.search("gold"))).toBe(1);
      expect(await shorts.insight(q.search("gold"))).toEqual({ count: 1 });
      expect(await store.count(q.search("gold"))).toBe(3);
    });

    test("holds no removed row on another server while the index is written anew after a pause", async () => {
      const store = await storeOn(driver);
      const elsewhere = await storeOn(other);
      const ids: string[] = [];
      for (let idx = 0; idx < 3; idx++)
        ids.push(((await store.create({ ...row, headline: "silver" })) as { id: string }).id);
      expect(await elsewhere.count(q.search("silver"))).toBe(3);

      const index = driver.database.getSearchIndex();
      if (!index) throw new Error(`${kind} keeps no search index`);
      await index.suspend(database);
      await store.removeOneByQuery({ id: ids[0] });
      const rebuild = spyOn(index, "reconcileRef").mockResolvedValue(false);
      try {
        expect(await index.resume(constant, database)).toBe(false);
      } finally {
        rebuild.mockRestore();
      }
      expect(await elsewhere.findIds(q.search("silver"))).toHaveLength(2);
      expect(await elsewhere.count(q.search("silver"))).toBe(2);

      expect(await index.resume(constant, database)).toBe(true);
      expect(await elsewhere.count(q.search("silver"))).toBe(2);
    });
  });
};

for (const kind of ConformanceEnv.sqlDrivers("sorted searches")) {
  describeDriver(kind);
  describeCounts(kind);
}
describeDriver("sqlite", "trigram");
