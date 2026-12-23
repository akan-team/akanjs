import { describe, expect, test } from "bun:test";
import { existsSync, mkdtempSync, readdirSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

const probe = async (env: Record<string, string>, fixture = "slowSetupProbe") => {
  const inherited = Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith("AKAN_TEST_")));
  const args = ["--isolate", "--timeout", "100", "--preload", "./test/signalTest.preload.ts"];
  const proc = Bun.spawn(["bun", "test", ...args, `./test/${fixture}.fixture.ts`], {
    cwd: path.resolve(import.meta.dir, ".."),
    env: { ...inherited, ...env },
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([
    new Response(proc.stdout).text(),
    new Response(proc.stderr).text(),
    proc.exited,
  ]);
  return { text: Bun.stripANSI(stdout + stderr), exitCode };
};

describe("signalTest.preload", () => {
  test("lets a signal test's set-up outlast the limit bun gives a hook, and no other test's", async () => {
    const [signal, plain] = await Promise.all([probe({ AKAN_TEST_SIGNAL: "1" }), probe({})]);

    expect(signal.text).toContain("1 pass");
    expect(signal.exitCode).toBe(0);
    expect(plain.text).toContain("timed out");
    expect(plain.exitCode).not.toBe(0);
  }, 30_000);

  test("gives a test file, and each server it starts, a data folder nobody else uses", async () => {
    const developer = mkdtempSync(path.join(tmpdir(), "akan-developer-"));
    const env = { AKAN_TEST_SIGNAL: "1", AKAN_SQLITE_DIR: developer, PROBE_DEVELOPER_DIR: developer };
    const { text, exitCode } = await probe(env, "dataDirProbe");
    const used = text.match(/DATA_DIR (.+)/)?.[1] ?? "";

    expect(text).toContain("1 pass");
    expect(exitCode).toBe(0);
    expect(used).toContain("akan-data-");
    expect(existsSync(used)).toBe(false);
    expect(readdirSync(developer)).toEqual([]);
  }, 30_000);
});
