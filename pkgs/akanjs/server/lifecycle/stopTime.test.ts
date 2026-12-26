import { afterEach, beforeEach, describe, expect, setSystemTime, spyOn, test } from "bun:test";
import { StopTime } from "./stopTime";

describe("StopTime", () => {
  let now = 0;
  let clock: ReturnType<typeof spyOn>;
  const pass = (ms: number) => {
    now += ms;
    setSystemTime(new Date(1_800_000_000_000 + now));
  };
  const inMs = (ms: number) => Date.now() + ms;
  const shares = ({ wholeMs, workMs, hostedMs, cleanupMs, flushMs }: StopTime) =>
    [wholeMs, workMs, hostedMs, cleanupMs, flushMs].map((ms) => Math.round(ms));

  beforeEach(() => {
    now = 1_000;
    clock = spyOn(performance, "now").mockImplementation(() => now);
    pass(0);
  });
  afterEach(() => {
    clock.mockRestore();
    setSystemTime();
  });

  test("shares out its own timeout when nobody names a time", () => {
    for (const [ownMs, expected] of [
      [30_000, [30_000, 15_000, 25_000, 30_000, Number.POSITIVE_INFINITY]],
      [3_000, [3_000, 1_500, 2_000, 3_000, Number.POSITIVE_INFINITY]],
      [0, [0, 0, 0, 0, Number.POSITIVE_INFINITY]],
    ] as const) {
      const time = new StopTime(() => ownMs);
      expect(time.told({ type: "shutdown" })).toBe(false);
      time.begin();
      expect(shares(time)).toEqual([...expected]);
    }
  });

  test("leaves the cleanup its share of what the parent leaves, and takes the smaller of that and its own", () => {
    for (const [ownMs, toldMs, expected] of [
      [30_000, 30_000, [30_000, 15_000, 25_000, 28_750, 28_750]],
      [60_000, 30_000, [30_000, 25_000, 25_000, 28_750, 28_750]],
      [30_000, 15_000, [15_000, 10_000, 10_000, 13_750, 13_750]],
      [2_000, 30_000, [2_000, 1_000, 1_333, 2_000, 29_833]],
      [30_000, 300, [300, 200, 200, 275, 275]],
      [30_000, -50, [0, 0, 0, 0, 0]],
    ] as const) {
      const time = new StopTime(() => ownMs);
      expect(time.told({ type: "shutdown", killAt: inMs(toldMs) })).toBe(true);
      time.begin();
      expect(shares(time)).toEqual([...expected]);
    }
  });

  test("takes the time of the shutdown for the one named ahead of it, and after that the least", () => {
    const time = new StopTime(() => 60_000);
    time.told({ type: "leaving", killAt: inMs(30_000) });
    pass(28_000);
    time.told({ type: "shutdown", killAt: inMs(15_000) });
    time.begin();
    expect([time.workMs, time.hostedMs]).toEqual([10_000, 10_000]);
    time.told({ type: "shutdown", killAt: inMs(40_000) });
    expect(time.hostedMs).toBe(10_000);
    pass(5_000);
    expect([time.workMs, time.hostedMs]).toEqual([5_000, 5_000]);
    time.told({ type: "leaving", killAt: inMs(3_000) });
    expect([time.workMs, time.hostedMs, time.cleanupMs]).toEqual([2_000, 2_000, 2_750]);
  });
});
