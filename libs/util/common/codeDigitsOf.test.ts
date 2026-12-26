import { describe, expect, it } from "bun:test";
import { codeDigitsOf } from "./codeDigitsOf";

describe("codeDigitsOf", () => {
  it("finds the code in what a mail or a message was copied with", () => {
    for (const copied of ["123456", " 123456", "123 456\n", "123-456", "인증번호: 123456", "2026 koyo 123456 (10분)"])
      expect(codeDigitsOf(copied, 6)).toBe("123456");
  });

  it("keeps a code still being typed, and drops what no code holds", () => {
    expect(codeDigitsOf("12", 6)).toBe("12");
    expect(codeDigitsOf("1234567", 6)).toBe("123456");
    expect(codeDigitsOf("abc", 6)).toBe("");
  });
});
