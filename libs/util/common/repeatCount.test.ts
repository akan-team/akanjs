import { describe, expect, test } from "bun:test";

import { RepeatCount } from "./repeatCount";

const run = (perSec: number, sec: number, name = "/api/user/admissionOfSelf") => {
  const count = new RepeatCount();
  const found: { name: string; num: number; at: number }[] = [];
  for (let at = 0; at < sec * 1_000; at += 1_000 / perSec)
    for (const one of count.add(name, at)) found.push({ ...one, at });
  return found;
};

describe("RepeatCount", () => {
  test("a circle of 60 calls a second is found in half a minute", () => {
    const [first] = run(60, 45);
    expect(first?.name).toBe("/api/user/admissionOfSelf");
    expect(first?.at).toBeLessThan(31_000);
    expect(first?.num).toBeGreaterThanOrEqual(599);
  });

  test("a burst that ends, and a beat however long, are no circle", () => {
    expect(run(100, 15)).toEqual([]);
    expect(run(5, 600)).toEqual([]);
  });

  test("two bursts far apart do not add up", () => {
    const count = new RepeatCount();
    const found = [0, 60_000, 120_000, 180_000].flatMap((start) =>
      Array.from({ length: 200 }, (_, idx) => count.add("/api/a/b", start + idx * 10)).flat(),
    );
    expect(found).toEqual([]);
  });
});
