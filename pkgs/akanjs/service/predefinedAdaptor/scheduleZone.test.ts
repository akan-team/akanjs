import { afterEach, describe, expect, spyOn, test } from "bun:test";
import { AkanError } from "akanjs/base";
import { Scheduler } from "./schedule.adaptor";

const opened: Scheduler[] = [];
const createScheduler = () => {
  const scheduler = new Scheduler();
  opened.push(scheduler);
  return scheduler;
};
const nextOf = async (expression: string, timeZone?: string) => {
  const scheduler = createScheduler();
  scheduler.registerCron("settle", expression, async () => undefined, { timeZone });
  return new Date((await scheduler.nextWakeAt()) ?? Number.NaN).toISOString().slice(11);
};

afterEach(async () => {
  for (const scheduler of opened.splice(0)) await scheduler.onDestroy();
});

describe("the time zone of a cron", () => {
  test("is the one it names, for the tick it runs on and the one a stopped server is woken for", async () => {
    const cron = spyOn(Bun, "cron");
    try {
      expect(await nextOf("0 0 * * *", "Asia/Seoul")).toBe("15:00:00.000Z");
      expect(await nextOf("30 9 * * *", "Asia/Kolkata")).toBe("04:00:00.000Z");
      const zones = cron.mock.calls.map((call): unknown => call[2]);
      expect(zones).toEqual([{ tz: "Asia/Seoul" }, { tz: "Asia/Kolkata" }]);
    } finally {
      cron.mockRestore();
    }
  });

  test("is the server's own where it names none", async () => {
    const midnight = new Date();
    midnight.setHours(24, 0, 0, 0);
    expect(await nextOf("0 0 * * *")).toBe(midnight.toISOString().slice(11));
  });

  test.each(["Asia/Seul", "+09:00", ""])("stops the boot when nobody knows it: %p", (timeZone) => {
    let refused: unknown;
    try {
      createScheduler().registerCron("settle", "0 0 * * *", async () => undefined, { timeZone });
    } catch (error) {
      refused = error;
    }
    expect(AkanError.is(refused, "unknownTimeZone")).toBe(true);
    expect(String(refused)).toContain(`Schedule settle: "${timeZone}" is not a time zone`);
  });
});
