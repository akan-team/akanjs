import { describe, expect, test } from "bun:test";
import { type ListWay, ListWays } from "./ListWays";

const way: ListWay = { isWalk: true, held: 1, by: "small", reach: 256 };
const keysOf = (value: string) => ListWays.keysOf(["accountId = ?"], [value]);

describe("the ways lists were read", () => {
  test("stay for a list read time and again while thousands of others are read once", () => {
    const ways = new ListWays();
    for (const value of ["often", "once"]) ways.keep(keysOf(value), way, false);
    for (let read = 1; read <= 5_000; read += 1) {
      ways.keep(keysOf(`visitor-${read}`), way, false);
      if (read % 500 === 0) expect(ways.of(keysOf("often"))).toEqual(way);
    }
    expect(ways.of(keysOf("once"))).toBeNull();
  });

  test("are no more than two thousand, and go one at a time", () => {
    const ways = new ListWays();
    for (let read = 1; read <= 2_500; read += 1) ways.keep(keysOf(`visitor-${read}`), way, false);
    const kept = Array.from({ length: 2_500 }, (_, idx) => idx + 1).filter((read) =>
      ways.of(keysOf(`visitor-${read}`)),
    );
    expect([kept.length, kept[0], kept.at(-1)]).toEqual([2_000, 501, 2_500]);
  });
});
