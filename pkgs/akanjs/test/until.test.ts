import { describe, expect, test } from "bun:test";
import { until } from "./until";

describe("until", () => {
  test("returns the first value that is not undefined, null or false", async () => {
    const reads = [undefined, null, false, 0];
    expect(await until(() => reads.shift(), 1_000, 1)).toBe(0);
  });

  test("waits on an async read, and a predicate settles on true", async () => {
    let ready = false;
    setTimeout(() => {
      ready = true;
    }, 30);
    expect(await until(async () => ready, 1_000, 5)).toBe(true);
  });

  test("fails with the timeout and the last value once the deadline passes", async () => {
    await expect(until(() => false, 30, 5)).rejects.toThrow("within 30ms (last read: false)");
  });

  test("lets an error thrown by the read fail at once", async () => {
    const read = () => {
      throw new Error("lookup broke");
    };
    await expect(until(read, 1_000, 5)).rejects.toThrow("lookup broke");
  });
});
