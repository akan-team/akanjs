import { Database } from "bun:sqlite";
import { afterEach, beforeEach, describe, expect, spyOn, test } from "bun:test";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { Logger } from "akanjs/common";
import { ConformanceEnv, type SqlDriver } from "../../../test/conformance";
import { DatabaseUnavailableError } from "../../databaseUnavailableError";
import type { SqliteDatabase } from "../database.adaptor";
import { SolidDatabase } from "../solidDatabase";
import { getSolidConfig } from "../solidSqlite";
import { SqliteDisk } from "./SqliteDisk";

describe("a SQLite file whose disk is full", () => {
  let driver: SqlDriver;
  const connection = () => driver.database.getConnection();
  const insert = async (length: number) =>
    await connection().prepare(`INSERT INTO "probe" ("title") VALUES (?)`).run("x".repeat(length));
  const allow = async (pages: number) => {
    const { page_count } = (await connection().prepare("PRAGMA page_count").get<{ page_count: number }>()) ?? {
      page_count: 0,
    };
    await connection()
      .prepare(`PRAGMA max_page_count = ${page_count + pages}`)
      .all();
  };
  const stored = async () =>
    (await connection().prepare(`SELECT length("title") AS "length" FROM "probe"`).all<{ length: number }>()).map(
      ({ length }) => length,
    );
  const refusalOf = async (work: Promise<unknown>) =>
    await work.then(
      () => null,
      (error: unknown) => (DatabaseUnavailableError.is(error) ? error.code : error),
    );

  beforeEach(async () => {
    driver = await ConformanceEnv.openSqlDriver("sqlite");
    await connection().execute(`CREATE TABLE "probe" ("id" INTEGER PRIMARY KEY, "title" TEXT NOT NULL)`);
    await allow(3);
  });
  afterEach(async () => await driver.close());

  test("tells what its disk has free and what it takes itself", async () => {
    const database = driver.database as SqliteDatabase;
    const told = await database.searchFile.disk();
    expect(told?.held).toBeGreaterThanOrEqual(Bun.file(database.config.filePath).size);
    expect(told?.free).toBeGreaterThan(0);
    expect(told?.spare).toBe(0);
    await allow(100);
    await insert(100_000);
    await connection().execute(`DELETE FROM "probe"`);
    expect((await database.searchFile.disk())?.spare).toBeGreaterThan(90_000);
  });

  test.each([
    ["zeros", { blocks: 0, bavail: 0, bsize: 4096 }, false],
    ["less than the file takes", { blocks: 10, bavail: 10, bsize: 4096 }, false],
    ["more free than there is", { blocks: 1_000_000, bavail: 2_000_000, bsize: 4096 }, false],
    ["that nothing is free", { blocks: 1_000_000, bavail: 0, bsize: 4096 }, true],
  ])("a disk that answers %s", (_, answer, isBelieved) => {
    expect(SqliteDisk.isSound(answer, 65_536)).toBe(isBelieved);
  });

  test("answers a write as one that was not saved, still reads, and saves again once there is room", async () => {
    expect(await refusalOf(insert(100_000))).toBe("databaseUnwritable");
    expect(await stored()).toEqual([]);
    await allow(100);
    await insert(100_000);
    expect(await stored()).toEqual([100_000]);
  });

  test("answers a write that first waited for another process's lock in the same way", async () => {
    const { config } = driver.database as SqliteDatabase;
    const lockFor = async (ms: number, filePath: string) => {
      const other = new Database(filePath);
      other.run("BEGIN IMMEDIATE");
      await Bun.sleep(ms);
      other.run("COMMIT");
      other.close();
    };
    const held = lockFor(50, config.filePath);
    expect(await refusalOf(insert(100_000))).toBe("databaseUnwritable");
    await held;

    const solidPath = path.join(await mkdtemp(path.join(tmpdir(), "akan-full-")), "solid.db");
    const solid = await SolidDatabase.open(getSolidConfig({ solid: { filePath: solidPath } }), [
      `CREATE TABLE "probe" ("title" TEXT NOT NULL)`,
    ]);
    await solid.write((db) => db.query("PRAGMA max_page_count = 4").all());
    const heldToo = lockFor(50, solidPath);
    const keep = solid.write((db) => db.query(`INSERT INTO "probe" VALUES (?)`).run("x".repeat(100_000)));
    expect(await refusalOf(keep)).toBe("databaseUnwritable");
    await heldToo;
    await solid.close();
  });

  test("stores nothing of a transaction it failed in, though the work went on after the failure", async () => {
    let rest: unknown;
    const failure = await refusalOf(
      driver.database.transaction(async () => {
        const held = connection();
        await insert(11);
        await refusalOf(insert(100_000));
        rest = await refusalOf(insert(12));
        await refusalOf(held.prepare(`INSERT INTO "probe" ("title") VALUES (?)`).run("held"));
      }),
    );
    expect([failure, rest]).toEqual(["databaseUnwritable", "databaseUnwritable"]);
    expect(await stored()).toEqual([]);
    await insert(13);
    expect(await stored()).toEqual([13]);
  });
});

describe("a stop on a disk so full that the log does not fit into the file", () => {
  let filePath: string;
  let warned: string[];
  let spies: { mockRestore: () => void }[];
  let opened: Set<Database>;

  beforeEach(async () => {
    filePath = path.join(await mkdtemp(path.join(tmpdir(), "akan-full-")), "app.db");
    warned = [];
    opened = new Set();
    const { run, query } = Database.prototype;
    const refuse = (db: Database, sql: string) => {
      opened.add(db);
      if (sql.startsWith("PRAGMA wal_checkpoint"))
        throw Object.assign(new Error("database or disk is full"), { code: "SQLITE_FULL" });
    };
    spies = [
      spyOn(Database.prototype, "run").mockImplementation(function (this: Database, ...args: Parameters<typeof run>) {
        refuse(this, args[0]);
        return run.apply(this, args);
      } as typeof run),
      spyOn(Database.prototype, "query").mockImplementation(function (this: Database, sql: string) {
        refuse(this, sql);
        return query.call(this, sql);
      } as typeof query),
      spyOn(Logger.prototype, "warn").mockImplementation((text: string) => void warned.push(text)),
    ];
  });
  afterEach(() => {
    for (const spy of spies) spy.mockRestore();
  });

  const stopped = {
    database: async () => {
      const driver = await ConformanceEnv.openSqlDriver("sqlite", { sqlite: { filePath } });
      await driver.database.getConnection().execute(`CREATE TABLE "probe" ("title" TEXT NOT NULL)`);
      await driver.database.getConnection().execute(`INSERT INTO "probe" VALUES ('saved')`);
      await driver.close();
    },
    "cache and queue file": async () => {
      const file = await SolidDatabase.open(getSolidConfig({ solid: { filePath } }), [
        `CREATE TABLE "probe" ("title" TEXT NOT NULL)`,
      ]);
      await file.write((db) => db.query(`INSERT INTO "probe" VALUES ('saved')`).run());
      await file.close();
    },
  };

  test.each(Object.entries(stopped))("closes the %s, loses nothing and says so in one line", async (_, stop) => {
    await stop();
    expect(opened.size).toBeGreaterThan(0);
    for (const db of opened) expect(() => db.query("SELECT 1").get()).toThrow(/closed/);
    expect(warned).toEqual([expect.stringMatching(/app\.db-wal.+ next start .+disk is full/)]);
    for (const spy of spies.splice(0)) spy.mockRestore();
    const next = new Database(filePath);
    expect(next.query(`SELECT "title" FROM "probe"`).all()).toEqual([{ title: "saved" }]);
    next.close();
  });
});
