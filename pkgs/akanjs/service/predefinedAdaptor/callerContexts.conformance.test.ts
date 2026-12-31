import { afterEach, beforeEach, describe, expect, spyOn, test } from "bun:test";
import { Int } from "akanjs/base";
import { Logger } from "akanjs/common";
import { AppWsData } from "../../server/routing/appWsData";
import { WsCredentialRevocation } from "../../server/routing/wsCredentialRevocation";
import { buildEndpoint } from "../../signal/endpointInfo";
import { Public } from "../../signal/guards";
import { SignalContext } from "../../signal/signalContext";
import { ConformanceEnv, type SqlDriver, type SqlDriverKind } from "../../test/conformance";
import { until } from "../../test/until";
import { adapt } from "../adapt";
import { AgentMeter, type AgentTurnOutcome } from "../agentMeter";
import { CallEnd } from "../callEnd";
import { getDefaultInjectRegistry, getDefaultLiveRegistry } from "../injectInfo";
import { CacheAdaptorRole, DatabaseAdaptorRole } from "./role.adaptor";
import { Scheduler } from "./schedule.adaptor";

const describeDriver = (kind: SqlDriverKind) => {
  describe(`what a transaction that is undone had started (${kind})`, () => {
    let driver: SqlDriver;
    /** What became of the writes a test asked for, in their order. */
    let ended: string[] = [];
    beforeEach(async () => {
      ended = [];
      driver = await ConformanceEnv.openSqlDriver(kind);
      await driver.database.getConnection().execute(`CREATE TABLE "probe" ("title" TEXT NOT NULL)`);
    });
    afterEach(async () => {
      AgentMeter.use({ usage: null, quota: null });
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

    const insertTold = async (title: string) =>
      await insert(title).then(
        () => ended.push("stored"),
        (error: unknown) => ended.push(String(error)),
      );

    test.each(["registerInterval", "registerTimeout", "registerCron"] as const)(
      "%s of the scheduler goes on storing",
      async (what) => {
        const { parse } = Bun.cron;
        //? As `Bun.cron`, which runs its handler in the context it was called in, but not on whole minutes alone.
        const cron = spyOn(Bun, "cron").mockImplementation(((_: string, onTick: () => void) => {
          const timer = setInterval(onTick, 20);
          return { cron: "* * * * *", stop: () => clearInterval(timer) };
        }) as never);
        Object.assign(cron, { parse });
        const scheduler = new Scheduler();
        const cache = { acquireLease: async () => true, releaseLease: async () => true };
        Object.assign(scheduler, { cache });
        const job = async () => void (await insertTold("a run"));
        await undone(async () =>
          what === "registerCron" ? scheduler[what]("job", "* * * * *", job) : scheduler[what]("job", 20, job),
        );
        await until(() => ended.length > 0);
        await scheduler.onDestroy();
        cron.mockRestore();
        expect(ended[0]).toBe("stored");
      },
    );

    const failing = async () => {
      throw new Error("the provider is away");
    };
    const billedBy = (hook: (title: string) => Promise<unknown>, afterMs = 0) => {
      AgentMeter.use({
        usage: async ({ outcome }) => {
          if (afterMs) await Bun.sleep(afterMs);
          await hook(`${outcome} bill`);
        },
      });
    };

    test.each([0, 10])("the bill of a turn that failed is stored by a hook that waits %d ms", async (afterMs) => {
      billedBy(insertTold, afterMs);
      const chat = driver.database.transaction(async () => await AgentMeter.run({ id: "caller" }, failing));
      await expect(chat).rejects.toThrow("the provider is away");
      await until(() => ended.length > 0);
      expect({ ended, stored: await stored() }).toEqual({ ended: ["stored"], stored: ["failed bill"] });
    });

    test.each([0, 10])("the bill of a turn that was answered is stored by a hook that waits %d ms", async (afterMs) => {
      billedBy(insertTold, afterMs);
      await undone(async () => await AgentMeter.run({ id: "caller" }, async () => null));
      await until(() => ended.length > 0);
      expect({ ended, stored: await stored() }).toEqual({ ended: ["stored"], stored: ["ok bill"] });
    });

    test("the bill of a turn whose caller left asks for no end of that call", async () => {
      const leaving = new AbortController();
      const asked: unknown[] = [];
      billedBy(async () => asked.push(CallEnd.signal()?.aborted));
      const turn = CallEnd.within(
        () => leaving.signal,
        () =>
          AgentMeter.run({ id: "caller" }, async () => leaving.abort() as never, { signal: leaving.signal }).catch(
            () => undefined,
          ),
      );
      await turn;
      await until(() => asked.length > 0);
      expect(asked).toEqual([undefined]);
    });

    test("a second turn of one transaction finds the bill of the first, and does not wait for it", async () => {
      const seen: number[] = [];
      AgentMeter.use({
        usage: async ({ outcome }) => {
          await Bun.sleep(5);
          await insert(`${outcome} bill`);
        },
        quota: async () => {
          seen.push((await stored()).length);
          return true;
        },
      });
      const turn = async (outcome: AgentTurnOutcome) =>
        await AgentMeter.run({ id: "caller" }, outcome === "ok" ? async () => null : failing).catch(() => undefined);
      await driver.database.transaction(async () => {
        await turn("ok");
        await turn("failed");
        await turn("ok");
      });
      expect(seen).toEqual([0, 1, 2]);
      await until(async () => (await stored()).length === 3);
    });

    test("a bill of several writes in a transaction of its own is stored whole, or not at all", async () => {
      const isHalf = Promise.withResolvers<void>();
      const isOver = Promise.withResolvers<void>();
      const bill = async (title: string) =>
        await driver.database
          .transaction(async () => {
            await insert(title);
            isHalf.resolve();
            await isOver.promise;
            await insert(`${title}, second half`);
          })
          .then(
            () => ended.push("stored"),
            (error: unknown) => ended.push((error as { code?: string }).code ?? String(error)),
          );
      billedBy(bill);
      await undone(async () => {
        await AgentMeter.run({ id: "caller" }, async () => null);
        await isHalf.promise;
      });
      isOver.resolve();
      await until(() => ended.length > 0);
      expect({ ended, stored: await stored() }).toEqual({ ended: ["transactionUndone"], stored: [] });

      billedBy(bill, 10);
      await undone(async () => await AgentMeter.run({ id: "caller" }, async () => null));
      await until(() => ended.length > 1);
      expect(await stored()).toEqual(["ok bill", "ok bill, second half"]);
    });

    test("a bill that had begun in the transaction is not stored half once that is undone", async () => {
      const isHalf = Promise.withResolvers<void>();
      const isOver = Promise.withResolvers<void>();
      const error = spyOn(Logger.prototype, "error").mockImplementation(() => undefined);
      billedBy(async (title) => {
        await insert(title);
        isHalf.resolve();
        await isOver.promise;
        await insertTold(`${title}, second half`);
      });
      await undone(async () => {
        await AgentMeter.run({ id: "caller" }, async () => null);
        await isHalf.promise;
      });
      isOver.resolve();
      await until(() => ended.length > 0);
      error.mockRestore();
      expect(ended[0]).toContain("Not stored, as the transaction it was started in was undone");
      expect(await stored()).toEqual([]);
    });

    test("what a bill's own transaction left running is undone with it", async () => {
      const refused = async (title: string) =>
        await driver.database.transaction(async () => {
          void Bun.sleep(5).then(async () => await insertTold(title));
          throw new Error("the ledger is closed");
        });
      const error = spyOn(Logger.prototype, "error").mockImplementation(() => undefined);
      billedBy(refused);
      await AgentMeter.run({ id: "caller" }, async () => null);
      await until(() => ended.length > 0);
      expect(error.mock.calls.map(([line]) => line)).toEqual(["agent usage hook failed: the ledger is closed"]);
      error.mockRestore();
      expect(ended[0]).toContain("Not stored, as the transaction it was started in was undone");
      expect(await stored()).toEqual([]);
    });

    test("the rooms it had checked again are kept where they still stand", async () => {
      const token = `header.${Buffer.from(JSON.stringify({ sid: "s-1" })).toString("base64url")}.signature`;
      const headers = { authorization: `Bearer ${token}` };
      const frames: string[] = [];
      const ws = {
        data: AppWsData.fromRequest(new Request("http://localhost/api/ws", { headers })),
        send: (frame: string) => frames.push(frame),
      } as unknown as Bun.ServerWebSocket<unknown>;
      let looks = 0;
      WsCredentialRevocation.track(ws, async () => {
        await Bun.sleep(10);
        const isMember = await stored().then(
          () => true,
          () => false,
        );
        looks++;
        return isMember ? [] : ["team"];
      });
      await undone(async () => WsCredentialRevocation.recheckRooms({ sid: ["s-1"] }));
      await until(() => looks > 0);
      WsCredentialRevocation.untrack(ws);
      expect(frames).toEqual([]);
    });

    test("what a cached endpoint answers in it reaches no other caller", async () => {
      const opened = await ConformanceEnv.openCache("solid");
      const adaptor = new (adapt("callerContextsTest"))();
      const endpointInfo = buildEndpoint
        .query(Int, { guards: [Public], cache: 60_000 })
        .exec(async () => (await stored()).length);
      const ask = async () => {
        const registry = getDefaultInjectRegistry();
        registry.adaptor.set(CacheAdaptorRole as never, opened.cache as never);
        registry.adaptor.set(DatabaseAdaptorRole as never, driver.database as never);
        const request = { url: "http://localhost/rows", headers: new Headers(), params: {} };
        const live = getDefaultLiveRegistry();
        const option = { endpointInfo, adaptor, registry, env: {} as never, live, middleware: new Map() };
        const context = new SignalContext("rows", request as unknown as Bun.BunRequest, option);
        await context.init();
        return await ((await context.exec()) as Response).json();
      };
      const inside: unknown[] = [];
      await undone(async () => {
        await insert("a row");
        inside.push(await ask());
      });
      const after = await ask();
      await opened.close();
      expect({ inside, after }).toEqual({ inside: [1], after: 0 });
    });
  });
};

for (const kind of ConformanceEnv.sqlDrivers("caller contexts")) describeDriver(kind);
