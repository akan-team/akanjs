import { describe, expect, test } from "bun:test";
import { markFailureLogged } from "../../common/loggedFailure";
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
      "Schedule init warmup error: Error: connect refused",
      "Schedule destroy flush error: Error: connect refused",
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
