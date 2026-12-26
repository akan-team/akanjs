import { describe, expect, test } from "bun:test";
import { contentLines, contentText, foldLine } from "../src/contentLines.ts";

const octets = (text: string) => new TextEncoder().encode(text).length;

describe("vCard and iCalendar lines", () => {
  test("a value keeps its separators, and no text ends its line", () => {
    expect(contentText("Lovelace, Ada; \\ 1")).toBe("Lovelace\\, Ada\\; \\\\ 1");
    expect(contentText("a\r\nTEL:1\nb\rc")).toBe("a\\nTEL:1\\nb\\nc");
    expect(contentText("a\tb\u0000c\u0085d")).toBe("a b c d");
  });

  test("a long line is folded at 75 octets, never inside a character", () => {
    expect(foldLine("x".repeat(75))).toBe("x".repeat(75));
    for (const char of ["x", "가", "\u{1F600}"]) {
      const line = `FN:${char.repeat(120)}`;
      const lines = foldLine(line).split("\r\n");
      expect(lines.length).toBeGreaterThan(1);
      expect(lines.every((part) => octets(part) <= 75)).toBe(true);
      expect(lines.slice(1).every((part) => part.startsWith(" "))).toBe(true);
      expect(foldLine(line).replaceAll("\r\n ", "")).toBe(line);
    }
  });

  test("every line ends with CRLF", () => {
    expect(contentLines(["BEGIN:VCARD", "END:VCARD"])).toBe("BEGIN:VCARD\r\nEND:VCARD\r\n");
  });
});
