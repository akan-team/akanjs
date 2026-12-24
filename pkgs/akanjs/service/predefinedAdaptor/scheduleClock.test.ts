import { afterEach, describe, expect, test } from "bun:test";
import { pass, useFakeClock } from "../../test/fakeClock.fixture";
import { Scheduler } from "./schedule.adaptor";

useFakeClock();

const day = 24 * 60 * 60 * 1000;
//? The fake clock itself moves 2^32 ms at most in one call.
const passFar = async (ms: number) => {
  for (let left = ms; left > 0; left -= 40 * day) await pass(Math.min(left, 40 * day));
};
const opened: Scheduler[] = [];
const createScheduler = () => {
  const leases: { key: string; ttlMs: number }[] = [];
  const cache = {
    acquireLease: async (_topic: string, key: string, _owner: string, ttlMs: number) => {
      leases.push({ key, ttlMs });
      return true;
    },
    releaseLease: async () => undefined,
  };
  const scheduler = new Scheduler();
  Object.assign(scheduler, { cache });
  opened.push(scheduler);
  return { scheduler, leases };
};

afterEach(async () => {
  for (const scheduler of opened.splice(0)) await scheduler.onDestroy();
});

describe("Scheduler past the 24.8 days a timer holds", () => {
  test("runs a monthly interval once a month, by one handle that clears it", async () => {
    const { scheduler } = createScheduler();
    let runs = 0;
    const handle = scheduler.registerInterval("bill", 30 * day, async () => void runs++);
    await passFar(30 * day - 1);
    expect(runs).toBe(0);
    await pass(1);
    expect(runs).toBe(1);
    expect(scheduler.getInterval("bill")).toBe(handle);
    await passFar(30 * day);
    expect(runs).toBe(2);
    scheduler.unregisterInterval("bill");
    await passFar(60 * day);
    expect(runs).toBe(2);
  });

  test("runs a timeout of 60 days on that day, once, and one of `Infinity` never", async () => {
    const { scheduler } = createScheduler();
    const ran: string[] = [];
    scheduler.registerTimeout("remind", 60 * day, async () => void ran.push("remind"));
    scheduler.registerTimeout("cancelled", 60 * day, async () => void ran.push("cancelled"));
    scheduler.registerTimeout("never", Number.POSITIVE_INFINITY, async () => void ran.push("never"));
    await passFar(60 * day - 1);
    expect(ran).toEqual([]);
    scheduler.unregisterTimeout("cancelled");
    await pass(1);
    expect(ran).toEqual(["remind"]);
    await passFar(120 * day);
    expect(ran).toEqual(["remind"]);
  });

  test("renews the lease of a running quarterly job a third of the quarter apart, not every millisecond", async () => {
    const { scheduler, leases } = createScheduler();
    const running = Promise.withResolvers<void>();
    scheduler.registerInterval("close", 90 * day, async () => await running.promise);
    await passFar(90 * day);
    expect(leases).toHaveLength(1);
    await pass(1_000);
    expect(leases).toHaveLength(1);
    await passFar(30 * day);
    expect(leases).toEqual(Array.from({ length: 2 }, () => ({ key: "interval:close", ttlMs: 90 * day })));
    running.resolve();
    await pass(0);
  });
});
