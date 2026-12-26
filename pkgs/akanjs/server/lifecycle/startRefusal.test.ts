import { afterEach, describe, expect, test } from "bun:test";
import { AkanError } from "akanjs/base";
import { StageFailedError } from "../di/stageFailedError";
import { type StartFailure, StartRefusal } from "./startRefusal";

const loading = globalThis as { [key: symbol]: unknown };
const envFile = Symbol.for(StartRefusal.envFileKey);
const env = { AKAN_PUBLIC_APP_NAME: "portal", AKAN_PUBLIC_ENV: "main", SHOP_TOKEN: "sentinel-7b1e44" };
const missing = new AkanError("secretEnvMissing", "SHOP_TOKEN is not set");
const bug = new TypeError("undefined is not an object");

const told = (error: unknown) => StartRefusal.messageOf(StartRefusal.read(error), env);
const toldOfEnvFile = (error: unknown) => {
  loading[envFile] = "apps/portal/env/env.server.main.ts";
  return told(error);
};

afterEach(() => {
  loading[envFile] = undefined;
});

describe("StartRefusal", () => {
  test("tells a refusal by its message, also one that a start stage holds", () => {
    expect(told(missing)).toBe("SHOP_TOKEN is not set");
    expect(told(new StageFailedError("1/3 task(s) failed: SHOP_TOKEN", [missing]))).toBe(
      "1/3 task(s) failed: SHOP_TOKEN",
    );
  });

  test("leaves any other error to its stack", () => {
    for (const error of [
      bug,
      new StageFailedError("2/3 task(s) failed", [missing, bug]),
      new AkanError("user.error.notFound", "no such user"),
      Object.assign(new Error("a library's own"), { code: "invalidConfig" }),
      "thrown text",
      undefined,
    ])
      expect(told(error)).toBeNull();
  });

  test("hands on the stack of each error behind a stage that failed", () => {
    const { stack } = StartRefusal.read(new StageFailedError("1/3 task(s) failed", [bug]));

    expect(stack).toContain("Error: 1/3 task(s) failed");
    expect(stack).toContain("TypeError: undefined is not an object");
  });

  test("names the env file that threw, the app and the environment, and quotes no value of the process env", () => {
    expect(toldOfEnvFile(new Error("SHOP_TOKEN is not set"))).toStartWith(
      "apps/portal/env/env.server.main.ts threw as it was loaded, so portal does not start in the main environment: SHOP_TOKEN is not set\n",
    );
    expect(toldOfEnvFile(new TypeError('"sentinel-7b1e44" cannot be parsed as a URL.'))).toContain(
      'environment: "<SHOP_TOKEN>" cannot be parsed as a URL.',
    );
    for (const text of ["sentinel-7b1e44", "{sentinel-7b1e44"]) {
      let parsing: unknown;
      try {
        JSON.parse(text);
      } catch (error) {
        parsing = error;
      }
      expect(toldOfEnvFile(parsing)).toContain("a value it parses is not in the form it expects");
      expect(toldOfEnvFile(parsing)).not.toContain("sentinel");
    }
  });

  test("reads a failure by its own source, as a replica does before it has loaded a module", () => {
    const read = new Function(`return (${StartRefusal.read})`)() as (error: unknown) => StartFailure;
    loading[envFile] = "env/env.server.ts";

    expect(read(missing)).toEqual(StartRefusal.read(missing));
    expect(read(missing)).toMatchObject({ codes: ["secretEnvMissing"], envFile: "env/env.server.ts" });
  });
});
