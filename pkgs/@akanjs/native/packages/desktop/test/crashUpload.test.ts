import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { keepCrashesHere } from "../src/crashUpload.ts";
import { serverEnv } from "../src/server.ts";

const SRC = join(import.meta.dir, "..", "src");

test("what the app starts keeps its crashes too, and a value that is there stays", () => {
  const env: Record<string, string | undefined> = {};
  keepCrashesHere(env, "win32");
  expect(env).toEqual({ BUN_ENABLE_CRASH_REPORTING: "0" });

  const own = { BUN_ENABLE_CRASH_REPORTING: "1" };
  keepCrashesHere(own, "win32");
  expect(own).toEqual({ BUN_ENABLE_CRASH_REPORTING: "1" });
});

test("the carried server keeps its crashes, unless the person or desktop.server.env says otherwise", () => {
  const started = (env: Record<string, string>, own: Record<string, string> = {}, platform?: NodeJS.Platform) =>
    serverEnv({ entry: "main.js", env: own }, { port: 1, secret: "s", dataDir: "/d", env, platform });
  const valuesOf = (env: Record<string, string>) =>
    Object.entries(env).filter(([key]) => key.toUpperCase() === "BUN_ENABLE_CRASH_REPORTING");

  expect(valuesOf(started({}))).toEqual([["BUN_ENABLE_CRASH_REPORTING", "0"]]);
  expect(valuesOf(started({ BUN_ENABLE_CRASH_REPORTING: "1" }))).toEqual([["BUN_ENABLE_CRASH_REPORTING", "1"]]);
  expect(valuesOf(started({}, { BUN_ENABLE_CRASH_REPORTING: "1" }))).toEqual([["BUN_ENABLE_CRASH_REPORTING", "1"]]);
  expect(valuesOf(started({}, { bun_enable_crash_reporting: "1" }, "win32"))).toEqual([
    ["bun_enable_crash_reporting", "1"],
  ]);
});

//? Bun finds curl on PATH alone, and the folder of the stand-in is all these programs have on theirs: nothing leaves.
describe.skipIf(process.platform !== "darwin")("a crashed app made with bun build --compile", () => {
  const dir = mkdtempSync(join(tmpdir(), "akan-native-crash-upload-"));
  const bin = join(dir, "bin");
  const log = join(dir, "curl.log");

  const compile = (name: string, code: string) => {
    const entry = join(dir, `${name}.ts`);
    writeFileSync(entry, code);
    const built = Bun.spawnSync([process.execPath, "build", "--compile", entry, "--outfile", join(dir, name)], {
      stdout: "pipe",
      stderr: "pipe",
    });
    expect(built.exitCode, built.stderr.toString()).toBe(0);
  };

  const crash = async (name: string, env: Record<string, string> = {}) => {
    writeFileSync(log, "");
    const proc = Bun.spawn([join(dir, name)], { stdout: "pipe", stderr: "pipe", env: { PATH: bin, ...env } });
    //? The stand-in holds this pipe too: its end is the end of both.
    const told = await new Response(proc.stderr).text();
    expect(told).toContain("Segmentation fault at address 0x8");
    return { told, uploads: readFileSync(log, "utf8").split("\n").filter(Boolean).length };
  };

  beforeAll(() => {
    mkdirSync(bin);
    writeFileSync(join(bin, "curl"), `#!/bin/sh\nprintf '%s\\n' "$*" >> '${log}'\n`);
    chmodSync(join(bin, "curl"), 0o755);
    compile("akan-test-plain", `import { read } from "bun:ffi";\nread.u8(8 as never, 0);\n`);
    //? startMain ends here at its missing resources, before it needs the shell library: the crash comes after it began.
    compile(
      "akan-test-app",
      `import { read } from "bun:ffi";
import { startMain } from ${JSON.stringify(join(SRC, "main.ts"))};
process.on("exit", () => void read.u8(8 as never, 0));
await startMain("");
`,
    );
  }, 60_000);

  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  test("uploads a report as Bun ships it", async () => {
    expect((await crash("akan-test-plain")).uploads).toBe(1);
  }, 30_000);

  test("uploads none once the app has begun", async () => {
    const { told, uploads } = await crash("akan-test-app");
    expect(told).toContain("cannot read app resources");
    expect(uploads).toBe(0);
  }, 30_000);

  test("uploads one when the person asked for it", async () => {
    expect((await crash("akan-test-app", { BUN_ENABLE_CRASH_REPORTING: "1" })).uploads).toBe(1);
  }, 30_000);
});
