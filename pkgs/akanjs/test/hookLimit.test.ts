import { describe, expect, test } from "bun:test";
import { hookLimitMs } from "./hookLimit";

describe("hookLimitMs", () => {
  test("is thirty seconds while the machine has a core to spare, and grows with what each one is shared by", () => {
    expect([0, 3, 16].map((load) => hookLimitMs(load, 16))).toEqual([30_000, 30_000, 30_000]);
    expect(hookLimitMs(40, 16)).toBe(75_000);
  });
});
