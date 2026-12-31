import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { AsyncLocalStorage } from "node:async_hooks";
import { DataLoader } from "akanjs/document";
import { ErrorReporting } from "../../signal/errorReporting";
import { ConformanceEnv, type SqlDriver, type SqlDriverKind } from "../../test/conformance";
import { until } from "../../test/until";
import { AgentMeter } from "../agentMeter";
import type { AkanJob } from "../ipcTypes";
import type { LlmUsage } from "./llm.adaptor";
import { LlmSpend } from "./llmSpend";
import { newBackend, openQueue, type QueueKind } from "./queue.conformance.fixture";

const hasRedis = ConformanceEnv.has("undone transaction", "redis");
const queueKinds: QueueKind[] = ["solid", ...(hasRedis ? (["bull"] as const) : [])];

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

    test.each(queueKinds)(
      "jobs of %s run and store, the one it queued and those others queue meanwhile",
      async (queueKind) => {
        const { location, remove } = await newBackend(queueKind);
        const { queue, close } = await openQueue(queueKind, location);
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
      },
    );

    test("reads that callers share give nobody what another one's transaction refused or never stored", async () => {
      const count = `SELECT count(*) AS "rows" FROM "probe" WHERE "title" = ?`;
      const batches: string[][] = [];
      const loader = new DataLoader<string, number>(
        async (titles) => {
          batches.push([...titles]);
          const connection = driver.database.getConnection();
          return await Promise.all(
            titles.map(async (title) => Number((await connection.prepare(count).get<{ rows: number }>(title))?.rows)),
          );
        },
        { cache: 60_000, scopeFn: () => driver.database.transactionKey() },
      );
      const elsewhere = AsyncLocalStorage.snapshot();
      let late: Promise<unknown> = Promise.resolve();
      let another: Promise<unknown> = Promise.resolve();
      const work = driver.database.transaction(async () => {
        await insert("order");
        expect(await Promise.all([loader.load("order"), elsewhere(() => loader.load("order"))])).toEqual([1, 0]);
        late = Bun.sleep(20).then(async () => {
          another = elsewhere(() => loader.load("mail"));
          return await loader.load("mail");
        });
        late.catch(() => undefined);
        throw new Error("the card was refused");
      });
      await expect(work).rejects.toThrow("the card was refused");
      await expect(late).rejects.toMatchObject({ code: "transactionUndone" });
      expect(await another).toBe(0);
      expect(await loader.load("order")).toBe(0);
      expect(batches).toEqual([["order"], ["order"], ["mail"]]);
    });

    test("the reporter of what failed in it stores its report", async () => {
      ErrorReporting.use(async ({ message }) => void (await insert(`report of ${message}`)));
      stops.push(async () => ErrorReporting.use(null));
      const refused = new Error("the card was refused");
      let reported: Promise<void> = Promise.resolve();
      const payment = driver.database.transaction(async () => {
        await insert("order");
        reported = Bun.sleep(20).then(() => ErrorReporting.report(new Error("a late timer"), { source: "process" }));
        throw refused;
      });
      await expect(payment).rejects.toBe(refused);
      await reported;
      await ErrorReporting.flush();
      expect(await stored()).toEqual(["report of a late timer"]);
    });

    test("a turn of an agent that its caller left is billed once its provider has counted it", async () => {
      AgentMeter.use({ usage: async ({ usage }) => void (await insert(`${usage.outputTokens} tokens`)) });
      stops.push(async () => AgentMeter.use({ usage: null }));
      const provider = Promise.withResolvers<{ usage: LlmUsage }>();
      const caller = new AbortController();
      const turn = async () => await LlmSpend.outlast(provider.promise, caller.signal, (answer) => answer);
      const chat = driver.database.transaction(async () => {
        await insert("question");
        await AgentMeter.run({ id: "caller" }, turn, { signal: caller.signal });
      });
      await Bun.sleep(20);
      caller.abort();
      await expect(chat).rejects.toThrow();
      provider.resolve({ usage: { inputTokens: 10, outputTokens: 7, cachedTokens: 0 } });
      await until(async () => (await stored()).length > 0);
      expect(await stored()).toEqual(["7 tokens"]);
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
