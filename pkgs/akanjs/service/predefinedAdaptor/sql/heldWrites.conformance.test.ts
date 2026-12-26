import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { ConformanceEnv, type SqlDriver } from "../../../test/conformance";
import type { DatabaseAdaptor } from "./types";

const describeDriver = (kind: "postgres") => {
  describe(`writes a transaction holds back (${kind})`, () => {
    let driver: SqlDriver;
    beforeAll(async () => {
      driver = await ConformanceEnv.openSqlDriver(kind);
      await driver.database.getConnection().execute(`CREATE TABLE "held" ("id" INTEGER PRIMARY KEY, "by" TEXT)`);
    });
    afterAll(async () => await driver.close());

    const connection = () => driver.database.getConnection();
    const add = async (id: number, by: string) =>
      await connection().prepare(`INSERT INTO "held" ("id", "by") VALUES (?, ?)`).run(id, by);
    const idsOf = async () =>
      (await connection().prepare(`SELECT "id" FROM "held" ORDER BY "id"`).all<{ id: number }>()).map(({ id }) => id);
    const holdWrite = (write: () => Promise<void>) => {
      const database: DatabaseAdaptor = driver.database;
      if (!database.holdWrite) throw new Error("this adaptor holds no write");
      return database.holdWrite(write);
    };

    test("are done before the next statement of it, whoever asks, and once", async () => {
      await driver.database.transaction(async () => {
        const key = driver.database.transactionKey?.();
        const done: string[] = [];
        for (const id of [1, 2])
          holdWrite(async () => {
            expect(driver.database.transactionKey?.()).toBe(key);
            await add(id, "held");
            done.push(`held ${id}`);
          });
        await Bun.sleep(5);
        expect(done).toEqual([]);
        expect(await Promise.all([idsOf(), idsOf()])).toEqual([
          [1, 2],
          [1, 2],
        ]);
        const send = holdWrite(async () => {
          await add(3, "held again");
          done.push("held 3");
        });
        await send();
        await send();
        expect(done).toEqual(["held 1", "held 2", "held 3"]);
      });
      expect(await idsOf()).toEqual([1, 2, 3]);
    });

    test("a refused one refuses all that is asked after it, and nothing of the transaction stays", async () => {
      const before = await idsOf();
      const refusals: string[] = [];
      const refused = driver.database.transaction(async () => {
        await add(10, "first");
        const taken = holdWrite(async () => {
          throw new Error("no such value");
        });
        const behind = holdWrite(async () => void (await add(11, "behind it")));
        for (const ask of [idsOf, taken, behind, idsOf])
          await ask().catch((error: Error) => void refusals.push(error.message));
        await add(12, "after it");
      });
      await expect(refused).rejects.toThrow("no such value");
      expect(refusals).toEqual(Array.from({ length: 4 }, () => "no such value"));
      expect(await idsOf()).toEqual(before);
    });

    test("one nobody asked for is left out with the transaction, and does not reach the next", async () => {
      const before = await idsOf();
      await driver.database.transaction(async () => {
        await add(20, "first");
        holdWrite(async () => void (await add(21, "never")));
      });
      await driver.database.transaction(async () => {
        expect(await idsOf()).toEqual([...before, 20]);
      });
    });

    test("what one leaves for after the commit runs then, in its place", async () => {
      const done: string[] = [];
      await driver.database.transaction(async () => {
        await holdWrite(async () => {
          await driver.database.afterCommit(() => void done.push("second"));
          await driver.database.afterCommit(() => void done.push("first"), { first: true });
        })();
        expect(done).toEqual([]);
      });
      expect(done).toEqual(["first", "second"]);
    });

    test("outside a transaction it is done when its function is called", async () => {
      const send = holdWrite(async () => void (await add(30, "alone")));
      expect(await idsOf()).not.toContain(30);
      await send();
      expect(await idsOf()).toContain(30);
    });
  });
};

for (const kind of ConformanceEnv.sqlDrivers("held writes")) if (kind === "postgres") describeDriver(kind);
