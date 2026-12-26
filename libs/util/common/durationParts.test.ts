import { describe, expect, test } from "bun:test";
import { durationParts } from "./durationParts";

const text = (ms: number) =>
  durationParts(ms)
    .map(({ unit, value }) => `${value}${unit[0]}`)
    .join(" ");

describe("durationParts", () => {
  test.each([
    [0, "0s"],
    [42_000, "42s"],
    [60_000, "1m"],
    [75_000, "1m 15s"],
    [9 * 60_000 + 59_000, "9m 59s"],
    [10 * 60_000 + 30_000, "10m"],
    [50 * 60_000, "50m"],
    [15 * 60_000, "15m"],
    [3_600_000, "1h"],
    [3_600_000 + 15 * 60_000 + 40_000, "1h 15m"],
    [26 * 3_600_000, "26h"],
  ])("splits %d ms into %s", (ms, expected) => {
    expect(text(ms)).toBe(expected);
  });

  test("never reports a negative or non-finite duration", () => {
    expect(text(-5_000)).toBe("0s");
    expect(text(Number.NaN)).toBe("0s");
  });
});
