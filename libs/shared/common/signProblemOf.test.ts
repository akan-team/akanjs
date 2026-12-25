import { describe, expect, test } from "bun:test";

import { signProblemOf } from "./signProblemOf";

describe("signProblemOf", () => {
  test("keeps the refusal's key and the values its words need", () => {
    expect(signProblemOf("signin", { error: "user.error.invalidCredentials" })).toEqual({
      step: "signin",
      key: "user.error.invalidCredentials",
    });
    expect(signProblemOf("signin", { error: "base.error.tooManyRequests", data: { seconds: 12 } })).toEqual({
      step: "signin",
      key: "base.error.tooManyRequests",
      data: { seconds: 12 },
    });
  });

  test("a failure with no dictionary key reads as the plain fallback", () => {
    for (const error of [new TypeError("Failed to fetch"), { error: "Internal Server Error" }, "offline", null])
      expect(signProblemOf("emailCode", error)).toEqual({ step: "emailCode", key: "user.signFailed" });
  });
});
