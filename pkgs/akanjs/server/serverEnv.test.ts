import { afterEach, describe, expect, test } from "bun:test";
import {
  awaitsDevArtifact,
  envList,
  envOctalMode,
  envPositiveNumber,
  isEnvEnabled,
  isEnvOff,
  replicaIdxOf,
} from "./serverEnv";

const names = ["AKAN_ENV_TEST_A", "AKAN_ENV_TEST_B"];

afterEach(() => {
  for (const name of names) delete process.env[name];
});

describe("serverEnv flags", () => {
  test("reads 1 and true as on, 0 and false as off, in any case and spacing", () => {
    for (const value of ["1", "true", " TRUE "]) {
      process.env.AKAN_ENV_TEST_A = value;
      expect([isEnvEnabled("AKAN_ENV_TEST_A"), isEnvOff("AKAN_ENV_TEST_A")]).toEqual([true, false]);
    }
    for (const value of ["0", "false", "False"]) {
      process.env.AKAN_ENV_TEST_A = value;
      expect([isEnvEnabled("AKAN_ENV_TEST_A"), isEnvOff("AKAN_ENV_TEST_A")]).toEqual([false, true]);
    }
    for (const value of ["", "yes", "off"]) {
      process.env.AKAN_ENV_TEST_A = value;
      expect([isEnvEnabled("AKAN_ENV_TEST_A"), isEnvOff("AKAN_ENV_TEST_A")]).toEqual([false, false]);
    }
  });

  test("any one of several names decides", () => {
    process.env.AKAN_ENV_TEST_B = "1";
    expect(isEnvEnabled("AKAN_ENV_TEST_A", "AKAN_ENV_TEST_B")).toBe(true);
    expect(isEnvOff("AKAN_ENV_TEST_A", "AKAN_ENV_TEST_B")).toBe(false);
  });
});

describe("serverEnv values", () => {
  test("splits a list on commas, trimmed, and leaves an unset one undefined", () => {
    expect(envList("AKAN_ENV_TEST_A")).toBeUndefined();
    process.env.AKAN_ENV_TEST_A = " a, ,b ,";
    expect(envList("AKAN_ENV_TEST_A")).toEqual(["a", "b"]);
  });

  test("takes a positive number only, and an integer when asked", () => {
    expect(envPositiveNumber("AKAN_ENV_TEST_A")).toBeNull();
    for (const [value, number, integer] of [
      ["2.5", 2.5, null],
      [" 8 ", 8, 8],
      ["0", null, null],
      ["-3", null, null],
      ["ten", null, null],
      ["Infinity", null, null],
    ] as const) {
      process.env.AKAN_ENV_TEST_A = value;
      expect([envPositiveNumber("AKAN_ENV_TEST_A"), envPositiveNumber("AKAN_ENV_TEST_A", { integer: true })]).toEqual([
        number,
        integer,
      ]);
    }
    expect(envPositiveNumber("AKAN_ENV_TEST_A", { env: { AKAN_ENV_TEST_A: "4" } })).toBe(4);
  });

  test("reads an octal mode, and names the variable before falling back", () => {
    const warnings: string[] = [];
    const warn = (message: string) => void warnings.push(message);
    expect(envOctalMode("AKAN_ENV_TEST_A", { value: "644", warn })).toBe(0o644);
    expect(envOctalMode("AKAN_ENV_TEST_A", { value: "0640", warn })).toBe(0o640);
    expect(envOctalMode("AKAN_ENV_TEST_A", { value: undefined, warn })).toBe(0o600);
    expect(envOctalMode("AKAN_ENV_TEST_A", { value: "680", fallback: 0o640, warn })).toBe(0o640);
    expect(warnings).toEqual(['AKAN_ENV_TEST_A="680" is not an octal mode such as 640; using 640']);
    process.env.AKAN_ENV_TEST_A = "755";
    expect(envOctalMode("AKAN_ENV_TEST_A")).toBe(0o755);
  });

  test("a replica index is a whole number, and absent on a solo server", () => {
    expect(replicaIdxOf({})).toBeNull();
    expect(replicaIdxOf({ AKAN_REPLICA_IDX: "" })).toBeNull();
    expect(replicaIdxOf({ AKAN_REPLICA_IDX: "abc" })).toBeNull();
    expect(replicaIdxOf({ AKAN_REPLICA_IDX: "-1" })).toBeNull();
    expect(replicaIdxOf({ AKAN_REPLICA_IDX: "1.5" })).toBeNull();
    expect(replicaIdxOf({ AKAN_REPLICA_IDX: "0" })).toBe(0);
    expect(replicaIdxOf({ AKAN_REPLICA_IDX: " 3 " })).toBe(3);
  });

  test("a server waits for the dev base artifact only when `akan start` asks with 1", () => {
    expect(awaitsDevArtifact({})).toBe(false);
    expect(awaitsDevArtifact({ AKAN_DEV_AWAIT_ARTIFACT: "true" })).toBe(false);
    expect(awaitsDevArtifact({ AKAN_DEV_AWAIT_ARTIFACT: "1" })).toBe(true);
  });
});
