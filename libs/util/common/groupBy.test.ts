import { describe, expect, test } from "bun:test";

import { groupBy } from "./groupBy";

describe("groupBy", () => {
  test("keeps the order of the groups and of what is in them, as Map.groupBy does", () => {
    const words = ["plum", "fig", "pear", "kiwi", "nut"];
    const lengthOf = (word: string) => word.length;
    expect([...groupBy(words, lengthOf)]).toEqual([...Map.groupBy(words, lengthOf)]);
    expect([...groupBy(new Set<string>(), lengthOf)]).toEqual([]);
  });
});
