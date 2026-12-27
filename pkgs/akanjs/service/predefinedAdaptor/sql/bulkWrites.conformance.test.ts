import { Database } from "bun:sqlite";
import { afterEach, describe, expect, spyOn, test } from "bun:test";
import path from "node:path";
import { ID } from "akanjs/base";
import { ConstantRegistry, via } from "akanjs/constant";
import {
  by,
  type DatabaseCls,
  DatabaseRegistry,
  documentQueryHelper as q,
  DocumentSchema,
  from,
  into,
} from "akanjs/document";
import { migration } from "../../../server/migration/migrationDefinition";
import { MigrationRunner } from "../../../server/migration/migrationRunner";
import { ConformanceEnv, type SqlDriver, type SqlDriverKind } from "../../../test/conformance";
import { DocumentTransfer } from "../documentTransfer";
import { Scheduler } from "../schedule.adaptor";
import { queryPlanOf, sentQueries } from "./sentStatements.fixture";
import type { SqlDocumentStore } from "./SqlDocumentStore";
import type { SqliteDatabase } from "./SqliteDatabase";
import { SqliteStatistics } from "./SqliteStatistics";

class BulkInput extends via((f) => ({
  headline: f(String, { text: "title" }),
  phase: f(String),
  owner: f(ID),
  tags: f([String]),
})) {}
class BulkObject extends via(BulkInput, () => ({})) {}
class BulkLight extends via(BulkObject, ["headline"] as const, () => ({})) {}
class BulkFull extends via(BulkObject, BulkLight, () => ({})) {}
class BulkInsight extends via(BulkFull, () => ({})) {}
const constant = ConstantRegistry.buildModel("bulkRow", BulkInput, BulkObject, BulkFull, BulkLight, BulkInsight, {
  BulkInput,
  BulkObject,
  BulkFull,
  BulkLight,
  BulkInsight,
});
class BulkFilter extends from(BulkFull, () => ({ query: {}, sort: {} })) {}
class BulkDoc extends by(BulkFull) {}
class BulkModel extends into(BulkDoc, BulkFilter, constant, () => ({})) {}
const database = DatabaseRegistry.buildModel(
  "bulkRow",
  BulkInput as unknown as DatabaseCls<InstanceType<typeof BulkInput>>,
  BulkDoc,
  BulkModel,
  BulkObject,
  BulkInsight as unknown as Parameters<typeof DatabaseRegistry.buildModel>[5],
  BulkFilter,
);

const T0 = 1_600_000_000_000;
const rowNum = 6000;
const ownerIndex = "bulkRow_removedAt_owner_createdAt";
const newest = { sort: { createdAt: -1 }, limit: 20 } as const;
const schemaOf = () =>
  new DocumentSchema()
    .index({ removedAt: 1, createdAt: -1 })
    .index({ removedAt: 1, phase: 1, createdAt: -1 })
    .index({ removedAt: 1, tags: 1, createdAt: -1 });
const withOwner = () => schemaOf().index({ removedAt: 1, owner: 1, createdAt: -1 });
const rowOf = (idx: number) => ({
  id: idx.toString(16).padStart(24, "0"),
  createdAt: T0 + idx,
  updatedAt: T0 + idx,
  removedAt: null,
  _doc: { headline: `row ${idx}`, phase: "open", owner: `u${idx % 300}`, tags: [`g${idx % 40}`] },
});
const rowsOf = (num: number, from = 0) => Array.from({ length: num }, (_, idx) => rowOf(from + idx));

const describeDriver = (kind: SqlDriverKind) => {
  describe(`what the planner knows of a table many rows were written to (${kind})`, () => {
    const opened: SqlDriver[] = [];
    const cleanups: (() => Promise<void>)[] = [];
    afterEach(async () => {
      for (const driver of opened.splice(0).reverse()) await driver.close();
      for (const cleanup of cleanups.splice(0)) await cleanup();
    });
    const bootOn = async (driver: SqlDriver, schema = withOwner()) => {
      const store = driver.database.getStore(constant, database, schema) as SqlDocumentStore;
      await store.ensure();
      if (kind === "postgres")
        for (const table of ["bulkRow", "search_doc"])
          await driver.database.getConnection().execute(`ALTER TABLE "${table}" SET (autovacuum_enabled = off)`);
      return store;
    };
    const open = async (schema?: DocumentSchema) => {
      const driver = await ConformanceEnv.openSqlDriver(kind);
      opened.push(driver);
      return { driver, store: await bootOn(driver, schema) };
    };
    /** The indexes a page of one owner's rows is read through. */
    const planOf = async (driver: SqlDriver, store: SqlDocumentStore) => {
      const sent = await sentQueries(driver, () => store.findIds({ phase: "open", owner: "u7" }, newest));
      return (await queryPlanOf(driver, sent[0])).match(/bulkRow_\w+/g)?.join() ?? "none";
    };
    /** The tables, side tables and indexes counted, not those SQLite was told of while they were empty. */
    const countedOf = async (driver: SqlDriver) => {
      const sql =
        kind === "postgres"
          ? `SELECT DISTINCT c.relname AS "name" FROM pg_stats s JOIN pg_class c ON c.oid = to_regclass(quote_ident(s.tablename)) WHERE s.schemaname = current_schema() AND s.n_distinct <> 0`
          : `SELECT DISTINCT "tbl" AS "name" FROM "sqlite_stat1" WHERE "stat" NOT LIKE '% assumed'`;
      const rows = await driver.database.getConnection().prepare(sql).all<{ name: string }>();
      return rows.map(({ name }) => name);
    };
    /** As the planner has it; SQLite is told of no more than a page is worth. */
    const rowsPerOwner = async (driver: SqlDriver) => {
      const sql =
        kind === "postgres"
          ? `SELECT ${rowNum} / "n_distinct" AS "rows" FROM pg_stats WHERE "schemaname" = current_schema() AND "tablename" = ?`
          : `SELECT "stat" AS "rows" FROM "sqlite_stat1" WHERE "idx" = ?`;
      const figures = await driver.database.getConnection().prepare(sql).get<{ rows: string | number }>(ownerIndex);
      return Number(kind === "postgres" ? figures?.rows : String(figures?.rows).split(" ")[2]);
    };
    const runnerOf = (driver: SqlDriver, definition: unknown) =>
      new MigrationRunner([{ id: "m1", checksum: "c1", load: async () => ({ default: definition }) }], {
        database: driver.database,
      });
    const fileOf = async (rows: object[]) => {
      const { dir, remove } = await ConformanceEnv.tempDir("akan-bulk");
      cleanups.push(remove);
      await Bun.write(path.join(dir, "bulkRow.ndjson"), rows.map((row) => `${JSON.stringify(row)}\n`).join(""));
      return dir;
    };

    test("an import leaves the figures of the table, its side tables and its index of words", async () => {
      const { driver, store } = await open();
      await new DocumentTransfer(driver.database).importFrom(await fileOf(rowsOf(rowNum)));
      expect(await planOf(driver, store)).toContain(ownerIndex);
      const counted = await countedOf(driver);
      expect(counted).toContain("bulkRow");
      const { key } = (await driver.database.listMeta("members:bulkRow:"))[0];
      expect(counted).toContain(key.slice("members:bulkRow:".length));
      expect(counted).toContain("search_doc");
    });

    test("an import of a few rows counts nothing", async () => {
      const { driver } = await open();
      const before = await countedOf(driver);
      await new DocumentTransfer(driver.database).importFrom(await fileOf(rowsOf(200)));
      expect(await countedOf(driver)).toEqual(before);
    });

    for (const transaction of [true, false])
      test(`a migration leaves them too, and so does its rollback (${transaction ? "one transaction" : "many"})`, async () => {
        const { driver, store } = await open();
        const alike = rowsOf(rowNum).map((row) => ({ ...row, _doc: { ...row._doc, owner: "u7" } }));
        await store.importRows(alike);
        const { database } = driver;
        await database.rowsWritten?.(new Map([["bulkRow", rowNum]]));
        expect(await rowsPerOwner(driver)).toBeGreaterThan(500);
        const runner = runnerOf(
          driver,
          migration("Give each its owner")
            .config({ transaction })
            .apply(async ({ table }) => {
              await table("bulkRow").rewrite((row) => ({ owner: `u${row.createdAt % 300}` }));
            }),
        );
        const counted = spyOn(database, "rowsWritten");
        expect((await runner.apply("m1")).changes).toBeGreaterThan(rowNum - 100);
        expect(database.transactionKey?.()).toBeUndefined();
        expect(await rowsPerOwner(driver)).toBe(20);
        await runner.rollback("m1");
        expect(await rowsPerOwner(driver)).toBeGreaterThan(500);
        expect(counted).toHaveBeenCalledTimes(2);
        counted.mockRestore();
      }, 60_000);

    test("what keeps the figures from being taken is told and fails nothing", async () => {
      const { driver, store } = await open();
      const warned = spyOn((driver.database as SqliteDatabase).logger, "warn").mockImplementation(() => undefined);
      const listed = spyOn(driver.database, "listMeta").mockImplementation(() => {
        throw new Error("no such list");
      });
      const reports = await new DocumentTransfer(driver.database).importFrom(await fileOf(rowsOf(rowNum)));
      listed.mockRestore();
      expect(reports).toEqual([{ table: "bulkRow", rows: rowNum }]);
      expect(await store.count({})).toBe(rowNum);
      expect(warned.mock.calls.map(([text]) => String(text)).join()).toContain("no such list");
      warned.mockRestore();
    });

    if (kind === "sqlite") describeSqlite({ open, bootOn, planOf, opened });
    else describePostgres({ open, bootOn, planOf, countedOf, opened });
  });
};

interface Bench {
  open: (schema?: DocumentSchema) => Promise<{ driver: SqlDriver; store: SqlDocumentStore }>;
  bootOn: (driver: SqlDriver, schema?: DocumentSchema) => Promise<SqlDocumentStore>;
  planOf: (driver: SqlDriver, store: SqlDocumentStore) => Promise<string>;
  opened: SqlDriver[];
}

const describeSqlite = ({ open, bootOn, planOf, opened }: Bench) => {
  const everyMinuteOf = async <T>(boot: () => Promise<T>) => {
    const registered = spyOn(Scheduler.prototype, "registerInterval");
    const booted = await boot();
    const look = registered.mock.calls.find(([key]) => key === SqliteStatistics.intervalKey)?.[2];
    registered.mockRestore();
    if (!look) throw new Error("nothing looks after the statistics");
    return { booted, look };
  };

  test("another process on the same file knows them at its next read", async () => {
    const { driver, store } = await open();
    const written = new Map([["bulkRow", rowNum]]);
    const ofOneOwner = ({ _doc }: ReturnType<typeof rowOf>, idx: number) => ({
      ..._doc,
      phase: `p${idx}`,
      owner: "u7",
    });
    await store.importRows(rowsOf(rowNum).map((row, idx) => ({ ...row, _doc: ofOneOwner(row, idx) })));
    await driver.database.rowsWritten?.(written);
    const { booted: other, look } = await everyMinuteOf(async () => await driver.sibling());
    opened.push(other);
    const otherStore = await bootOn(other);
    const [{ sql, params }] = await sentQueries(other, () =>
      otherStore.findIds({ phase: "open", owner: "u7" }, newest),
    );
    using connection = new Database((other.database as SqliteDatabase).config.filePath, { readonly: true });
    const explained = () => {
      //? An `EXPLAIN` alone does not look whether the schema changed, and the read before it does.
      connection.prepare(sql).all(...(params as string[]));
      using statement = connection.prepare<{ detail: string }, string[]>(`EXPLAIN QUERY PLAN ${sql}`);
      return statement
        .all(...(params as string[]))
        .map(({ detail }) => detail)
        .join();
    };
    expect(explained()).toContain("bulkRow_removedAt_phase_createdAt");

    await store.importRows(rowsOf(rowNum));
    await driver.database.getConnection().execute(`UPDATE "bulkRow" SET "removedAt" = 1 WHERE "createdAt" % 2 = 1`);
    await driver.database.rowsWritten?.(written);
    expect(explained()).toContain(ownerIndex);

    expect((other.database as SqliteDatabase).liveShareOf("bulkRow")).toBe(1);
    await look();
    expect((other.database as SqliteDatabase).liveShareOf("bulkRow")).toBe(0.5);
    expect(await planOf(other, otherStore)).toContain(ownerIndex);
  });

  test("servers that share a cache each know within a minute what one of them counted", async () => {
    const every = globalThis.setInterval;
    const quick = ((run: () => void, ms: number) =>
      every(run, ms === SqliteStatistics.intervalMs ? 20 : ms)) as typeof setInterval;
    const spy = spyOn(globalThis, "setInterval").mockImplementation(quick);
    const holders = new Map<string, string>();
    const cache = {
      acquireLease: async (_topic: string, key: string, owner: string) =>
        holders.set(key, holders.get(key) ?? owner).get(key) === owner,
      renewLease: async () => true,
      releaseLease: async () => undefined,
    };
    const share = ({ database }: SqlDriver) => Object.assign((database as SqliteDatabase).scheduler, { cache });
    try {
      const { driver, store } = await open();
      share(driver);
      while (!holders.size) await Bun.sleep(5);
      const other = await driver.sibling();
      opened.push(other);
      share(other);
      await bootOn(other);
      const shareOf = (of: SqlDriver) => (of.database as SqliteDatabase).liveShareOf("bulkRow");
      expect(shareOf(other)).toBeUndefined();
      await store.importRows(rowsOf(rowNum));
      await driver.database.rowsWritten?.(new Map([["bulkRow", rowNum]]));
      expect(shareOf(driver)).toBe(1);
      for (let look = 0; look < 100 && shareOf(other) === undefined; look++) await Bun.sleep(20);
      expect(shareOf(other)).toBe(1);
      expect(new Set(holders.values()).size).toBe(1);
    } finally {
      spy.mockRestore();
    }
  });

  test("a table ten times the size it was counted at is counted again within a minute, and once", async () => {
    const { booted, look } = await everyMinuteOf(open);
    const { driver, store } = booted;
    const statOf = async () =>
      (
        await driver.database
          .getConnection()
          .prepare(`SELECT "stat" FROM "sqlite_stat1" WHERE "idx" = ?`)
          .get<{ stat: string }>(ownerIndex)
      )?.stat;
    await store.importRows(rowsOf(1200).map((row) => ({ ...row, _doc: { ...row._doc, owner: "u7" } })));
    await look();
    expect(await statOf()).toMatch(/^1200 /);
    await store.importRows(rowsOf(6000, 1200));
    await look();
    expect(await statOf()).toMatch(/^1200 /);
    await store.importRows(rowsOf(6000, 7200));
    await look();
    expect(await statOf()).toMatch(/^13200 /);

    await driver.database.getConnection().execute(`DELETE FROM "bulkRow" WHERE "createdAt" < ${T0 + 12_200}`);
    await driver.database.rowsWritten?.(new Map([["bulkRow", 12_200]]));
    expect(await statOf()).toMatch(/^1000 /);
    const versionOf = async () => await driver.database.getConnection().prepare("PRAGMA schema_version").get();
    const before = await versionOf();
    await look();
    await look();
    expect(await versionOf()).toEqual(before);
  });

  test("an index dropped while the tables are looked at keeps none from being counted", async () => {
    const { booted, look } = await everyMinuteOf(open);
    const { driver, store } = booted;
    await store.importRows(rowsOf(1200));
    await look();
    await store.importRows(rowsOf(12_000, 1200));
    const { hasMoved } = SqliteStatistics.prototype;
    const dropped: string[] = [];
    const spy = spyOn(SqliteStatistics.prototype, "hasMoved").mockImplementation(function (
      this: SqliteStatistics,
      db,
      table,
      index,
    ) {
      if (!dropped.length && index.name !== ownerIndex) {
        dropped.push(index.name);
        db.run(`DROP INDEX "${index.name}"`);
      }
      return hasMoved.call(this, db, table, index);
    });
    try {
      await look();
    } finally {
      spy.mockRestore();
    }
    expect(dropped).toHaveLength(1);
    const told = await driver.database
      .getConnection()
      .prepare(`SELECT "stat" FROM "sqlite_stat1" WHERE "idx" = ?`)
      .get<{ stat: string }>(ownerIndex);
    expect(told?.stat).toMatch(/^13200 /);
  });
};

const describePostgres = ({
  open,
  bootOn,
  planOf,
  countedOf,
  opened,
}: Bench & { countedOf: (driver: SqlDriver) => Promise<string[]> }) => {
  const analysedBy = async (driver: SqlDriver, run: () => Promise<unknown>) => {
    const count = async () =>
      Number(
        (
          await driver.database
            .getConnection()
            .prepare(`SELECT pg_stat_get_analyze_count('"bulkRow"'::regclass) AS "times", pg_stat_clear_snapshot()`)
            .get<{ times: number }>()
        )?.times,
      );
    const before = await count();
    await run();
    //? A connection tells its counts a second after it did so last, or once it rests.
    await Bun.sleep(1200);
    await driver.database
      .getConnection()
      .execute("SELECT pg_stat_force_next_flush()")
      .catch(() => undefined);
    return (await count()) - before;
  };

  test("indexes a new release adds to a filled table are known at the end of the boot, and counted once", async () => {
    const { driver, store } = await open(schemaOf());
    const next = withOwner()
      .index({ tags: 1 })
      .index({ headline: 1 }, { unique: true })
      .index({ removedAt: 1, headline: 1 }, { name: "bulkRow_open", where: { phase: q.oneOf(["open"]) } })
      .index({ removedAt: 1, headline: 1 }, { name: "bulkRow_never", where: { phase: q.oneOf(["never"]) } });
    await store.importRows(rowsOf(rowNum));
    await driver.database.rowsWritten?.(new Map([["bulkRow", rowNum]]));
    const second = await driver.sibling();
    opened.push(second);
    const renewed = await bootOn(second, next);
    const counted = await countedOf(second);
    for (const name of [ownerIndex, "bulkRow_headline_unique", "bulkRow_open"]) expect(counted).toContain(name);
    expect(counted).not.toContain("bulkRow_never");
    expect(await planOf(second, renewed)).toContain(ownerIndex);

    const third = await driver.sibling();
    opened.push(third);
    expect(await analysedBy(third, async () => await bootOn(third, next))).toBe(0);
  });

  test("a transaction does not keep the table locked for the figures of it", async () => {
    const { driver, store } = await open();
    await store.importRows(rowsOf(rowNum));
    await driver.database.transaction(async () => {
      await driver.database.rowsWritten?.(new Map([["bulkRow", rowNum]]));
      expect(await countedOf(driver)).not.toContain(ownerIndex);
    });
    expect(await countedOf(driver)).toContain(ownerIndex);
  });

  test("a table someone else works on is left after a while", async () => {
    const { driver, store } = await open();
    await store.importRows(rowsOf(rowNum));
    const other = await driver.sibling();
    opened.push(other);
    const warned = spyOn((driver.database as unknown as SqliteDatabase).logger, "warn").mockImplementation(
      () => undefined,
    );
    await other.database.transaction(async () => {
      await other.database.getConnection().execute(`LOCK TABLE "bulkRow" IN SHARE UPDATE EXCLUSIVE MODE`);
      await driver.database.rowsWritten?.(new Map([["bulkRow", rowNum]]));
    });
    expect(warned.mock.calls.map(([text]) => String(text)).join()).toContain("lock timeout");
    warned.mockRestore();
    expect(await countedOf(driver)).not.toContain(ownerIndex);
  }, 20_000);

  test("a role that may write the table and not count it goes on without", async () => {
    const { driver } = await open();
    const connection = driver.database.getConnection();
    const role = await ConformanceEnv.createPostgresLoginRole(ConformanceEnv.uniqueName("bulk").toLowerCase());
    const name = new URL(role.url).username;
    await connection.execute(`CREATE SCHEMA "${name}" AUTHORIZATION "${name}"`);
    const extended = `SELECT DISTINCT extnamespace::regnamespace::text AS "schema" FROM pg_extension`;
    for (const { schema } of await connection.prepare(extended).all<{ schema: string }>())
      await connection.execute(`GRANT USAGE ON SCHEMA ${schema} TO "${name}"`);
    const url = new URL(role.url);
    url.searchParams.set("search_path", name);
    const other = await driver.through(url.toString());
    try {
      const store = await bootOn(other);
      await store.importRows(rowsOf(rowNum));
      await connection.execute(`ALTER TABLE "${name}"."bulkRow" OWNER TO CURRENT_USER`);
      await connection.execute(`GRANT ALL ON "${name}"."bulkRow" TO "${name}"`);
      await other.database.rowsWritten?.(new Map([["bulkRow", rowNum]]));
      expect(await countedOf(other)).not.toContain(ownerIndex);
      expect(await countedOf(other)).toContain("search_doc");
      await connection.execute(`ALTER TABLE "${name}"."bulkRow" OWNER TO "${name}"`);
      await other.database.rowsWritten?.(new Map([["bulkRow", rowNum]]));
      expect(await countedOf(other)).toContain(ownerIndex);
    } finally {
      await other.close();
      await connection.execute(`DROP SCHEMA "${name}" CASCADE`);
      await role.drop();
    }
  });
};

for (const kind of ConformanceEnv.sqlDrivers("bulk writes")) describeDriver(kind);
