import { afterEach, describe, expect, test } from "bun:test";
import { installMockHost, type MockHost, type MockMethod } from "../../../packages/core/src/testing.ts";
import { ACTIVITIES, checkDays, checkTimes, checkWrites, MEASURED } from "../src/check.ts";
import { health, type HealthWrites, type RawSample } from "../src/index.ts";
import days from "./vectors/days.json";
import limits from "./vectors/limits.json";
import names from "./vectors/names.json";

let host: MockHost | null = null;
afterEach(() => {
  host?.uninstall();
  host = null;
});

const now = Date.UTC(2026, 11, 1, 12);
const failure = (run: () => unknown) => {
  try {
    run();
    return null;
  } catch (e) {
    return e as Error & { code?: string };
  }
};

const page = (methods: Record<string, MockMethod>) => {
  host = installMockHost({ platform: "android", plugins: { health: { methods } } });
};

describe("health", () => {
  test("it is there on a phone that has it, and UNSUPPORTED in a browser", async () => {
    expect(health.isSupported("readDaily")).toBe(false);
    expect(await health.requestAccess().catch((e) => e.code)).toBe("UNSUPPORTED");
    page({ requestAccess: () => undefined });
    expect(health.isSupported("requestAccess")).toBe(true);
    expect(await health.requestAccess()).toBeUndefined();
  });

  test("a day has its unit in its name, by the kind that was asked for", async () => {
    const raw = {
      steps: [{ day: "2027-01-14", value: 8123 }],
      heartRate: [{ day: "2027-01-14", value: 72.5, min: 51, max: 140 }],
      weight: [{ day: "2027-01-14", value: 61.25, min: 61, max: 61.5 }],
    };
    page({ readDaily: ({ type }: { type: keyof typeof raw }) => ({ days: raw[type] }) });
    const read = async <T extends keyof typeof raw>(type: T) =>
      (await health.readDaily({ type, from: "2027-01-01", to: "2027-01-14" })).days as unknown[];
    expect(await read("steps")).toEqual([{ day: "2027-01-14", steps: 8123 }]);
    expect(await read("heartRate")).toEqual([{ day: "2027-01-14", averageBpm: 72.5, minBpm: 51, maxBpm: 140 }]);
    expect(await read("weight")).toEqual([{ day: "2027-01-14", averageKg: 61.25, minKg: 61, maxKg: 61.5 }]);
  });

  test("a sample tells the app's own ones apart, with the key they were written under", async () => {
    const common = { start: now, end: now, source: "com.example.watch", own: false };
    const samples: RawSample[] = [
      { ...common, id: "a", source: "com.akanjs.walks", own: true, key: "weight/12", value: 61.25 },
      { ...common, id: "b", key: "weight/12", value: 62 },
      { ...common, id: "c", value: 63 },
    ];
    page({ readSamples: () => ({ samples, more: true }) });
    const read = await health.readSamples({ type: "weight", from: 0, to: now });
    expect(host?.requests.at(-1)?.args).toEqual({ type: "weight", from: 0, to: now, limit: 1000 });
    expect(read.more).toBe(true);
    expect(read.samples.map(({ id, own, key, kg }) => ({ id, own, key, kg }))).toEqual([
      { id: "a", own: true, key: "12", kg: 61.25 },
      { id: "b", own: false, key: null, kg: 62 },
      { id: "c", own: false, key: null, kg: 63 },
    ]);
  });

  test("a workout without a distance says null, and a night comes in stages", async () => {
    const common = { id: "a", start: 1, end: 2, source: "com.example.watch", own: false };
    const raw = {
      workouts: [{ ...common, activity: "yoga" }],
      sleep: [{ ...common, stage: "deep" }],
      steps: [{ ...common, value: 5 }],
      heartRate: [{ ...common, value: 60 }],
    };
    page({ readSamples: ({ type }: { type: keyof typeof raw }) => ({ samples: raw[type], more: false }) });
    const whole = { from: 0, to: now };
    expect((await health.readSamples({ type: "workouts", ...whole })).samples[0]).toMatchObject({
      activity: "yoga",
      meters: null,
    });
    expect((await health.readSamples({ type: "sleep", ...whole })).samples[0]?.stage).toBe("deep");
    expect((await health.readSamples({ type: "steps", ...whole })).samples[0]?.steps).toBe(5);
    expect((await health.readSamples({ type: "heartRate", ...whole })).samples[0]?.bpm).toBe(60);
  });

  test("a weight and a workout of the same key stay two", async () => {
    page({ writeSamples: () => undefined });
    await health.writeSamples({ type: "weight", samples: [{ key: "12", start: now, kg: 61.25 }] });
    const ride = { key: "12", start: now - 3_600_000, end: now, activity: "cycling", meters: 20_500 } as const;
    await health.writeSamples({ type: "workouts", samples: [ride] });
    expect(host?.requests.map(({ args }) => args)).toEqual([
      { type: "weight", samples: [{ key: "weight/12", start: now, end: now, kg: 61.25 }] },
      { type: "workouts", samples: [{ ...ride, key: "workouts/12" }] },
    ]);
  });

  test("what is refused is named, never the number: a message ends up in a log", () => {
    const weight = { key: "a", start: now - 1, kg: 61.25 };
    const workout = { key: "a", start: now - 7_200_000, end: now - 3_600_000, activity: "running", meters: 4321.75 };
    const wrong: [keyof HealthWrites, object][] = [
      ["weight", { ...weight, kg: 4321.75 }],
      ["weight", { ...weight, kg: -4321.75 }],
      ["weight", { ...weight, kg: "4321.75" }],
      ["weight", { ...weight, kg: Number.NaN }],
      ["weight", { ...weight, key: "" }],
      ["weight", { ...weight, key: "4321.75".repeat(40) }],
      ["weight", { ...weight, start: now + 432_175 }],
      ["weight", { ...weight, start: "2027-01-14" }],
      ["workouts", { ...workout, end: workout.start }],
      ["workouts", { ...workout, start: now - 100_000_000 }],
      ["workouts", { ...workout, end: now + 1 }],
      ["workouts", { ...workout, activity: "4321.75" }],
      ["workouts", { ...workout, activity: "yoga" }],
      ["workouts", { ...workout, meters: 0 }],
    ];
    for (const [type, sample] of wrong) {
      const error = failure(() => checkWrites(type, [sample], now));
      expect([type, sample, error?.code]).toEqual([type, sample, "INVALID_ARGS"]);
      expect(error?.message).toStartWith("samples[0].");
      expect(error?.message).not.toMatch(/4321|432175/);
    }
    expect(failure(() => checkWrites("weight", [weight, weight], now))?.message).toBe("samples[1].key is there twice");
    for (const none of [[], undefined, Array.from({ length: 501 }, (_, i) => ({ ...weight, key: `${i}` }))])
      expect(failure(() => checkWrites("weight", none, now))?.code).toBe("INVALID_ARGS");
  });

  test("the page and the phones take the same ranges", () => {
    for (const { from, to, limit, fine } of limits.reads)
      expect([from, to, limit, failure(() => checkTimes(from, to, limit)) === null]).toEqual([from, to, limit, fine]);
    for (const { type, start, end, kg, meters, fine } of limits.writes.filter(({ end, type, start }) =>
      type === "weight" ? end === start : true,
    )) {
      const sample = { key: "a", start, kg, ...(type === "workouts" ? { end, activity: "running", meters } : {}) };
      const taken = failure(() => checkWrites(type as keyof HealthWrites, [sample], now)) === null;
      expect([sample, taken]).toEqual([sample, fine]);
    }
    for (const { from, to, runs } of days.runs)
      expect([from, to, failure(() => checkDays(from, to)) === null]).toEqual([from, to, runs !== null]);
    expect(failure(() => checkDays("2026-01-01", "2027-01-01"))).toBeNull();
    for (const bad of ["2027-1-4", "14.01.2027", "", 20270114, undefined])
      expect(failure(() => checkDays(bad, "2027-01-14"))?.code).toBe("INVALID_ARGS");
  });

  test("every activity of the types has a number on both systems", () => {
    expect(names.activities.map(({ name }) => name)).toEqual([...ACTIVITIES]);
    expect(names.activities.every(({ ios, android }) => ios.length && android.length)).toBe(true);
    expect(MEASURED).toEqual(["running", "walking", "hiking", "cycling", "swimming"]);
  });
});
