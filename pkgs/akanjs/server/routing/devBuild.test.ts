import { describe, expect, test } from "bun:test";
import { isDevBuild, isDevHosted, isNodeEnvOverruled } from "./devBuild";

describe("dev build", () => {
  test("is every NODE_ENV but production", () => {
    expect(isDevBuild({})).toBe(true);
    expect(isDevBuild({ NODE_ENV: "development" })).toBe(true);
    expect(isDevBuild({ NODE_ENV: "test" })).toBe(true);
    expect(isDevBuild({ NODE_ENV: "production" })).toBe(false);
    expect(isDevBuild({ NODE_ENV: "production", AKAN_COMMAND_TYPE: "build" })).toBe(false);
  });

  test("is akan start whatever NODE_ENV says, and says so when it overrules production", () => {
    const stray = { NODE_ENV: "production", AKAN_COMMAND_TYPE: "start" };

    expect(isDevHosted(stray)).toBe(true);
    expect(isDevBuild(stray)).toBe(true);
    expect(isNodeEnvOverruled(stray)).toBe(true);
    expect(isNodeEnvOverruled({ NODE_ENV: "development", AKAN_COMMAND_TYPE: "start" })).toBe(false);
    expect(isNodeEnvOverruled({ NODE_ENV: "production" })).toBe(false);
    expect(isDevHosted({ AKAN_COMMAND_TYPE: "script" })).toBe(false);
  });
});
