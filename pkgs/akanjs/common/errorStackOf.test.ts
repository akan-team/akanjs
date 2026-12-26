import { describe, expect, test } from "bun:test";
import { errorStackOf } from "./errorStackOf";

const thrown = (stack: string | undefined) => {
  const error = new TypeError("the memo is gone");
  error.stack = stack;
  return error;
};

describe("errorStackOf", () => {
  test("names the error over a stack that is frames alone, as Firefox and Safari write it", () => {
    expect(errorStackOf(thrown("open@http://localhost/app.js:1:20\n"))).toBe(
      "TypeError: the memo is gone\nopen@http://localhost/app.js:1:20\n",
    );
  });

  test("leaves a stack that names it", () => {
    const stack = "TypeError: the memo is gone\n    at open (http://localhost/app.js:1:20)";
    expect(errorStackOf(thrown(stack))).toBe(stack);
  });

  test("says what it can of an error without a stack, and of what is no error", () => {
    expect(errorStackOf(thrown(undefined))).toBe("TypeError: the memo is gone");
    expect(errorStackOf("the memo is gone")).toBe("the memo is gone");
    expect(errorStackOf(null)).toBe("null");
  });
});
