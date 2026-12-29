import { afterEach, describe, expect, spyOn, test } from "bun:test";
import { createDocumentQueryHelper, type DocumentQuery, DocumentSchema } from "akanjs/document";
import { ConformanceEnv, type SqlDriver, type SqlDriverKind } from "../../../../test/conformance";
import { sqliteSince } from "../../../../test/sqliteSince";
import { until } from "../../../../test/until";
import { InsightQuery } from "../../insightQuery";
import { queryPlanOf, sentQueries } from "../sentStatements.fixture";
import { SqlDocumentStore } from "../SqlDocumentStore";
import type { TransferRow } from "../types";
import { heldConstant, heldDatabase } from "./memberModel.fixture";
import { PostgresMembers } from "./postgresMembers";
import { SqliteMembers } from "./sqliteMembers";

const q = createDocumentQueryHelper();
const plainSchema = () => new DocumentSchema().index({ removedAt: 1, createdAt: -1 });
const listedSchema = () => plainSchema().index({ removedAt: 1, members: 1, createdAt: -1 });

const docOf = (members: string[]) => ({
  org: "o",
  owner: "w",
  members,
  tags: [],
  nums: [],
  parts: [],
  status: "open",
});
const rowsOf = (from: number, to: number): TransferRow[] =>
  Array.from({ length: to - from }, (_, idx) => from + idx).map((at) => ({
    id: at.toString(16).padStart(24, "0"),
    createdAt: at,
    updatedAt: at,
    removedAt: at % 10 === 9 ? at : null,
    _doc: docOf([`m${at % 7}`, "all"]),
  }));

const kinds: SqlDriverKind[] = ConformanceEnv.has("the tables of a list index", "postgres")
  ? ["sqlite", "postgres"]
  : ["sqlite"];

for (const kind of kinds)
  describe(`the tables of a list index (${kind})`, () => {
    const opened: SqlDriver[] = [];
    afterEach(async () => {
      for (const driver of opened.splice(0).reverse()) await driver.close();
    });
    const open = async () => {
      const driver = await ConformanceEnv.openSqlDriver(kind, { insight: true });
      opened.push(driver);
      return driver;
    };
    const siblingOf = async (driver: SqlDriver) => {
      const sibling = await driver.sibling();
      opened.push(sibling);
      return sibling;
    };
    const storeOn = ({ database, dialect }: SqlDriver, schema = listedSchema()) =>
      new SqlDocumentStore(database, heldConstant, heldDatabase, schema, dialect);
    const engineOf = () => (kind === "postgres" ? PostgresMembers.prototype : SqliteMembers.prototype);
    const sideTables = async ({ database }: SqlDriver) => {
      const sql =
        kind === "postgres"
          ? `SELECT "relname" AS "name" FROM "pg_class" WHERE "relkind" = 'r' AND "relnamespace" = current_schema()::regnamespace AND starts_with("relname", '_has_')`
          : `SELECT "name" FROM "sqlite_master" WHERE "type" = 'table' AND "name" LIKE '\\_has\\_%' ESCAPE '\\'`;
      return (await database.getConnection().prepare(sql).all<{ name: string }>()).map(({ name }) => name);
    };
    const states = async ({ database }: SqlDriver) =>
      (await database.listMeta("members:heldRow:")).map(({ value }) => value.replace(/:.+/, ""));
    /** Prepares a store that stops filling after `steps`, as a server that is stopped then. */
    const stopAfter = async (driver: SqlDriver, steps: number) => {
      const store = storeOn(driver);
      const fill = engineOf().fill;
      let taken = 0;
      const spy = spyOn(engineOf(), "fill").mockImplementation(function (this: never, ...args) {
        if (++taken >= steps) void store.close();
        return fill.apply(this, args);
      });
      await store.ensure();
      spy.mockRestore();
      return store;
    };
    const isServed = async (driver: SqlDriver, store: SqlDocumentStore, query: DocumentQuery = { members: "m3" }) => {
      const sent = await sentQueries(driver, async () => await store.findIds(query, { limit: 20 }));
      return sent.some(({ sql }) => sql.includes("_has_"));
    };
    const heldBy = (rows: TransferRow[], member: string) =>
      rows
        .filter(({ removedAt, _doc }) => !removedAt && (_doc as { members: string[] }).members.includes(member))
        .map(({ id }) => id)
        .toReversed();
    const expectHeld = async (store: SqlDocumentStore, rows: TransferRow[]) => {
      for (const member of ["m3", "all", "late", "none"]) {
        const held = heldBy(rows, member);
        expect(await store.findIds({ members: member }, { limit: 20 })).toEqual(held.slice(0, 20));
        expect(await store.count({ members: member })).toBe(held.length);
      }
    };

    test("a table that is already full is indexed at the start, and the next start finds it done", async () => {
      let driver = await open();
      const rows = rowsOf(0, 1500);
      const before = storeOn(driver, plainSchema());
      await before.ensure();
      await before.importRows(rows);
      expect(await isServed(driver, before)).toBe(false);
      const store = storeOn(driver);
      await store.ensure();
      expect([await states(driver), await isServed(driver, store)]).toEqual([["done"], true]);
      await expectHeld(store, rows);

      driver = opened[0] = await driver.restart();
      const again = storeOn(driver);
      const sent = await sentQueries(driver, async () => await again.ensure());
      expect(sent.filter(({ sql }) => /max\("id"\)/.test(sql))).toEqual([]);
      expect(await isServed(driver, again)).toBe(true);
      await expectHeld(again, rows);
    });

    test("filling that was stopped goes on where it ended, with every row written in between", async () => {
      let driver = await open();
      const rows = rowsOf(0, 1500);
      const before = storeOn(driver, plainSchema());
      await before.ensure();
      await before.importRows(rows);
      const stopped = await stopAfter(driver, 1);
      expect([await states(driver), await isServed(driver, stopped)]).toEqual([["after"], false]);
      await expectHeld(stopped, rows);

      driver = opened[0] = await driver.restart();
      const earlier = storeOn(driver, plainSchema());
      await earlier.ensure();
      for (const at of [3, 4, 5, 1200, 1201]) {
        const row = rows[at] as TransferRow;
        row._doc = docOf(["late"]);
        await earlier.updateOneByQuery({ id: row.id }, { members: ["late"] }, { withRemoved: true, touch: false });
      }
      const gone = rows.splice(1300, 1)[0] as TransferRow;
      await driver.database.getConnection().prepare(`DELETE FROM "heldRow" WHERE "id" = ?`).run(gone.id);
      const more = rowsOf(1500, 1520);
      await earlier.importRows(more);
      rows.push(...more);

      const store = storeOn(driver);
      const steps = spyOn(engineOf(), "fill");
      await store.ensure();
      const from = steps.mock.results.length;
      steps.mockRestore();
      expect(from).toBeGreaterThan(0);
      expect([await states(driver), await isServed(driver, store)]).toEqual([["done"], true]);
      await expectHeld(store, rows);
    });

    test("two servers that start at once fill one table together", async () => {
      const driver = await open();
      const rows = rowsOf(0, 3000);
      const before = storeOn(driver, plainSchema());
      await before.ensure();
      await before.importRows(rows);
      const other = await siblingOf(driver);
      const stores = [storeOn(driver), storeOn(other)] as const;
      const writes = async () => {
        for (let at = 0; at < 60; at++) {
          const row = rows[at * 40] as TransferRow;
          row._doc = docOf(["late", "all"]);
          await before.updateOneByQuery(
            { id: row.id },
            { members: ["late", "all"] },
            { withRemoved: true, touch: false },
          );
        }
      };
      await Promise.all([stores[0].ensure(), stores[1].ensure(), writes()]);
      //? A start fills for one second and leaves the rest to the background, which a busy machine gets to here.
      while (!((await isServed(driver, stores[0])) && (await isServed(other, stores[1])))) await Bun.sleep(20);
      expect([(await sideTables(driver)).length, await states(driver)]).toEqual([1, ["done"]]);
      for (const store of stores) await expectHeld(store, rows);
    });

    test("a table that lost a trigger is made again", async () => {
      const driver = await open();
      const store = storeOn(driver);
      await store.ensure();
      const rows = rowsOf(0, 60);
      await store.importRows(rows.slice(0, 30));
      const [side] = await sideTables(driver);
      const client = driver.database.getConnection();
      await client.execute(
        kind === "postgres" ? `DROP TRIGGER "${side}_tr" ON "heldRow"` : `DROP TRIGGER "${side}_ai"`,
      );
      await store.importRows(rows.slice(30));
      const next = storeOn(driver);
      await next.ensure();
      expect(await isServed(driver, next)).toBe(true);
      await expectHeld(next, rows);
    });

    test("a text beside the list is set and taken away on a connection's first writes", async () => {
      const schema = () => plainSchema().index({ removedAt: 1, nums: 1, title: 1 });
      let driver = await open();
      const store = storeOn(driver, schema());
      await store.ensure();
      const { id } = await store.create({ ...docOf([]), nums: [1] });
      const writes = async (to: SqlDocumentStore) => {
        for (const title of ["a", null, "b"]) {
          await to.updateManyByQuery({ id }, { title });
          expect(await to.findIds({ nums: 1, title }, { limit: 20 })).toEqual([String(id)]);
        }
      };
      await writes(store);

      const [side] = await sideTables(driver);
      if (kind === "postgres") await driver.database.getConnection().execute(`ALTER FUNCTION "${side}_fn"() RESET ALL`);
      driver = opened[0] = await driver.restart();
      const next = storeOn(driver, schema());
      await next.ensure();
      await writes(next);
      expect(await sideTables(driver)).toEqual([side]);
    });

    test("an index declared in another way is a table of its own, and the old one is dropped by hand", async () => {
      const driver = await open();
      const rows = rowsOf(0, 60);
      const store = storeOn(driver);
      await store.ensure();
      await store.importRows(rows);
      const [old] = await sideTables(driver);
      const next = storeOn(driver, plainSchema().index({ removedAt: 1, members: 1, status: 1, createdAt: -1 }));
      await next.ensure();
      expect((await sideTables(driver)).length).toBe(2);
      expect((await next.undeclaredIndexes()).map(({ name }) => name)).toContain(old);
      const late = rowsOf(60, 70);
      await next.importRows(late);
      await expectHeld(store, [...rows, ...late]);

      const pruned = await next.pruneUndeclaredIndexes();
      expect(pruned.map(({ name, error }) => [name, error])).toContainEqual([old, undefined]);
      expect((await sideTables(driver)).includes(old ?? "")).toBe(false);
      expect((await next.undeclaredIndexes()).map(({ name }) => name)).not.toContain(old);
      await next.importRows(rowsOf(70, 80));
      const held = heldBy([...rows, ...late, ...rowsOf(70, 80)], "m3");
      expect(await next.findIds({ members: "m3", status: "open" }, { limit: 20 })).toEqual(held.slice(0, 20));
    });

    test("no declaration on a list field stops a start, and the long lists it covers are stored", async () => {
      const driver = await open();
      const members = Array.from({ length: 5000 }, (_, idx) => `${idx}`.padStart(24, "0"));
      const store = storeOn(
        driver,
        listedSchema()
          .index({ members: 1 })
          .index({ org: 1, members: 1 })
          .index({ tags: 1, nums: 1 })
          .index({ parts: 1 })
          .index({ "parts.file": 1 } as never)
          .index({ removedAt: 1, tags: 1, rank: 1 }, { where: { status: q.oneOf(["open", "done"]) } })
          .index({ nums: 1, owner: 1 }, { unique: true }),
      );
      await store.ensure();
      const doc = await store.create({ ...docOf(members), nums: [1] });
      expect(await store.findIds({ members: members[4999] }, { limit: 20 })).toEqual([String(doc.id)]);
      expect(await store.count({ org: "o", members: members[1] })).toBe(1);
      await expect(store.create({ ...docOf([]), nums: [1] })).rejects.toThrow();
      await store.create({ ...docOf([]), nums: [1, 1] });
    });

    test("a list named behind the id stays in the index of its rows, and gets no table", async () => {
      const driver = await open();
      const riding = plainSchema().index({ removedAt: 1, org: 1, createdAt: -1, id: -1, tags: 1 }, { name: "riding" });
      const store = storeOn(driver, riding);
      await store.ensure();
      await store.importRows(rowsOf(0, 60));
      expect(await sideTables(driver)).toEqual([]);
      if (kind === "sqlite") {
        const sent = await sentQueries(driver, async () => await store.count({ org: "o", tags: "all" }));
        expect(await queryPlanOf(driver, sent.at(-1) ?? { sql: "", params: [] })).toContain(
          sqliteSince("3.46.0") ? "COVERING INDEX riding" : "INDEX riding",
        );
      }
    });

    if (kind === "sqlite")
      test("a table 4.0.2 made stays in use, and takes in the single values that release left out", async () => {
        let driver = await open();
        const rows = rowsOf(0, 30);
        const store = storeOn(driver);
        await store.ensure();
        const [side] = await sideTables(driver);
        expect(side).toBe("_has_heldRow_members_createdAt_fe07b407");
        const connection = driver.database.getConnection();
        const triggersOf = async ({ database }: SqlDriver) =>
          await database
            .getConnection()
            .prepare(
              `SELECT "name", "sql" FROM "sqlite_master" WHERE "type" = 'trigger' AND "tbl_name" = 'heldRow' ORDER BY "name"`,
            )
            .all<{ name: string; sql: string }>();
        const made = await triggersOf(driver);
        expect(made).toHaveLength(3);
        for (const { name, sql } of made) {
          const earlier = sql
            .replaceAll(`"_doc" -> '$.members'`, `json_extract("_doc", '$.members')`)
            .replaceAll(
              `CASE substr("_r"."_list", 1, 1) WHEN '[' THEN "_r"."_list" ELSE json_array(json("_r"."_list")) END`,
              `CASE WHEN json_valid("_r"."_list") THEN "_r"."_list" ELSE '[]' END`,
            );
          expect(earlier).not.toBe(sql);
          await connection.execute(`DROP TRIGGER "${name}"`);
          await connection.execute(earlier);
        }
        const single = { ...rows[3], id: "f".repeat(24), createdAt: 99, _doc: { ...docOf([]), members: "m3" } };
        //? That release took a text which is JSON itself for the list in it.
        const [spelled, changed] = ["d", "e"].map((digit) => ({
          ...single,
          id: digit.repeat(24),
          _doc: { ...docOf([]), members: '["m3","m4"]' },
        }));
        await store.importRows([...rows, spelled, changed, single]);
        expect(await store.count({ members: "m3" })).toBe(heldBy(rows, "m3").length + 2);

        const fill = spyOn(SqliteMembers.prototype, "fill").mockImplementation(() => {
          throw new Error("not yet");
        });
        driver = opened[0] = await driver.restart();
        const early = storeOn(driver);
        await early.ensure();
        await early.updateOneByQuery({ id: changed.id }, { members: ["x"] });
        await early.close();
        fill.mockRestore();
        expect(await early.count({ members: "m3" })).toBe(heldBy(rows, "m3").length + 1);

        for (let start = 0; start < 2; start += 1) {
          driver = opened[0] = await driver.restart();
          const next = storeOn(driver);
          await next.ensure();
          expect([await sideTables(driver), await states(driver)]).toEqual([[side], ["done"]]);
          await until(async () => (await driver.database.listMeta("renewed:")).every(({ value }) => value === "done"));
          expect(await driver.database.listMeta("renewed:")).toHaveLength(1);
          expect(await isServed(driver, next)).toBe(true);
          expect(await next.findIds({ members: "m3" })).toEqual([single.id, ...heldBy(rows, "m3")]);
          expect(await next.count({ members: "m3" })).toBe(heldBy(rows, "m3").length + 1);
          expect(await next.findIds({ members: '["m3","m4"]' })).toEqual([spelled.id]);
        }
        expect(await triggersOf(driver)).toEqual(made);
      });

    test("an insight query reads nothing of the lists", async () => {
      const driver = await open();
      const store = storeOn(driver);
      await store.ensure();
      await store.importRows(rowsOf(0, 5));
      const insight = new InsightQuery(driver.database);
      expect((await insight.run(`SELECT count(*) AS "n" FROM "heldRow"`)).rows).toEqual([{ n: 5 }]);
      const [side] = await sideTables(driver);
      //? SQLite takes a quoted name it does not know for a string, so what is read is looked at.
      for (const sql of [
        `SELECT * FROM "${side}"`,
        `SELECT _v FROM "${side}"`,
        `SELECT "_v", "_k1" FROM "${side}"`,
        `SELECT "_v" FROM "main"."${side}"`,
        `SELECT max("_v") AS "x" FROM "${side}"`,
        `SELECT "held" FROM (SELECT * FROM "${side}") AS "t" ("held")`,
      ]) {
        const read = await insight.run(sql).catch(() => ({ rows: [] }));
        expect(JSON.stringify(read.rows)).not.toMatch(/m\d|all|"[^"]*":\d/);
      }
    });
  });
