import { describe, expect, test } from "bun:test";
import { linesOf, lostWriteShapes } from "./lostWriteShapes.fixture";

const told = await Promise.all(lostWriteShapes.map(async (one) => ({ ...one, lines: await linesOf(one) })));

describe("the shapes of code a save stands in", () => {
  test.each(told.map((one) => [one.shape, one] as const))("%s", (_, { loses, isMissed, lines }) => {
    expect(lines).toHaveLength(loses === !isMissed ? 1 : 0);
  });

  test("most of what is named loses a write, and most of what loses one is named", () => {
    const named = told.filter(({ lines }) => lines.length);
    expect({ named: named.length, losing: named.filter(({ loses }) => loses).length }).toEqual({
      named: 22,
      losing: 19,
    });
    expect(told.filter(({ loses }) => loses)).toHaveLength(20);
  });
});
