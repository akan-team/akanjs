import { afterEach, describe, expect, spyOn, test } from "bun:test";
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
  const warnings: string[] = [];
  const logger = { warn: (line: string) => warnings.push(line), debug: () => undefined, error: () => undefined };
  const scheduler = new Scheduler();
  Object.assign(scheduler, { cache, logger });
  opened.push(scheduler);
  return { scheduler, leases, warnings };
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

describe("a run that lasts past its next tick", () => {
  const minute = 60_000;

  test("is told of once for a cron, whose later ticks Bun plans only once it ends", async () => {
    const ticks: (() => Promise<void>)[] = [];
    const cron = spyOn(Bun, "cron").mockImplementation(((expression: string, tick: () => Promise<void>) => {
      ticks.push(tick);
      return { cron: expression, stop: () => undefined };
    }) as unknown as typeof Bun.cron);
    try {
      const { scheduler, warnings } = createScheduler();
      let running = Promise.withResolvers<void>();
      scheduler.registerCron("settle", "*/5 * * * *", async () => await running.promise);
      await pass(5 * minute - (Date.now() % (5 * minute)));

      const quick = ticks[0]?.();
      await pass(4 * minute);
      running.resolve();
      await quick;
      await pass(6 * minute);
      expect(warnings).toEqual([]);

      running = Promise.withResolvers<void>();
      const hung = ticks[0]?.();
      await pass(4 * minute + 59_000);
      expect(warnings).toEqual([]);
      await pass(30 * minute);
      expect(warnings).toEqual([expect.stringContaining("Schedule settle is still running past its next tick")]);
      running.resolve();
      await hung;
    } finally {
      cron.mockRestore();
    }
  });

  test("is told of once for an interval, and again for the next run that does", async () => {
    const { scheduler, warnings } = createScheduler();
    let running = Promise.withResolvers<void>();
    scheduler.registerInterval("poll", 1_000, async () => await running.promise);
    await pass(10_000);
    expect(warnings).toEqual([expect.stringContaining("Schedule interval poll is still running past its next tick")]);
    const first = running;
    running = Promise.withResolvers<void>();
    first.resolve();
    await pass(5_000);
    expect(warnings).toHaveLength(2);
    running.resolve();
  });
});

describe("the lease of a quick interval", () => {
  const openLease = () => {
    let lease: { owner: string; endsAt: number } | null = null;
    /** What one server sees of the cache they share; it asks for nothing while its process stands `still`. */
    const cacheOf = (still: () => Promise<void> = async () => undefined) => ({
      acquireLease: async (_topic: string, _key: string, owner: string, ttlMs: number) => {
        await still();
        if (lease && lease.owner !== owner && lease.endsAt > Date.now()) return false;
        lease = { owner, endsAt: Date.now() + ttlMs };
        return true;
      },
      releaseLease: async () => undefined,
    });
    return { cacheOf, take: (owner: string | null) => (lease = owner ? { owner, endsAt: Infinity } : null) };
  };

  test("lasts while its server stands still for three seconds, so no other runs the job too", async () => {
    const { cacheOf } = openLease();
    let still = Promise.resolve();
    let running = 0;
    let overlap = 0;
    const runs: string[] = [];
    const [first, second] = [createScheduler(), createScheduler()];
    Object.assign(first.scheduler, { cache: cacheOf(() => still) });
    Object.assign(second.scheduler, { cache: cacheOf() });
    for (const [name, { scheduler }] of Object.entries({ first, second }))
      scheduler.registerInterval("poll", 100, async () => {
        runs.push(name);
        running += 1;
        overlap = Math.max(overlap, running);
        await Bun.sleep(12_000);
        running -= 1;
      });
    await pass(150);
    expect(runs).toEqual(["first"]);
    const goesOn = Promise.withResolvers<void>();
    still = goesOn.promise;
    await pass(3_000);
    goesOn.resolve();
    await pass(20_000);
    expect(overlap).toBe(1);
    expect(runs.length).toBeGreaterThanOrEqual(2);
    expect([...first.warnings, ...second.warnings].filter((line) => line.includes("another instance"))).toEqual([]);
  });

  test("ends with the period once the job is done, so another server takes over at the next one", async () => {
    const { cacheOf } = openLease();
    const runs: [name: string, at: number][] = [];
    const startedAt = Date.now();
    const [first, second] = [createScheduler(), createScheduler()];
    for (const [name, { scheduler }] of Object.entries({ first, second })) {
      Object.assign(scheduler, { cache: cacheOf() });
      scheduler.registerInterval("poll", 100, async () => {
        runs.push([name, Date.now() - startedAt]);
        await Bun.sleep(runs.length === 2 ? 130 : 30);
      });
    }
    await pass(450);
    expect(runs).toEqual([
      ["first", 100],
      ["first", 200],
      ["first", 400],
    ]);
    await first.scheduler.onDestroy();
    await pass(100);
    expect(runs.at(-1)).toEqual(["second", 500]);
  });

  test("is taken again after it lapsed while nobody else has it, and says once that another server has it", async () => {
    const { cacheOf, take } = openLease();
    const { scheduler, warnings } = createScheduler();
    Object.assign(scheduler, { cache: cacheOf() });
    const running = Promise.withResolvers<void>();
    const lost = () => warnings.filter((line) => line.includes("interval:poll runs on another instance too"));
    scheduler.registerInterval("poll", 100, async () => await running.promise);
    await pass(100);
    take(null);
    await pass(2_000);
    expect(lost()).toEqual([]);
    take("another server");
    await pass(10_000);
    expect(lost()).toHaveLength(1);
    running.resolve();
    await pass(0);
  });
});
