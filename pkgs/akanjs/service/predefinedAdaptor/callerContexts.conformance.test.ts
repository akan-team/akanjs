import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { ConformanceEnv, type SqlDriver, type SqlDriverKind } from "../../test/conformance";
import { until } from "../../test/until";
import { AgentMeter } from "../agentMeter";
import { Scheduler } from "./schedule.adaptor";

const describeDriver = (kind: SqlDriverKind) => {
  describe(`what a transaction that is undone had started (${kind})`, () => {
    let driver: SqlDriver;
    beforeEach(async () => {
      driver = await ConformanceEnv.openSqlDriver(kind);
      await driver.database.getConnection().execute(`CREATE TABLE "probe" ("title" TEXT NOT NULL)`);
    });
    afterEach(async () => {
      AgentMeter.use({ usage: null });
      await driver.close();
    });

    const insert = async (title: string) =>
      await driver.database.getConnection().prepare(`INSERT INTO "probe" ("title") VALUES (?)`).run(title);
    const stored = async () =>
      (await driver.database.getConnection().prepare(`SELECT "title" FROM "probe"`).all<{ title: string }>()).map(
        ({ title }) => title,
      );
    const undone = async (work: () => Promise<unknown>) =>
      await expect(
        driver.database.transaction(async () => {
          await work();
          throw new Error("the card was refused");
        }),
      ).rejects.toThrow("the card was refused");

    test.each(["registerInterval", "registerTimeout"] as const)("%s of the scheduler goes on storing", async (what) => {
      const scheduler = new Scheduler();
      const cache = { acquireLease: async () => true, releaseLease: async () => true };
      Object.assign(scheduler, { cache });
      const ended: string[] = [];
      const job = async () => {
        await insert("a run").then(
          () => ended.push("stored"),
          (error: unknown) => ended.push(String(error)),
        );
      };
      await undone(async () => scheduler[what]("job", 20, job));
      await until(() => ended.length > 0);
      scheduler.unregisterInterval("job");
      await scheduler.onDestroy();
      expect(ended[0]).toBe("stored");
    });

    test("the bill of a turn that failed is stored by a hook that takes a while", async () => {
      const ended: string[] = [];
      AgentMeter.use({
        usage: async ({ outcome }) => {
          await Bun.sleep(10);
          await insert(`${outcome} bill`).then(
            () => ended.push("stored"),
            (error: unknown) => ended.push(String(error)),
          );
        },
      });
      const chat = driver.database.transaction(async () => {
        await AgentMeter.run({ id: "caller" }, async () => {
          throw new Error("the provider is away");
        });
      });
      await expect(chat).rejects.toThrow("the provider is away");
      await until(() => ended.length > 0);
      expect({ ended, stored: await stored() }).toEqual({ ended: ["stored"], stored: ["failed bill"] });
    });

    test("the bill of a turn that was answered is stored by a hook that takes a while", async () => {
      const ended: string[] = [];
      AgentMeter.use({
        usage: async ({ outcome }) => {
          await Bun.sleep(10);
          await insert(`${outcome} bill`).then(
            () => ended.push("stored"),
            (error: unknown) => ended.push(String(error)),
          );
        },
      });
      await undone(async () => await AgentMeter.run({ id: "caller" }, async () => null));
      await until(() => ended.length > 0);
      expect({ ended, stored: await stored() }).toEqual({ ended: ["stored"], stored: ["ok bill"] });
    });
  });
};

for (const kind of ConformanceEnv.sqlDrivers("caller contexts")) describeDriver(kind);
