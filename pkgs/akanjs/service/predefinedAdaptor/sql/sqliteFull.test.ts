import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { ConformanceEnv, type SqlDriver } from "../../../test/conformance";
import { DatabaseUnavailableError } from "../../databaseUnavailableError";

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

  test("answers a write as one that was not saved, still reads, and saves again once there is room", async () => {
    expect(await refusalOf(insert(100_000))).toBe("databaseUnwritable");
    expect(await stored()).toEqual([]);
    await allow(100);
    await insert(100_000);
    expect(await stored()).toEqual([100_000]);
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
