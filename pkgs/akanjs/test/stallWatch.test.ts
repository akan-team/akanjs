import { afterEach, beforeEach, describe, expect, spyOn, test } from "bun:test";
import { pass, passUntil, useFakeClock } from "./fakeClock.fixture";
import { StallWatch } from "./stallWatch";

useFakeClock();

describe("StallWatch", () => {
  const limit = { ticks: 4, tickMs: 50 };
  const never = new Promise<string>(() => undefined);
  /** The CPU time this process has used, as the operating system would count it. */
  let usedMs = 0;
  let usage: ReturnType<typeof spyOn<typeof process, "cpuUsage">>;
  const using = (ms: number, everyMs: number) =>
    setInterval(() => {
      usedMs += ms;
    }, everyMs);

  beforeEach(() => {
    usedMs = 0;
    usage = spyOn(process, "cpuUsage").mockImplementation((since) => ({
      user: usedMs * 1_000 - (since?.user ?? 0),
      system: 0,
    }));
  });
  afterEach(() => void usage.mockRestore());

  test("ends a wait on work that stands still, and says what stood still", async () => {
    const watched = StallWatch.over("The boot", never, limit).catch((error: Error) => error.message);
    await pass(199);
    expect(await Promise.race([watched, "waiting"])).toBe("waiting");
    await pass(1);
    expect(await watched).toBe("The boot stood still for 0.2 s");
  });

  test("takes a spike of a timer beside it for no progress", async () => {
    const beside = using(5, 100);
    try {
      const watched = passUntil(StallWatch.over("The boot", never, { ticks: 10, tickMs: 50 }));
      await expect(watched).rejects.toThrow("stood still");
    } finally {
      clearInterval(beside);
    }
  });

  test("lets work that is only slow go on past the limit", async () => {
    const working = using(6, 50);
    const slow = Bun.sleep(600).then(() => "booted");
    try {
      expect(await passUntil(StallWatch.over("The boot", slow, limit))).toBe("booted");
    } finally {
      clearInterval(working);
    }
  });

  test("hands on the failure of the work itself", async () => {
    const failing = Bun.sleep(1).then(() => Promise.reject(new Error("port in use")));
    await expect(passUntil(StallWatch.over("The boot", failing, limit))).rejects.toThrow("port in use");
  });
});
