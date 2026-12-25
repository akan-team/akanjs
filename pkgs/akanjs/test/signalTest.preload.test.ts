import { describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { TestFolders } from "./testFolders";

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
    const { dir: developer } = TestFolders.make("akan-developer");
    const env = { AKAN_TEST_SIGNAL: "1", AKAN_SQLITE_DIR: developer, PROBE_DEVELOPER_DIR: developer };
    const { text, exitCode } = await probe(env, "dataDirProbe");
    const used = text.match(/DATA_DIR (.+)/)?.[1] ?? "";

    expect(text).toContain("1 pass");
    expect(exitCode).toBe(0);
    expect(used).toContain("akan-data-");
    expect(existsSync(used)).toBe(false);
    expect(readdirSync(developer)).toEqual([]);
  }, 30_000);

  test("runs the app's set-up file before each signal test file, sandboxed, and before no unit test", async () => {
    const app = mkdtempSync(path.join(tmpdir(), "akan-setup-"));
    const testing = JSON.stringify(path.join(import.meta.dir, "index.ts"));
    mkdirSync(path.join(app, "srvkit"));
    writeFileSync(
      path.join(app, "srvkit/signalTest.spec.ts"),
      `import { configureSignalTest } from ${testing};
process.env.PROBE_MODE = "central";
process.env.PROBE_DATA = process.env.AKAN_SQLITE_DIR;
configureSignalTest({ enableModules: ["probe"] });
export const refused = await fetch("https://example.test/").then(() => "", (error: Error) => error.message);
process.env.PROBE_REFUSED = refused;`,
    );
    const readsMode = (expected: string) =>
      `import { expect, test } from "bun:test";
test("reads", () => {
  expect(process.env.PROBE_MODE ?? "").toBe("${expected}");
  if (!"${expected}") return;
  expect(process.env.PROBE_DATA).toBe(process.env.AKAN_SQLITE_DIR);
  expect(process.env.PROBE_REFUSED).toContain("example.test");
  process.env.PROBE_MODE = "changed by a neighbour";
});`;
    writeFileSync(path.join(app, "a.signal.test.ts"), readsMode("central"));
    writeFileSync(path.join(app, "b.signal.test.ts"), readsMode("central"));
    writeFileSync(path.join(app, "c.test.ts"), readsMode(""));

    const preload = path.join(import.meta.dir, "signalTest.preload.ts");
    const args = ["--isolate", "--preload", preload];
    const proc = Bun.spawn([process.execPath, "test", ...args], {
      cwd: app,
      env: { ...process.env, AKAN_TEST_SIGNAL: "1", AKAN_TEST_LIVE: "0" },
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stderr, exitCode] = await Promise.all([new Response(proc.stderr).text(), proc.exited]);
    rmSync(app, { recursive: true, force: true });

    expect(stderr).toContain("3 pass");
    expect(exitCode).toBe(0);
  }, 30_000);
});
