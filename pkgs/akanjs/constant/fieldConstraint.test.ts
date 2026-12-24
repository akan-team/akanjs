import { describe, expect, test } from "bun:test";
import { Float, ID, Int } from "akanjs/base";

import { fieldListExpectation, fieldListSchema, fieldValueExpectation, fieldValueSchema } from "./fieldConstraint";

const numeric = { modelRef: Int, arrDepth: 0, min: 1, max: 5 };
const text = { modelRef: String, arrDepth: 0, minlength: 2, maxlength: 4 };
const textList = { modelRef: String, arrDepth: 1, minlength: 1, maxlength: 2 };

describe("field constraints", () => {
  test("holds a number to min and max, bounds included", () => {
    expect(fieldValueExpectation(numeric, 0)).toBe("at least 1");
    expect(fieldValueExpectation(numeric, 6)).toBe("at most 5");
    expect(fieldValueExpectation(numeric, 1)).toBeNull();
    expect(fieldValueExpectation(numeric, 5)).toBeNull();
    expect(fieldValueExpectation({ modelRef: Float, arrDepth: 0, max: 0.5 }, 0.6)).toBe("at most 0.5");
    expect(fieldValueExpectation({ modelRef: Int, arrDepth: 0, min: 0 }, -1)).toBe("at least 0");
  });

  test("holds a string to minlength and maxlength in characters", () => {
    expect(fieldValueExpectation(text, "a")).toBe("at least 2 characters");
    expect(fieldValueExpectation(text, "abcde")).toBe("at most 4 characters");
    expect(fieldValueExpectation(text, "ab")).toBeNull();
    expect(fieldValueExpectation(text, "abcd")).toBeNull();
  });

  test("counts the items of a list field and leaves the length of each string item alone", () => {
    expect(fieldListExpectation(textList, [])).toBe("at least 1 items");
    expect(fieldListExpectation(textList, ["a", "b", "c"])).toBe("at most 2 items");
    expect(fieldListExpectation(textList, ["a"])).toBeNull();
    expect(fieldValueExpectation(textList, "a far longer item")).toBeNull();
    expect(fieldValueExpectation({ ...numeric, arrDepth: 1 }, 9)).toBe("at most 5");
  });

  test("checks the email preset and leaves password and url as labels", () => {
    const preset = (type: "email" | "password" | "url") => ({ modelRef: String, arrDepth: 0, type });
    expect(fieldValueExpectation(preset("email"), "not-an-email")).toBe("an email address");
    expect(fieldValueExpectation(preset("email"), "kit@akanjs.com")).toBeNull();
    expect(fieldValueExpectation({ ...preset("email"), arrDepth: 1 }, "nope")).toBe("an email address");
    for (const address of ["user+tag@example.com", "first.last+tag@sub.example.co.kr", "me@studio.photography"])
      expect(fieldValueExpectation(preset("email"), address)).toBeNull();
    for (const address of ["a b@example.com", "a@b", "a@@b.com", "@example.com", ""])
      expect(fieldValueExpectation(preset("email"), address)).toBe("an email address");
    for (const address of ["a@.com", "a@b.", "a@b.c@d.e", "a@b.c\t"])
      expect(fieldValueExpectation(preset("email"), address)).toBe("an email address");
    for (const address of ["a@b.c", "a@b..c", "a.b@c.d.e"])
      expect(fieldValueExpectation(preset("email"), address)).toBeNull();
    expect(fieldValueExpectation(preset("url"), "not a url")).toBeNull();
    expect(fieldValueExpectation(preset("password"), "x")).toBeNull();
  });

  test("ignores an option that does not belong to the field's type", () => {
    expect(fieldValueExpectation({ modelRef: String, arrDepth: 0, min: 5 }, "a")).toBeNull();
    expect(fieldValueExpectation({ modelRef: ID, arrDepth: 0, maxlength: 2 }, "abcdef")).toBeNull();
    expect(fieldValueExpectation({ modelRef: Int, arrDepth: 0, minlength: 5 }, 1)).toBeNull();
    expect(fieldValueExpectation(numeric, null)).toBeNull();
  });

  test("publishes the same limits as JSON schema keywords", () => {
    expect(fieldValueSchema(numeric)).toEqual({ minimum: 1, maximum: 5 });
    expect(fieldValueSchema(text)).toEqual({ minLength: 2, maxLength: 4 });
    expect(fieldValueSchema(textList)).toEqual({});
    expect(fieldListSchema(textList)).toEqual({ minItems: 1, maxItems: 2 });
    expect(fieldValueSchema({ modelRef: String, arrDepth: 0, type: "email" })).toEqual({ format: "email" });
    expect(fieldValueSchema({ modelRef: String, arrDepth: 0, type: "url" })).toEqual({});
    expect(fieldValueSchema({ modelRef: ID, arrDepth: 0, min: 1, maxlength: 2 })).toEqual({});
  });

  test("checks an email address in linear time", () => {
    const preset = { modelRef: String, arrDepth: 0, type: "email" as const };
    const startedAt = performance.now();
    expect(fieldValueExpectation(preset, `!@!.${"!.".repeat(50_000)}`)).toBeNull();
    expect(fieldValueExpectation(preset, `!@!.${"!.".repeat(50_000)} `)).toBe("an email address");
    expect(fieldValueExpectation(preset, `a@${".".repeat(100_000)}`)).toBeNull();
    expect(fieldValueExpectation(preset, `a@${"b".repeat(100_000)}!`)).toBe("an email address");
    expect(performance.now() - startedAt).toBeLessThan(1_000);
  });
});
