import { describe, expect, test } from "bun:test";
import { getEnv } from "akanjs/base";
import { configureTestEnv } from "./testBaseEnv";

const before = process.env.AKAN_PUBLIC_ENV;

describe("configureTestEnv", () => {
  configureTestEnv("probe");

  test("gives getEnv() the testing env of the target", () => {
    const { appName, environment, operationMode } = getEnv();
    expect({ appName, environment, operationMode }).toEqual({
      appName: "probe",
      environment: "testing",
      operationMode: "local",
    });
  });
});

test("restores the env once its block is done", () => {
  expect(process.env.AKAN_PUBLIC_ENV).toBe(before);
});
