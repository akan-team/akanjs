import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { Any, dayjs, ID, Int } from "akanjs/base";
import { Logger } from "akanjs/common";
import { ConstantRegistry, via } from "akanjs/constant";
import {
  by,
  createDocumentQueryHelper,
  type DatabaseCls,
  DatabaseRegistry,
  type DocumentQuery,
  DocumentSchema,
  from,
  into,
} from "akanjs/document";
import { ConformanceEnv, type SqlDriver, type SqlDriverKind } from "../../../test/conformance";
import { sqliteSince } from "../../../test/sqliteSince";
import { queryPlanOf, sentQueries } from "./sentStatements.fixture";
import { SqlDocumentStore } from "./SqlDocumentStore";
import type { SqliteDatabase } from "./SqliteDatabase";
import { descriptorHash } from "./values";

const q = createDocumentQueryHelper();

class EmptyInput extends via((f) => ({
  label: f(String),
  author: f(ID).optional(),
  note: f(String).optional(),
  score: f(Int).optional(),
  dueAt: f(Date).optional(),
  meta: f(Any).optional(),
})) {}
class EmptyObject extends via(EmptyInput, () => ({})) {}
class EmptyLight extends via(EmptyObject, ["label"] as const, () => ({})) {}
class EmptyFull extends via(EmptyObject, EmptyLight, () => ({})) {}
class EmptyInsight extends via(EmptyFull, (f) => ({ count: f(Int, { default: 0, accumulate: {} }) })) {}
const emptyConstant = ConstantRegistry.buildModel(
  "emptyConf",
  EmptyInput,
  EmptyObject,
  EmptyFull,
  EmptyLight,
  EmptyInsight,
  { EmptyInput, EmptyObject, EmptyFull, EmptyLight, EmptyInsight },
);
class EmptyFilter extends from(EmptyFull, () => ({ query: {}, sort: {} })) {}
class EmptyDoc extends by(EmptyFull) {}
class EmptyModel extends into(EmptyDoc, EmptyFilter, emptyConstant, () => ({})) {}
const emptyDatabase = DatabaseRegistry.buildModel(
  "emptyConf",
  EmptyInput as unknown as DatabaseCls<InstanceType<typeof EmptyInput>>,
  EmptyDoc,
  EmptyModel,
  EmptyObject,
  EmptyInsight as unknown as Parameters<typeof DatabaseRegistry.buildModel>[5],
  EmptyFilter,
);

const stored: [label: string, doc: Record<string, unknown>][] = [
  ["absent", {}],
  ["null", { note: null, score: null, meta: { code: null } }],
  ["blank", { note: "", score: 0, meta: { code: "" } }],
  ["the word null", { note: "null", score: 1, meta: { code: "null" } }],
  ["false", { note: "no", score: 2, meta: { code: false } }],
  ["an empty object", { note: "{}", score: 3, meta: { code: {} } }],
  ["an empty list", { note: "[]", score: 4, meta: { code: [] } }],
  ["a value beside", { note: "x", score: 5, meta: { other: 1 } }],
];

const describeDriver = (kind: SqlDriverKind) => {
  const onPostgres = kind === "postgres";
  const schemaOf = () =>
    new DocumentSchema()
      .index({ removedAt: 1, createdAt: -1 })
      .index({ removedAt: 1, note: 1, createdAt: -1 })
      .index({ removedAt: 1, score: 1 })
      .index({ removedAt: 1, createdAt: -1 }, { name: "emptyConf_unowned", where: q.empty("author") })
      .index({ removedAt: 1, createdAt: -1 }, { name: "emptyConf_undated", where: q.missing("dueAt") });
  const bootOn = async ({ database, dialect }: SqlDriver) => {
    const store = new SqlDocumentStore(database, emptyConstant, emptyDatabase, schemaOf(), dialect);
    await store.ensure();
    return store;
  };

  describe(`sql empty fields (${kind})`, () => {
    let driver: SqlDriver;
    let store: SqlDocumentStore;

    beforeAll(async () => {
      driver = await ConformanceEnv.openSqlDriver(kind);
      store = await bootOn(driver);
      const row = `INSERT INTO "emptyConf" ("id", "createdAt", "updatedAt", "removedAt", "_doc") VALUES (?, ?, ?, ?, ?)`;
      const insert = async (idx: number, doc: Record<string, unknown>) =>
        await driver.database
          .getConnection()
          .prepare(row)
          .run(idx.toString(16).padStart(24, "0"), idx, idx, null, JSON.stringify(doc));
      await driver.database.transaction(async () => {
        for (const [idx, [label, doc]] of stored.entries())
          await insert(idx, { label, ...(idx ? { author: "u1", dueAt: 1 } : {}), ...doc });
        for (let idx = 100; idx < 500; idx++)
          await insert(idx, { label: `row ${idx}`, author: `u${idx % 9}`, note: `n${idx}`, score: idx, dueAt: idx });
      });
      if (!onPostgres) await (driver.database as SqliteDatabase).analyze();
    });
    afterAll(async () => {
      await driver?.close();
    });

    const labels = async (query: DocumentQuery) =>
      (await store.find({ ...query, createdAt: q.lt(dayjs(100)) }, { sort: { createdAt: 1 } })).map(({ label }) =>
        String(label),
      );
    //? The last of what is sent reads the rows: before it Postgres may be asked whether the newest ones fill the page.
    const planOf = async (run: () => Promise<unknown>) => {
      const sent = await sentQueries(driver, run);
      return await queryPlanOf(driver, sent[sent.length - 1], ["sort"]);
    };

    test("empty is a stored null or no key at all, and missing is no key alone", async () => {
      const present = stored.slice(2).map(([label]) => label);
      expect(await labels(q.empty("note"))).toEqual(["absent", "null"]);
      expect(await labels(q.missing("note"))).toEqual(["absent"]);
      expect(await labels(q.exists("note"))).toEqual(["null", ...present]);
      expect(await labels(q.empty("score"))).toEqual(["absent", "null"]);
      expect(await labels(q.missing("score"))).toEqual(["absent"]);
      expect(await labels(q.empty("meta.code"))).toEqual(["absent", "null", "a value beside"]);
      expect(await labels(q.missing("meta.code"))).toEqual(["absent", "a value beside"]);
      expect(await labels(q.exists("meta.code"))).toEqual(["null", ...present.slice(0, -1)]);
    });

    test("not(empty) and not(missing) are every other row", async () => {
      const count = async (query: DocumentQuery) => await store.count(q.all(query, { createdAt: q.lt(dayjs(100)) }));
      expect(await count(q.not(q.empty("note")))).toBe(stored.length - 2);
      expect(await count(q.not(q.missing("note")))).toBe(stored.length - 1);
      expect(await count(q.not(q.empty("meta.code")))).toBe(stored.length - 3);
      expect(await count(q.not(q.missing("meta.code")))).toBe(stored.length - 2);
    });

    test("empty and missing read through an index on the field, on a page, a count and a write", async () => {
      const reads: [query: DocumentQuery, index: string][] = [
        [q.empty("note"), "emptyConf_removedAt_note_createdAt"],
        [{ note: { empty: true } }, "emptyConf_removedAt_note_createdAt"],
        [q.missing("note"), "emptyConf_removedAt_note_createdAt"],
        [q.empty("score"), "emptyConf_removedAt_score"],
        [q.missing("score"), "emptyConf_removedAt_score"],
      ];
      for (const [query, index] of reads)
        for (const run of [
          () => store.find(query, { limit: 20 }),
          () => store.count(query),
          () => store.updateManyByQuery(query, { dueAt: 1 }, { touch: false }),
        ]) {
          const plan = await planOf(run);
          expect(plan).toContain(index);
          if (!onPostgres) expect(plan).toContain("removedAt=? AND <expr>=?");
        }
    });

    test("a page of rows whose field is empty comes out of the index in its order", async () => {
      const plan = await planOf(() => store.find(q.empty("note"), { sort: { createdAt: -1 }, limit: 5 }));
      if (onPostgres) expect(plan).not.toMatch(/(?<!Incremental )Sort {2}\(/);
      else if (sqliteSince("3.46.0")) expect(plan).not.toMatch(/TEMP B-TREE FOR (?:ORDER BY|RIGHT PART)/);
      else expect(plan).not.toContain("TEMP B-TREE FOR ORDER BY");
      expect(plan).toContain("emptyConf_removedAt_note_createdAt");
    });

    test("an index over the rows whose field is empty serves the filter it is declared for", async () => {
      expect(await planOf(() => store.find(q.empty("author"), { limit: 20 }))).toContain("emptyConf_unowned");
      expect(await planOf(() => store.find(q.missing("dueAt"), { limit: 20 }))).toContain("emptyConf_undated");
    });

    test("an index an earlier release built over an empty field is rebuilt once", async () => {
      const connection = driver.database.getConnection();
      const name = "emptyConf_unowned";
      const definitionOf = async () => {
        const { sql, params } = driver.dialect.indexesOf("emptyConf");
        const rows = await connection.prepare(sql).all<{ name: string; definition: string }>(...params);
        return rows.find((row) => row.name === name)?.definition;
      };
      const built = await definitionOf();
      const predicate = onPostgres
        ? `(("_doc" #> '{author}') IS NULL OR jsonb_typeof(("_doc" #> '{author}')) = 'null')`
        : `(json_type("_doc", '$.author') IS NULL OR json_type("_doc", '$.author') = 'null')`;
      const descriptor = schemaOf().indexes.find((index) => index.name === name);
      await connection.execute(`DROP INDEX "${name}"`);
      await connection.execute(
        driver.dialect.createIndex({
          name,
          table: "emptyConf",
          unique: false,
          columns: ["removedAt", "createdAt"].map((path) => ({ path, expr: `"${path}"`, isArray: false })),
          where: predicate,
        }),
      );
      await driver.database.setMeta(`index:emptyConf:${name}`, await descriptorHash({ ...descriptor, predicate }));
      expect(await definitionOf()).not.toBe(built);

      const warnings: string[] = [];
      const removeSink = Logger.addSink((entry) => void warnings.push(entry.plainMessage), { minLevel: "warn" });
      try {
        for (let boot = 0; boot < 2; boot++) {
          const next = await driver.sibling();
          await bootOn(next).finally(() => next.close());
        }
      } finally {
        removeSink();
      }
      expect(await definitionOf()).toBe(built);
      const rebuilt = warnings.filter((message) => message.includes("changed its descriptor"));
      expect(rebuilt).toEqual([expect.stringContaining(`Index ${name} on emptyConf`)]);
    });
  });
};

for (const kind of ConformanceEnv.sqlDrivers("sql empty fields")) describeDriver(kind);
