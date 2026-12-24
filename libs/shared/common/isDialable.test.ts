import { describe, expect, test } from "bun:test";

import { isDialable } from "./isDialable";

describe("isDialable", () => {
  test("takes every spelling of a number, other countries included", () => {
    const spellings = [
      "010-1234-5678",
      "01012345678",
      "010 1234 5678",
      "011-234-5678",
      "02-123-4567",
      "+82 10-1234-5678",
    ];
    const abroad = ["+1 (415) 555-2671", "+44 20 7946 0958", "0049.30.901820", "+81-90-1234-5678", "+290 22158"];
    for (const phone of [...spellings, ...abroad]) expect([phone, isDialable(phone)]).toEqual([phone, true]);
  });
  test("refuses what no phone can be dialled with", () => {
    const refused = [
      "",
      "text",
      "a@b.test",
      "010-1234-567x",
      "12345",
      "+",
      "1".repeat(16),
      "1+0101234567",
      "٠١٠١٢٣٤٥٦٧٨",
    ];
    for (const phone of [...refused, `0101234567${" ".repeat(40)}`])
      expect([phone, isDialable(phone)]).toEqual([phone, false]);
  });
});
