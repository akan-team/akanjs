import { describe, expect, test } from "bun:test";
import { AkanError } from "akanjs/base";
import { toError } from "./toError";

describe("toError", () => {
  test("keeps an Error as it is", () => {
    const error = new Error("boom");
    expect(toError(error)).toBe(error);
  });

  test("wraps a thrown non-Error in a coded error", () => {
    const error = toError("plain text");
    expect(AkanError.is(error, "nonErrorThrown")).toBe(true);
    expect(error.message).toBe("plain text");
  });
});
