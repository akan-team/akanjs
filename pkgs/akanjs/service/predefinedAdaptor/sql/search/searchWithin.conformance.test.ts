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
import { ConformanceEnv, type SqlDriver, type SqlDriverKind } from "../../../../test/conformance";
import { queryPlanOf, sentQueries } from "../sentStatements.fixture";
import { SqlDocumentStore } from "../SqlDocumentStore";

class LineInput extends via((f) => ({
  headline: f(String, { text: "title" }),
  org: f(ID),
  phase: f(String),
})) {}
class LineObject extends via(LineInput, () => ({})) {}
class LineLight extends via(LineObject, ["headline"] as const, () => ({})) {}
class LineFull extends via(LineObject, LineLight, () => ({})) {}
class LineInsight extends via(LineFull, (f) => ({ count: f(Int, { default: 0, accumulate: {} }) })) {}
const constant = ConstantRegistry.buildModel("lineConf", LineInput, LineObject, LineFull, LineLight, LineInsight, {
  LineInput,
  LineObject,
  LineFull,
  LineLight,
  LineInsight,
});
class LineFilter extends from(LineFull, () => ({ query: {}, sort: {} })) {}
class LineDoc extends by(LineFull) {}
class LineModel extends into(LineDoc, LineFilter, constant, () => ({})) {}
const database = DatabaseRegistry.buildModel(
  "lineConf",
  LineInput as unknown as DatabaseCls<InstanceType<typeof LineInput>>,
  LineDoc,
  LineModel,
  LineObject,
  LineInsight as unknown as Parameters<typeof DatabaseRegistry.buildModel>[5],
  LineFilter,
);
const total = 3000;
//* A match is tested against the rows of an index first where those are no more than this.
const few = 1000;
const idOf = (row: number) => row.toString(16).padStart(24, "0");
const since = (row: number) => q.gte(new Date(row));
const listed = Array.from({ length: 300 }, (_, idx) => idx * 7);
const filters: [string, DocumentQuery, (row: number) => boolean][] = [
  ["a tenant's last row", { org: "o1", createdAt: since(total - 2) }, (row) => row % 2 === 1 && row >= total - 2],
  ...[few - 1, few, few + 1].map((rows): (typeof filters)[number] => [
    `a tenant's last ${rows} rows`,
    { org: "o1", createdAt: since(total - 2 * rows) },
    (row) => row % 2 === 1 && row >= total - 2 * rows,
  ]),
  [
    "a condition no index answers beside a range",
    { org: "o1", phase: "p1", createdAt: since(total - 600) },
    (row) => row % 6 === 1 && row >= total - 600,
  ],
  ["ids", { id: q.oneOf(listed.map(idOf)) }, (row) => row % 7 === 0 && row < 2100],
  ["one id", { id: idOf(7) }, (row) => row === 7],
  [
    "ids in two parts of the filter",
    q.all({ id: q.oneOf(listed.map(idOf)) }, { id: q.oneOf([idOf(7), idOf(8), idOf(700)]) }),
    (row) => row === 7 || row === 700,
  ],
  [
    "the rows a partial index holds",
    { phase: "p2", org: "o0", createdAt: since(total - 900) },
    (row) => row % 3 === 2 && row % 2 === 0 && row >= total - 900,
  ],
  ["a range alone", { createdAt: since(total - 50) }, (row) => row >= total - 50],
  ["a range no row is in", { org: "o1", createdAt: since(total) }, () => false],
];

const describeWithin = (kind: SqlDriverKind, tokenizer?: string) =>
  describe(`a search within the rows of an index (${kind}${tokenizer ? `, ${tokenizer}` : ""})`, () => {
    let driver: SqlDriver;
    let store: SqlDocumentStore;

    beforeAll(async () => {
      driver = await ConformanceEnv.openSqlDriver(kind, tokenizer ? { search: { tokenizer } } : {});
      const schema = new DocumentSchema()
        .index({ org: 1, createdAt: -1 })
        .index({ phase: 1, createdAt: -1 }, { where: { org: "o0" } });
      store = new SqlDocumentStore(driver.database, constant, database, schema, driver.dialect);
      await store.ensure();
      const [idAt, objectOf, rows] =
        kind === "sqlite"
          ? [
              `printf('%024x', "i")`,
              "json_object",
              `WITH RECURSIVE "n"("i") AS (SELECT 0 UNION ALL SELECT "i" + 1 FROM "n" WHERE "i" < ${total - 1})`,
            ]
          : [
              `lpad(to_hex("i"), 24, '0')`,
              "jsonb_build_object",
              `WITH "n"("i") AS (SELECT * FROM generate_series(0, ${total - 1}))`,
            ];
      await driver.database.getConnection().execute(
        `INSERT INTO "lineConf" ("id", "createdAt", "updatedAt", "_doc") ${rows}
         SELECT ${idAt}, "i", "i", ${objectOf}(
           'headline', 'common' || substr(' one two three four five six', 1, 4 + "i" % 24) ||
             CASE WHEN "i" % 599 = 1 THEN ' rare' ELSE '' END,
           'org', 'o' || ("i" % 2), 'phase', 'p' || ("i" % 3)) FROM "n"`,
      );
    }, 60_000);
    afterAll(async () => {
      await driver?.close();
    });

    const rowOf = (id: string) => Number.parseInt(id, 16);
    const rank = async (query: DocumentQuery, limit?: number) =>
      (await store.findIds(query, { sort: {}, limit })) as string[];

    describe.each(["common", "rare"])("for the word %s", (word) => {
      test.each(filters)("finds what it has among %s", async (_, filter, holds) => {
        const query = q.all(filter, q.search(word));
        const best = (await rank(q.search(word))).filter((id) => holds(rowOf(id)));
        expect(await rank(query)).toEqual(best);
        expect(await rank(query, 20)).toEqual(best.slice(0, 20));
        const newest = best.toSorted().reverse();
        expect(await store.findIds(query, { sort: { createdAt: -1 }, limit: 20 })).toEqual(newest.slice(0, 20));
        expect(await store.findIds(query, { sort: { createdAt: 1 } })).toEqual(newest.toReversed());
        expect(await store.count(query)).toBe(best.length);
        const groups = await store.group(query, { by: ["phase"] });
        expect(groups.reduce((sum, { count }) => sum + Number(count), 0)).toBe(best.length);
      });
    });

    test.skipIf(kind !== "sqlite")("asks the index of the search once, whatever the statistics tell", async () => {
      const again: string[] = [];
      for (const state of ["none", "counted"]) {
        if (state === "counted" && "analyze" in driver.database) await driver.database.analyze();
        //* One row alone may be read first: the index is asked once for it.
        for (const [name, filter] of filters.filter(([name]) => name !== "one id"))
          for (const word of ["common", "rare"]) {
            const query = q.all(filter, q.search(word));
            const sent = await sentQueries(driver, async () => {
              await rank(query, 20);
              await store.findIds(query, { sort: { createdAt: -1 }, limit: 20 });
              await store.group(query, { by: ["phase"] });
            });
            for (const statement of sent.filter(({ sql }) => sql.includes("JOIN (SELECT "))) {
              const [first] = (await queryPlanOf(driver, statement)).split("\n");
              if (!first?.startsWith("SCAN search_fts")) again.push(`${state}: ${word} among ${name}: ${first}`);
            }
          }
      }
      expect(again).toEqual([]);
    });
  });

for (const kind of ConformanceEnv.sqlDrivers("search within the rows of an index")) describeWithin(kind);
describeWithin("sqlite", "trigram");
