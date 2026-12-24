import { describe, expect, test } from "bun:test";
import { formatPhone } from "akanjs/common";

import { phoneSpellingsOf, spellPhone } from "./spellPhone";

describe("spellPhone", () => {
  test("gives a number one spelling however it was typed", () => {
    const spellings = ["010-1234-5678", "01012345678", "010 1234 5678", "0-10-12-34-5678", "+82 10-1234-5678"];
    for (const typed of [...spellings, "+82 010.1234.5678", "0082 (0)10 1234 5678"])
      expect([typed, spellPhone(typed)]).toEqual([typed, "010-1234-5678"]);
    for (const typed of ["+1 (415) 555-2671", "001 415 555 2671"])
      expect([typed, spellPhone(typed)]).toEqual([typed, "+14155552671"]);
  });

  test("leaves what the sign-in screens send as it is", () => {
    for (const typed of ["010-1234-5678", "011-234-5678", formatPhone("0112345678")])
      expect(spellPhone(typed)).toBe(typed);
  });
});

describe("phoneSpellingsOf", () => {
  test("names the spellings a row stored before may hold, the typed one among them", () => {
    expect(phoneSpellingsOf("010 1234 5678")).toEqual([
      "010-1234-5678",
      "010 1234 5678",
      "01012345678",
      "+821012345678",
    ]);
    expect(phoneSpellingsOf("+1 (415) 555-2671")).toEqual(["+14155552671", "+1 (415) 555-2671"]);
  });
});
