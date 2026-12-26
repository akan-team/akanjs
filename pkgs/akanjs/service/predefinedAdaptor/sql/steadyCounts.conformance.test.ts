import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { ConformanceEnv, type SqlDriver, type SqlDriverKind } from "../../../test/conformance";

const describeDriver = (kind: SqlDriverKind) => {
  describe(`sql steady counts (${kind})`, () => {
    const rows = 60_000;
    const sql = `SELECT count(*) AS "count", sum("n") AS "total" FROM "steady" WHERE "n" % 2 = ?`;
    let driver: SqlDriver;
    let other: SqlDriver;
    let reads = 0;

    const count = async (from = driver, rest = 0) => {
      const row = await from.database.readSteady(sql, [rest], async () => {
        reads++;
        return await from.database.getConnection().prepare(sql).get<{ count: number; total: number }>(rest);
      });
      return Number(row?.count);
    };
    const write = async (statement: string, by = driver) => {
      await by.database.getConnection().execute(statement);
    };
    beforeAll(async () => {
      driver = await ConformanceEnv.openSqlDriver(kind);
      other = await driver.sibling();
      await write(`CREATE TABLE "steady" ("n" BIGINT NOT NULL)`);
    });
    afterAll(async () => {
      await other?.close();
      await driver?.close();
    });
    beforeEach(async () => {
      await write(
        `INSERT INTO "steady" WITH RECURSIVE "s"("n") AS (SELECT 1 UNION ALL SELECT "n" + 1 FROM "s" WHERE "n" < ${rows}) SELECT "n" FROM "s"`,
      );
      for (let idx = 0; idx < 2; idx++) expect([await count(), await count(other)]).toEqual([rows / 2, rows / 2]);
      reads = 0;
    });
    afterEach(async () => {
      await write(`DELETE FROM "steady"`);
    });

    test("answers from the last count while nothing is written, each set of params from its own", async () => {
      //? A count the event loop held up looks cheap to SQLite, which keeps the answer of a costly one alone.
      for (let asked = 0, before = -1; before !== reads; asked++) {
        expect(asked).toBeLessThan(20);
        before = reads;
        await count();
      }
      reads = 0;
      expect([await count(), await count(), await count(driver, 1), await count()]).toEqual(Array(4).fill(rows / 2));
      if (kind === "postgres") expect(reads).toBe(0);
      else expect(reads).toBe(1);
    });

    test("counts again after a write of its own, and of another process", async () => {
      await write(`INSERT INTO "steady" VALUES (0)`);
      expect(await count()).toBe(rows / 2 + 1);
      await write(`UPDATE "steady" SET "n" = 1 WHERE "n" = 0`, other);
      expect(await count()).toBe(rows / 2);
      await write(`DELETE FROM "steady" WHERE "n" <= 10`, other);
      expect([await count(), await count(other)]).toEqual([rows / 2 - 5, rows / 2 - 5]);
      await write(`DROP TABLE "steady"`, other);
      await write(`CREATE TABLE "steady" ("n" BIGINT NOT NULL)`, other);
      expect(await count()).toBe(0);
    });

    test("an open transaction counts its own rows, and no one else does until it commits", async () => {
      const entered = Promise.withResolvers<void>();
      const release = Promise.withResolvers<void>();
      let inside = 0;
      const committed = driver.database.transaction(async () => {
        await write(`INSERT INTO "steady" VALUES (0), (0)`);
        inside = await count();
        entered.resolve();
        await release.promise;
      });
      await entered.promise;
      expect([inside, await count(other), await count(other)]).toEqual([rows / 2 + 2, rows / 2, rows / 2]);
      release.resolve();
      await committed;
      expect([await count(), await count(other)]).toEqual([rows / 2 + 2, rows / 2 + 2]);
    });

    test("a transaction rolled back leaves nothing counted", async () => {
      const failed = driver.database.transaction(async () => {
        await write(`INSERT INTO "steady" VALUES (0)`);
        expect(await count()).toBe(rows / 2 + 1);
        throw new Error("rollback-probe");
      });
      await expect(failed).rejects.toThrow("rollback-probe");
      expect([await count(), await count(other)]).toEqual([rows / 2, rows / 2]);
    });

    test("never answers with a count from before a commit it was asked after", async () => {
      let expected = rows / 2;
      for (let round = 0; round < 40; round++) {
        const readers = Array.from({ length: 4 }, async (_, idx) => await count(idx % 2 ? driver : other));
        await write(`INSERT INTO "steady" VALUES (0)`, round % 2 ? driver : other);
        expected++;
        const after = await Promise.all([count(), count(other)]);
        expect([round, ...after]).toEqual([round, expected, expected]);
        for (const seen of await Promise.all(readers)) expect([expected - 1, expected]).toContain(seen);
      }
    });
  });
};

for (const kind of ConformanceEnv.sqlDrivers("sql steady counts")) describeDriver(kind);
