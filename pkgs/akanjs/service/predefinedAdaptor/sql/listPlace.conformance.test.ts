import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { FIELD_META, Int } from "akanjs/base";
import { Logger } from "akanjs/common";
import { ConstantRegistry, via } from "akanjs/constant";
import {
  by,
  createDocumentQueryHelper,
  createDocumentUpdateHelper,
  type DatabaseCls,
  DatabaseRegistry,
  type DocumentQuery,
  DocumentQueryEvaluator,
  DocumentSchema,
  from,
  into,
} from "akanjs/document";
import { ConformanceEnv, type SqlDriver, type SqlDriverKind } from "../../../test/conformance";
import { LiveSyncHub } from "../../liveSyncHub";
import { queryPlanOf, sentQueries } from "./sentStatements.fixture";
import { SqlDocumentStore } from "./SqlDocumentStore";
import { descriptorHash } from "./values";

const q = createDocumentQueryHelper();
const u = createDocumentUpdateHelper();

class RunSplit extends via((f) => ({ name: f(String), seconds: f(Int) })) {}
class RunInput extends via((f) => ({
  title: f(String),
  tags: f([String]).optional(),
  splits: f([RunSplit]).optional(),
  byDay: f(Map, { of: Int }).optional(),
})) {}
class RunObject extends via(RunInput, () => ({})) {}
class RunLight extends via(RunObject, ["title"] as const, () => ({})) {}
class RunFull extends via(RunObject, RunLight, () => ({})) {}
class RunInsight extends via(RunFull, (f) => ({ count: f(Int, { default: 0, accumulate: {} }) })) {}
const runConstant = ConstantRegistry.buildModel("listPlaceConf", RunInput, RunObject, RunFull, RunLight, RunInsight, {
  RunInput,
  RunObject,
  RunFull,
  RunLight,
  RunInsight,
});
class RunFilter extends from(RunFull, () => ({ query: {}, sort: {} })) {}
class RunDoc extends by(RunFull) {}
class RunModel extends into(RunDoc, RunFilter, runConstant, () => ({})) {}
const runDatabase = DatabaseRegistry.buildModel(
  "listPlaceConf",
  RunInput as unknown as DatabaseCls<InstanceType<typeof RunInput>>,
  RunDoc,
  RunModel,
  RunObject,
  RunInsight as unknown as Parameters<typeof DatabaseRegistry.buildModel>[5],
  RunFilter,
);

const paths = ["tags.0", "splits.0.seconds", "byDay.0"];
const schemaOf = () => paths.reduce((schema, path) => schema.index({ [path]: 1 }), new DocumentSchema());

const describeDriver = (kind: SqlDriverKind) => {
  describe(`a place in a list (${kind})`, () => {
    let driver: SqlDriver;
    let store: SqlDocumentStore;
    const bootOn = async (on: SqlDriver) => {
      const booted = new SqlDocumentStore(on.database, runConstant, runDatabase, schemaOf(), on.dialect);
      await booted.ensure();
      return booted;
    };
    const titlesOf = async (query: DocumentQuery, sort?: Record<string, 1 | -1>) =>
      (await store.find(query, { sort })).map(({ title }) => title);

    beforeAll(async () => {
      driver = await ConformanceEnv.openSqlDriver(kind);
      store = await bootOn(driver);
      await store.createMany([
        {
          title: "slow",
          tags: ["hill", "rain"],
          splits: [
            { name: "a", seconds: 90 },
            { name: "b", seconds: 80 },
          ],
          byDay: new Map([["0", 3]]),
        },
        { title: "fast", tags: ["track"], splits: [{ name: "a", seconds: 60 }], byDay: new Map([["1", 5]]) },
        { title: "none" },
      ]);
    });
    afterAll(async () => {
      await driver.close();
    });

    test("a filter, a sort and a sum read the element at that place", async () => {
      expect(await titlesOf({ "tags.0": "hill" } as DocumentQuery)).toEqual(["slow"]);
      expect(await titlesOf({ "splits.0.seconds": q.lt(90) } as DocumentQuery)).toEqual(["fast"]);
      expect(await titlesOf(q.exists("tags.1"))).toEqual(["slow"]);
      expect((await titlesOf(q.missing("tags.1"))).sort()).toEqual(["fast", "none"]);
      expect(await titlesOf({}, { "splits.0.seconds": -1 })).toEqual(["slow", "fast", "none"]);
      expect(await store.sum("splits.0.seconds", {})).toBe(150);
    });

    test("a number stays the key of a Map", async () => {
      expect(await titlesOf({ "byDay.0": 3 } as DocumentQuery)).toEqual(["slow"]);
      expect(await store.sum("byDay.1", {})).toBe(5);
    });

    test("a text there is put in order as one in a field of its own", async () => {
      const texts = ["B", "a", "É", "한글"];
      await store.createMany(["한글", "a", "É", "B"].map((text) => ({ title: text, tags: [text] })));
      const asked = { title: q.oneOf(texts) } as DocumentQuery;
      for (const path of ["title", "tags.0"]) {
        expect(await titlesOf(asked, { [path]: 1 })).toEqual(texts);
        expect(await titlesOf(q.all(asked, { [path]: q.gt("Z") } as DocumentQuery), { [path]: 1 })).toEqual(
          texts.slice(1),
        );
      }
      await store.removeManyByQuery(asked);
    });

    test("a live room is asked for the row whose element it names", async () => {
      const hub = new LiveSyncHub();
      for (const tag of ["hill", "rain"])
        hub.join({
          refName: "listPlaceConf",
          roomId: tag,
          query: { "tags.0": tag } as DocumentQuery,
          fallback: null,
          fields: RunFull[FIELD_META],
        });
      const [slow] = await store.find({ title: "slow" });
      expect(hub.route("listPlaceConf", slow)).toMatchObject([{ roomId: "hill", op: "enter" }]);
      expect(DocumentQueryEvaluator.keyAt(["tags", 1], DocumentQueryEvaluator.rowViewOf(slow))).toBe("s:rain");
    });

    test("no write reaches an element by its place", async () => {
      for (const update of [{ "tags.0": "flat" }, { "splits.0.seconds": u.inc(1) }])
        await expect(store.updateOneByQuery({ title: "slow" }, update)).rejects.toMatchObject({ code: "invalidQuery" });
      await expect(
        store.updateOneByQuery({ title: "new", "tags.0": "x" } as DocumentQuery, { title: "new" }, { upsert: true }),
      ).rejects.toMatchObject({ code: "invalidQuery" });
    });

    test("an index an earlier release built on a place is built anew once, where that release read the place its own way", async () => {
      const indexesNow = async () => {
        const { sql, params } = driver.dialect.indexesOf("listPlaceConf");
        const rows = await driver.database
          .getConnection()
          .prepare(sql)
          .all<{ name: string; definition: string }>(...params);
        return rows.map(({ name, definition }) => ({ name, definition })).sort((a, b) => a.name.localeCompare(b.name));
      };
      const built = await indexesNow();
      for (const { fields } of schemaOf().indexes) {
        const [path = ""] = Object.keys(fields);
        const name = `listPlaceConf_${path.replaceAll(".", "_")}`;
        const columns = [{ path, expr: driver.dialect.extract(path, "json"), isArray: false }];
        await driver.database.getConnection().execute(`DROP INDEX "${name}"`);
        await driver.database
          .getConnection()
          .execute(driver.dialect.createIndex({ name, table: "listPlaceConf", unique: false, columns }));
        await driver.database.setMeta(`index:listPlaceConf:${name}`, await descriptorHash({ fields }));
      }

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
      expect(await indexesNow()).toEqual(built);
      const [asked] = await sentQueries(driver, () => store.count({ "tags.0": "hill" } as DocumentQuery));
      if (kind === "sqlite") expect(await queryPlanOf(driver, asked)).toContain("INDEX listPlaceConf_tags_0");
      expect(warnings.filter((message) => message.includes("changed its descriptor"))).toEqual(
        (kind === "postgres" ? ["tags_0"] : ["tags_0", "splits_0_seconds"]).map((name) =>
          expect.stringContaining(`listPlaceConf_${name} on`),
        ),
      );
    });
  });
};

for (const kind of ConformanceEnv.sqlDrivers("a place in a list")) describeDriver(kind);
