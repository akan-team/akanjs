import { describe, expect, test } from "bun:test";
import { UnicodeRange } from "./unicodeRange";

describe("UnicodeRange.of", () => {
  test("joins neighbouring code points, in order and without repeats", () => {
    expect(UnicodeRange.of([0xac02, 0x43, 0x41, 0x42, 0xac00, 0x41])).toBe("U+41-43,U+AC00,U+AC02");
  });

  test("writes a code point outside the basic plane", () => {
    expect(UnicodeRange.of([0x1f600, 0x1f601])).toBe("U+1F600-1F601");
  });

  test("covers what lies between code points no further apart than the gap", () => {
    expect(UnicodeRange.of([0x4e00, 0x4e05, 0x4e10, 0xf900], 16)).toBe("U+4E00-4E10,U+F900");
  });
});
