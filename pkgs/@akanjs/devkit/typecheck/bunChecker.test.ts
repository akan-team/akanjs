import { describe, expect, test } from "bun:test";
import { chmod } from "node:fs/promises";
import path from "node:path";
import { tempDirs, writeText } from "../test/testHelpers";
import { BoundedChild } from "../util/boundedChild";
import { CliError } from "../util/cliError";
import { BunChecker } from "./bunChecker";

const makeTempRoot = tempDirs("akan-devkit-bun-checker-");
const sentinel = "SENTINEL_JWT_SECRET_4f9c2a71e0b3";

const standIn = async (script: string) => {
  const root = await makeTempRoot();
  const bunPath = path.join(root, "bun");
  await writeText(bunPath, `#!/bin/sh\n${script}\n`);
  await chmod(bunPath, 0o755);
  return new BunChecker(root, { ...process.env }, { path: bunPath, version: Bun.version });
};

const failureOf = async (checker: BunChecker) => {
  const error = await checker.check(path.join(checker.root, "tsconfig.json")).catch((e: unknown) => e);
  expect(error).toBeInstanceOf(CliError);
  expect((error as CliError).code).toBe("failed");
  return (error as CliError).message;
};

describe("BunChecker", () => {
  test("refuses a Bun that has no incremental bun check, naming both versions", async () => {
    const root = await makeTempRoot();
    const message = await failureOf(new BunChecker(root, {}, { path: process.execPath, version: "1.4.5" }));
    expect(message).toContain(`needs Bun ${BunChecker.bunRange}`);
    expect(message).toContain("this is Bun 1.4.5");
  });

  test("fails when the checker cannot be started", async () => {
    const root = await makeTempRoot();
    const missing = new BunChecker(root, {}, { path: path.join(root, "no-such-bun"), version: Bun.version });
    expect(await failureOf(missing)).toContain("bun check did not start");
  });

  test("keeps the state of an incremental check beside the one tsc keeps", () => {
    expect(BunChecker.buildInfoOf("/cache/tsconfig.tests.tsbuildinfo")).toBe(
      "/cache/tsconfig.tests.bun-check.tsbuildinfo",
    );
  });

  describe.skipIf(process.platform === "win32")("with a stand-in for the bun binary", () => {
    test("fails on an exit 0 that printed nothing, where a finished check prints its summary", async () => {
      expect(await failureOf(await standIn("exit 0"))).toContain("exited 0 without the summary");
    });

    test("fails on a Bun that takes check for a script name, with what it said", async () => {
      const message = await failureOf(await standIn(`echo 'error: Script not found "check"' >&2\nexit 1`));
      expect(message).toContain("exit code 1");
      expect(message).toContain('error: Script not found "check"');
      expect(message).toContain("Set AKAN_TYPECHECKER=tsc");
    });

    test("fails on a crash, type errors printed before it or not", async () => {
      const crashed = await standIn(
        `echo "apps/demo/server.ts(1,1): error TS2304: Cannot find name 'a'."\necho 'panic: out of memory' >&2\nkill -KILL $$`,
      );
      const message = await failureOf(crashed);
      expect(message).toContain("signal SIGKILL");
      expect(message).toContain("panic: out of memory");
    });

    test("stops a checker that never exits and says so, not that it did not start", async () => {
      const limit = BoundedChild.limitVariable;
      const before = process.env[limit];
      process.env[limit] = "0.02";
      try {
        const message = await failureOf(await standIn("exec sleep 30"));
        expect(message).toStartWith("bun check was still running after");
      } finally {
        if (before === undefined) delete process.env[limit];
        else process.env[limit] = before;
      }
    });

    test("says nothing of an env file's text when the run failed", async () => {
      const leaking = await standIn(
        [
          `echo "apps/demo/env/env.server.main.ts(1,14): error TS2322: Type '\\"${sentinel}\\"' is not assignable."`,
          `echo "  The literal '\\"${sentinel}\\"' comes from here."`,
          `echo "apps/demo/env/env.server.main.ts:1 jwtSecret = \\"${sentinel}\\"" >&2`,
          "exit 70",
        ].join("\n"),
      );
      const message = await failureOf(leaking);
      expect(message).toContain("exit code 70");
      expect(message).toContain("withheld because it names an env file");
      expect(message).not.toContain(sentinel);
    });

    test("fails on the type-error exit when no error was printed, a warning or not", async () => {
      const warned = await standIn(
        `echo "libs/kit/index.ts(1,7): warning TS6133: 'port' is declared but its value is never read."\nexit 1`,
      );
      expect(await failureOf(warned)).toContain("reported no type error");
    });

    test("hands back the records of a run that ended on type errors", async () => {
      const failing = await standIn(
        [
          `echo "libs/kit/index.ts(1,14): error TS2322: Type 'string' is not assignable to type 'number'."`,
          "echo 'Found 1 error in 1 file, checked 3 files [1.00ms]' >&2",
          "exit 1",
        ].join("\n"),
      );
      const records = await failing.check(path.join(failing.root, "tsconfig.json"));
      expect(records.map(({ file, line, col, code }) => [file, line, col, code])).toEqual([
        ["libs/kit/index.ts", 1, 14, "TS2322"],
      ]);
    });
  });
});
