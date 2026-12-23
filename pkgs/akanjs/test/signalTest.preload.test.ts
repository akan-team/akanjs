import { describe, expect, test } from "bun:test";
import path from "node:path";

const probe = async (env: Record<string, string>) => {
  const inherited = Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith("AKAN_TEST_")));
  const args = ["--isolate", "--timeout", "100", "--preload", "./test/signalTest.preload.ts"];
  const proc = Bun.spawn(["bun", "test", ...args, "./test/slowSetupProbe.fixture.ts"], {
    cwd: path.resolve(import.meta.dir, ".."),
    env: { ...inherited, ...env },
    stdout: "pipe",
    stderr: "pipe",
  });
  const [text, exitCode] = await Promise.all([new Response(proc.stderr).text(), proc.exited]);
  return { text: Bun.stripANSI(text), exitCode };
};

describe("signalTest.preload", () => {
  test("lets a signal test's set-up outlast the limit bun gives a hook, and no other test's", async () => {
    const [signal, plain] = await Promise.all([probe({ AKAN_TEST_SIGNAL: "1" }), probe({})]);

    expect(signal.text).toContain("1 pass");
    expect(signal.exitCode).toBe(0);
    expect(plain.text).toContain("timed out");
    expect(plain.exitCode).not.toBe(0);
  }, 30_000);
});
