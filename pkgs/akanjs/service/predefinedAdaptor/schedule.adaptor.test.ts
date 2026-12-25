import { describe, expect, spyOn, test } from "bun:test";
import { markFailureLogged } from "../../common/loggedFailure";
import { DatabaseUnavailableError } from "../databaseUnavailableError";
import { ServerWake } from "../serverWake";
import { Scheduler } from "./schedule.adaptor";

const createScheduler = () => {
  const warnings: string[] = [];
  const errors: string[] = [];
  const scheduler = new Scheduler();
  Object.assign(scheduler, {
    logger: { warn: (m: string) => warnings.push(m), debug: () => {}, error: (m: string) => errors.push(m) },
  });
  return { scheduler, warnings, errors };
};

describe("Scheduler failures", () => {
  test("logs a job's failure even when an earlier request line already logged the same error object", async () => {
    const { scheduler, errors } = createScheduler();
    const memoized = new Error("connect refused");
    markFailureLogged(memoized);
    scheduler.registerInit("warmup", async () => Promise.reject(memoized));
    scheduler.registerDestroy("flush", async () => Promise.reject(memoized));
    await scheduler._runInit();
    await scheduler._runDestroy();

    expect(errors).toEqual([
      expect.stringMatching(/^Schedule init warmup error: Error: connect refused\n[^]*schedule\.adaptor\.test\.ts/),
      expect.stringMatching(/^Schedule destroy flush error: Error: connect refused\n[^]*schedule\.adaptor\.test\.ts/),
    ]);
  });
});

describe("Scheduler cron", () => {
  test("registers a job, exposes it by key, and reports its expression", () => {
    const { scheduler } = createScheduler();
    const job = scheduler.registerCron("hourly", "0 * * * *", async () => {});

    expect(job.cron).toBe("0 * * * *");
    expect(scheduler.getCron("hourly")).toBe(job);

    scheduler.unregisterCron("hourly");
    expect(scheduler.getCron("hourly")).toBeUndefined();
  });

  test("rejects an invalid expression at registration rather than never firing", () => {
    const { scheduler } = createScheduler();
    expect(() => scheduler.registerCron("bad", "not a cron", async () => {})).toThrow();
    expect(() => scheduler.registerCron("seconds", "*/5 * * * * *", async () => {})).toThrow();
  });

  test("warns that lock:false cannot be honoured", () => {
    const { scheduler, warnings } = createScheduler();
    scheduler.registerCron("loose", "0 * * * *", async () => {}, { lock: false });

    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toContain("never overlaps");

    scheduler.unregisterCron("loose");
  });

  test("names the earliest tick a stopped server is started for, by each job's wake option", async () => {
    const { scheduler, warnings } = createScheduler();
    expect(await scheduler.nextWakeAt()).toBeNull();
    expect(await ServerWake.next()).toBeNull();

    scheduler.registerCron("upkeep", "* * * * *", async () => {}, { wake: false });
    expect(await scheduler.nextWakeAt()).toBeNull();

    const nextHour = Bun.cron.parse("0 * * * *", new Date())?.getTime() ?? 0;
    scheduler.registerCron("hourly", "0 * * * *", async () => {});
    expect(await scheduler.nextWakeAt()).toBe(nextHour);
    expect(await ServerWake.next()).toBe(nextHour);

    let due: Date | null = null;
    scheduler.registerCron("remind", "* * * * *", async () => {}, { wake: () => due });
    expect(await scheduler.nextWakeAt()).toBe(nextHour);
    const minute = Math.ceil(Date.now() / 60_000) * 60_000;
    due = new Date(minute + 5 * 60_000);
    expect(await scheduler.nextWakeAt()).toBe(Math.min(nextHour, minute + 5 * 60_000));
    due = new Date(minute + 5 * 60_000 + 1);
    expect(await scheduler.nextWakeAt()).toBe(Math.min(nextHour, minute + 6 * 60_000));
    due = new Date(0);
    expect(await scheduler.nextWakeAt()).toBe(Bun.cron.parse("* * * * *", new Date())?.getTime() ?? 0);

    scheduler.unregisterCron("remind");
    scheduler.registerCron("broken", "* * * * *", async () => {}, {
      wake: () => {
        throw new Error("no database");
      },
    });
    expect(await scheduler.nextWakeAt()).toBe(Bun.cron.parse("* * * * *", new Date())?.getTime() ?? 0);
    expect(warnings.at(-1)).toContain("Schedule broken could not name its next run");

    await scheduler.onDestroy();
    expect(await ServerWake.next()).toBeNull();
  });

  test("onDestroy stops every registered job", async () => {
    const { scheduler } = createScheduler();
    scheduler.registerCron("a", "0 * * * *", async () => {});
    scheduler.registerCron("b", "@daily", async () => {});
    scheduler.registerInterval("c", 60_000, async () => {});
    scheduler.registerTimeout("d", 60_000, async () => {});

    await scheduler.onDestroy();

    expect(scheduler.cronMap.size).toBe(0);
    expect(scheduler.intervalMap.size).toBe(0);
    expect(scheduler.timeoutMap.size).toBe(0);
    expect(scheduler.lockMap.size).toBe(0);
  });
});

describe("Scheduler while the cache is away", () => {
  const leasesOf = () => {
    const held = new Map<string, string>();
    const cache = {
      held,
      away: false,
      acquireLease: async (_topic: string, key: string, owner: string) => {
        if (cache.away) throw new DatabaseUnavailableError("databaseUnreachable", "away");
        if ((held.get(key) ?? owner) !== owner) return false;
        held.set(key, owner);
        return true;
      },
      releaseLease: async (_topic: string, key: string) => {
        if (cache.away) throw new DatabaseUnavailableError("databaseUnreachable", "away");
        held.delete(key);
      },
    };
    return cache;
  };

  test("a cron tick that falls into the outage runs once it is over, on one instance", async () => {
    const ticks: (() => Promise<void>)[] = [];
    const cron = spyOn(Bun, "cron").mockImplementation(((expression: string, callback: () => Promise<void>) => {
      ticks.push(callback);
      return { cron: expression, stop: () => undefined };
    }) as unknown as typeof Bun.cron);
    const parse = spyOn(Bun.cron, "parse").mockImplementation(() => new Date(Date.now() + 3_600_000));
    try {
      const cache = leasesOf();
      cache.away = true;
      let runs = 0;
      const opened = [createScheduler(), createScheduler()];
      for (const { scheduler } of opened) {
        Object.assign(scheduler, { cache });
        scheduler.registerCron("daily", "0 3 * * *", async () => {
          runs += 1;
        });
      }
      const ticking = Promise.all(ticks.map(async (tick) => await tick()));
      await Bun.sleep(100);
      expect(runs).toBe(0);
      cache.away = false;
      await ticking;
      expect(runs).toBe(1);
      expect(opened.flatMap(({ errors }) => errors)).toEqual([]);
      expect(opened[0]?.warnings).toHaveLength(1);
      for (const { scheduler } of opened) await scheduler.onDestroy();
    } finally {
      cron.mockRestore();
      parse.mockRestore();
    }
  });

  test("a run whose lease lapsed takes it again while nobody else has it", async () => {
    const cache = leasesOf();
    const { scheduler, errors, warnings } = createScheduler();
    Object.assign(scheduler, { cache });
    const seen: boolean[] = [];
    const ran = Promise.withResolvers<void>();
    scheduler.registerInterval("sync", 90, async () => {
      cache.held.clear();
      await Bun.sleep(80);
      seen.push(cache.held.has("interval:sync"));
      ran.resolve();
    });
    await ran.promise;
    await scheduler.onDestroy();
    expect(seen).toEqual([true]);
    //? On a slow machine the next turn comes while this one still runs, and says that it left itself out.
    expect(warnings.filter((line) => !/is locked, skipped$|is still running past its next tick/.test(line))).toEqual(
      [],
    );
    expect(errors).toEqual([]);
  });
});
