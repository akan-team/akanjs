import { describe, expect, test } from "bun:test";
import { assertReleaseEnv } from "./releaseGate";

describe("assertReleaseEnv", () => {
  test("blocks a release against the local backend unless it is allowed, and lets every other env through", () => {
    expect(() => assertReleaseEnv("publishUpdate", "local", false)).toThrow(
      "publishUpdate --env local is blocked. Pass allowLocalRelease only for explicit local release testing.",
    );
    expect(() => assertReleaseEnv("publishUpdate", "local", true)).not.toThrow();
    for (const env of ["debug", "develop", "main"])
      expect(() => assertReleaseEnv("releaseIos", env, false)).not.toThrow();
  });
});
