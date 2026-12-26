import { describe, expect, test } from "bun:test";
import { shownCode } from "./shownCode";

describe("shownCode", () => {
  test("drops the lines a change removes and the marks of the others", () => {
    const code = [
      "// [!code collapse:2]",
      'import { a } from "./a"; // [!code --]',
      'import { a, b } from "./a"; // [!code ++]',
      "",
      "<div> // [!code highlight:10]",
      "  .old() // [!code --:2]",
      "  .older()",
      "  .new() // [!code ++:3]",
    ].join("\n");
    expect(shownCode(code)).toBe(['import { a, b } from "./a";', "", "<div>", "  .new()"].join("\n"));
  });

  test("leaves a sample without marks as it is", () => {
    const code = "const a = 1; // the first\n\nconst b = 2;";
    expect(shownCode(code)).toBe(code);
  });
});
