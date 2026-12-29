import { afterEach, beforeEach, describe, expect, spyOn, test } from "bun:test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { AkanError, Int } from "akanjs/base";
import { Logger, type LogRecord } from "akanjs/common";
import type { ServiceModel } from "akanjs/service";
import { Exception, internal } from "akanjs/signal";
import { Scheduler } from "../../service/predefinedAdaptor/schedule.adaptor";
import { SolidQueue } from "../../service/predefinedAdaptor/solidQueue.adaptor";
import { getSolidConfig } from "../../service/predefinedAdaptor/solidSqlite";
import { type ErrorReportContext, ErrorReporting } from "../../signal/errorReporting";
import type { Internal, InternalCls } from "../../signal/internal";
import { TestFolders } from "../../test/testFolders";
import { until } from "../../test/until";
import { SignalResolver } from "./signal.resolver";

const model = { srv: { refName: "shop" }, srvMap: {} } as unknown as ServiceModel;
const forever = async () => await new Promise<void>(() => undefined);

const records: LogRecord[] = [];
const reports: { error: Error; context: ErrorReportContext }[] = [];
const ticks = new Map<string, () => Promise<void>>();
const closing: (() => Promise<void> | void)[] = [];
const linesOf = (name: string) => records.filter((record) => record.message.includes(name));

beforeEach(() => {
  closing.push(Logger.addSink((entry) => void records.push(entry.record)));
  ErrorReporting.use((error, context) => void reports.push({ error, context }));
  const cron = spyOn(Bun, "cron").mockImplementation(((expression: string, tick: () => Promise<void>) => {
    ticks.set(expression, tick);
    return { cron: expression, stop: () => undefined };
  }) as unknown as typeof Bun.cron);
  closing.push(() => cron.mockRestore());
});
afterEach(async () => {
  for (const close of closing.splice(0).reverse()) await close();
  await ErrorReporting.flush();
  ErrorReporting.use(null);
  for (const list of [records, reports]) list.length = 0;
  ticks.clear();
});

const start = async (ShopInternal: InternalCls) => {
  const held = new Map<string, string>();
  const cache = {
    acquireLease: async (_topic: string, key: string, owner: string) => {
      if ((held.get(key) ?? owner) !== owner) return false;
      held.set(key, owner);
      return true;
    },
    releaseLease: async (_topic: string, key: string) => void held.delete(key),
  };
  const folder = mkdtempSync(path.join(tmpdir(), "akan-job-runs-"));
  const schedule = Object.assign(new Scheduler(), { cache });
  const queue = Object.assign(new SolidQueue(), {
    config: getSolidConfig({ solid: { filePath: path.join(folder, "solid.db"), queuePollIntervalMs: 20 } }),
    queueName: "shop",
    workerId: "worker",
  });
  await queue.onInit();
  closing.push(async () => {
    await schedule.onDestroy();
    await queue.onDestroy();
    TestFolders.removeNow(folder);
  });
  const instance = Object.assign(new (ShopInternal as unknown as new () => Internal)(), { schedule, queue });
  SignalResolver.resolveSchedule(ShopInternal, instance as unknown as Internal, "all");
  return { schedule, queue, held };
};

describe("a job past its `timeout`", () => {
  test("a cron's run fails, its lease is let go, and the next tick runs", async () => {
    let runs = 0;
    const { held } = await start(
      class extends internal(model, ({ cron }) => ({
        settle: cron("* * * * *", { timeout: 20 }).exec(async () => {
          runs += 1;
          if (runs === 1) await forever();
        }),
      })) {} as unknown as InternalCls,
    );
    await ticks.get("* * * * *")?.();
    await ErrorReporting.flush();
    expect(held.has("cron:settle")).toBe(false);
    const [line] = linesOf("Schedule settle error");
    expect(line?.level).toBe("error");
    expect(line?.message).toContain("settle ran past its timeout of 20 ms");
    expect(reports.map(({ error, context }) => [AkanError.is(error, "jobTimeout"), context.endpoint])).toEqual([
      [true, "internal:settle"],
    ]);
  });

  test("an interval runs again, and what the run left behind throws is told under its trace id", async () => {
    let runs = 0;
    await start(
      class extends internal(model, ({ interval }) => ({
        poll: interval(30, { timeout: 20 }).exec(async () => {
          runs += 1;
          if (runs > 1) return;
          await until(() => linesOf("poll ran past its timeout").length > 0, 5_000, 5);
          throw new TypeError("the row was not written");
        }),
      })) {} as unknown as InternalCls,
    );
    await until(() => runs > 1 && linesOf("the row was not written").length > 0, 5_000, 5);
    await ErrorReporting.flush();
    const [late] = linesOf("the row was not written");
    expect(late).toMatchObject({ level: "error", attrs: { type: "TypeError", stack: expect.any(String) } });
    expect(late?.message).toMatch(/^Error internal-poll, \d+ms after its timeout: /);
    expect(late?.traceId).toMatch(/^[0-9a-f]{32}$/);
    expect(reports.map(({ error, context }) => [error.message, context.traceId])).toEqual([
      [expect.stringContaining("poll ran past its timeout"), late?.traceId ?? ""],
      ["the row was not written", late?.traceId ?? ""],
    ]);
  });

  test("a queue job fails, `onFailed` is told, and the jobs behind it run", async () => {
    const done: number[] = [];
    const failed: unknown[] = [];
    const { queue } = await start(
      class extends internal(model, ({ process }) => ({
        ship: process(Boolean, { timeout: 30, onFailed: (_job, error) => void failed.push(error) })
          .msg("order", Int)
          .exec(async (order) => {
            if (order === 0) await forever();
            done.push(order);
            return true;
          }),
      })) {} as unknown as InternalCls,
    );
    for (const order of [0, 1, 2]) await queue.registerProcessQueue("ship", [order]);
    await until(() => done.length === 2, 10_000, 10);
    expect(done).toEqual([1, 2]);
    expect(failed.map((error) => AkanError.is(error, "jobTimeout"))).toEqual([true]);
  });
});

describe("a job that fails", () => {
  test("reaches the error reporter with its name, whatever kind it is, and is logged with its stack", async () => {
    const { queue, schedule } = await start(
      class extends internal(model, ({ cron, interval, initialize, timeout, process }) => ({
        nightly: cron("0 0 * * *").exec(async () => Promise.reject(new TypeError("cron failed"))),
        sweep: interval(200).exec(async () => Promise.reject(new TypeError("interval failed"))),
        seed: initialize().exec(async () => Promise.reject(new TypeError("init failed"))),
        warm: timeout(5).exec(async () => Promise.reject(new Exception(409, "timeout refused"))),
        mail: process(Boolean, { onFailed: async () => Promise.reject(new TypeError("dead letter failed")) }).exec(
          async () => Promise.reject(new TypeError("job failed")),
        ),
      })) {} as unknown as InternalCls,
    );
    await schedule._runInit();
    await ticks.get("0 0 * * *")?.();
    await queue.registerProcessQueue("mail", []);
    const reported = () => Object.fromEntries(reports.map(({ error, context }) => [error.message, context.endpoint]));
    await until(() => Object.keys(reported()).length === 6, 10_000, 5).catch(() => undefined);
    expect(reported()).toEqual({
      "init failed": "internal:seed",
      "cron failed": "internal:nightly",
      "interval failed": "internal:sweep",
      "timeout refused": "internal:warm",
      "job failed": "internal:mail",
      "dead letter failed": "internal:mail",
    });
    for (const name of ["Schedule init seed", "Schedule nightly", "Schedule interval sweep", "Schedule timeout warm"])
      expect(linesOf(`${name} error`)[0]?.message).toContain("jobRuns.test.ts");
  });
});
