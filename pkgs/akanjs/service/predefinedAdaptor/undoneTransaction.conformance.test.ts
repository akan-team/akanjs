import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { ConformanceEnv, type SqlDriver, type SqlDriverKind } from "../../test/conformance";
import { until } from "../../test/until";
import type { AkanJob } from "../ipcTypes";
import { newBackend, openQueue } from "./queue.conformance.fixture";

const describeDriver = (kind: SqlDriverKind) => {
  describe(`what goes on after a transaction was undone (${kind})`, () => {
    let driver: SqlDriver;
    let stops: (() => Promise<unknown>)[] = [];

    beforeEach(async () => {
      driver = await ConformanceEnv.openSqlDriver(kind);
      await driver.database.getConnection().execute(`CREATE TABLE "probe" ("title" TEXT NOT NULL)`);
    });
    afterEach(async () => {
      for (const stop of stops.reverse()) await stop();
      stops = [];
      await driver.close();
    });

    const insert = async (title: string) =>
      await driver.database.getConnection().prepare(`INSERT INTO "probe" ("title") VALUES (?)`).run(title);
    const stored = async () =>
      (await driver.database.getConnection().prepare(`SELECT "title" FROM "probe"`).all<{ title: string }>())
        .map(({ title }) => title)
        .sort();

    test("jobs run and store, the one it queued and those others queue meanwhile", async () => {
      const { location, remove } = await newBackend("solid");
      const { queue, close } = await openQueue("solid", location);
      stops.push(remove, close);
      const ended: string[] = [];
      const send = async (job: AkanJob) => {
        await Bun.sleep(20);
        await insert(`mail to ${(job.data as string[])[0]}`);
        ended.push("sent");
      };
      queue.registerProcessWorker("mail", send, { onFailed: (_job, error) => void ended.push(String(error)) });
      await Bun.sleep(50);
      const refused = new Error("the card was refused");
      const payment = driver.database.transaction(async () => {
        await insert("order");
        await queue.registerProcessQueue("mail", ["the one refused"]);
        throw refused;
      });
      await expect(payment).rejects.toBe(refused);
      for (const customer of ["another", "a third"]) await queue.registerProcessQueue("mail", [customer]);
      await until(() => ended.length === 3);
      expect(ended).toEqual(["sent", "sent", "sent"]);
      expect(await stored()).toEqual(["mail to a third", "mail to another", "mail to the one refused"]);
    });

    if (kind === "postgres")
      test("work still under way is refused after a commit that Postgres turned down for a failure the app caught", async () => {
        let late: Promise<unknown> = Promise.resolve();
        const work = driver.database.transaction(async () => {
          late = Bun.sleep(50).then(async () => await insert("late"));
          late.catch(() => undefined);
          await insert("order");
          await driver.database
            .getConnection()
            .execute(`SELECT 1 FROM "no_such_table"`)
            .catch(() => undefined);
        });
        await expect(work).rejects.toThrow(/no_such_table/);
        await expect(late).rejects.toThrow(/no_such_table/);
        expect(await stored()).toEqual([]);
      });
  });
};

for (const kind of ConformanceEnv.sqlDrivers("undone transaction")) describeDriver(kind);
