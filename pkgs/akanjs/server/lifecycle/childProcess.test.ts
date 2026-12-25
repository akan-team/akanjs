import { describe, expect, test } from "bun:test";
import { AkanError } from "akanjs/base";
import { ChildProcess } from "./childProcess";
import { hasPosixSignals } from "./hostPlatform";

const run = (code: string, stdio: "pipe" | "ignore" = "ignore") =>
  Bun.spawn([process.execPath, "-e", code], { stdin: "ignore", stdout: stdio, stderr: "ignore" });
const ignoresSigterm = 'process.on("SIGTERM", () => {}); console.log("up"); setInterval(() => {}, 1000);';
const untilUp = async (proc: Bun.Subprocess<"ignore", "pipe", "ignore">) => {
  const reader = proc.stdout.getReader();
  await reader.read();
  reader.releaseLock();
};

describe("ChildProcess", () => {
  test("starts this executable on a script without the folder's .env, once, and a PATH bun by name", () => {
    const command = ChildProcess.selfCommand("/app/worker.js", "--queue", "mail");

    expect(command[0]).toBe(process.execPath);
    expect(command.filter((arg) => arg === "--no-env-file")).toHaveLength(1);
    expect(command.slice(-3)).toEqual(["/app/worker.js", "--queue", "mail"]);
    expect(command.indexOf("--no-env-file")).toBeLessThan(command.indexOf("/app/worker.js"));
    expect(ChildProcess.pathBunCommand("-e", "1")).toEqual(["bun", "-e", "1"]);
  });

  test("hands a child the few variables a process starts with, and the whole env only when asked", () => {
    process.env.AKAN_CHILD_PROCESS_TEST_SECRET = "s3cret";
    try {
      const bare = ChildProcess.env({ QUEUE: "mail", UNSET: undefined });
      expect(bare.QUEUE).toBe("mail");
      expect(bare.PATH).toBe(process.env.PATH);
      expect(bare.AKAN_CHILD_PROCESS_TEST_SECRET).toBeUndefined();
      expect(Object.keys(bare).every((key) => ["QUEUE", "UNSET", ...ChildProcess.startEnv].includes(key))).toBe(true);

      const inherited = ChildProcess.env({ QUEUE: "mail" }, { inherit: true });
      expect(inherited.AKAN_CHILD_PROCESS_TEST_SECRET).toBe("s3cret");
      expect(inherited.QUEUE).toBe("mail");
    } finally {
      delete process.env.AKAN_CHILD_PROCESS_TEST_SECRET;
    }
  });

  test("hands a child what this server was told about reports of a crashed Bun", () => {
    const before = process.env.BUN_ENABLE_CRASH_REPORTING;
    process.env.BUN_ENABLE_CRASH_REPORTING = "0";
    try {
      expect(ChildProcess.env().BUN_ENABLE_CRASH_REPORTING).toBe("0");
    } finally {
      if (before === undefined) delete process.env.BUN_ENABLE_CRASH_REPORTING;
      else process.env.BUN_ENABLE_CRASH_REPORTING = before;
    }
  });

  test("relays whole lines, a line split across chunks and a last line without a newline, skipping blank ones", async () => {
    const encoder = new TextEncoder();
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        for (const chunk of ["one\ntw", "o\n\n  \nthr", "ee"]) controller.enqueue(encoder.encode(chunk));
        controller.close();
      },
    });
    const lines: string[] = [];

    await ChildProcess.relayLines(stream, (line) => lines.push(line));

    expect(lines).toEqual(["one", "two", "three"]);
  });

  test("waits for ready, and fails with the caller's error on an early exit or a timeout", async () => {
    const wait = {
      timeoutMs: 5_000,
      exited: (how: string) => new AkanError("internalError", `exited ${how}`),
      timedOut: () => new AkanError("internalError", "timed out"),
    };
    const idle = run("setInterval(() => {}, 1000)");
    try {
      expect(await ChildProcess.untilReady(idle, Promise.resolve("ready"), wait)).toBe("ready");
      await expect(ChildProcess.untilReady(idle, new Promise(() => {}), { ...wait, timeoutMs: 20 })).rejects.toThrow(
        "timed out",
      );
    } finally {
      idle.kill("SIGKILL");
    }
    await expect(ChildProcess.untilReady(run("process.exit(3)"), new Promise(() => {}), wait)).rejects.toThrow(
      "exited 3",
    );
    const signalled = run("setInterval(() => {}, 1000)");
    signalled.kill("SIGKILL");
    await expect(ChildProcess.untilReady(signalled, new Promise(() => {}), wait)).rejects.toThrow("exited on SIGKILL");
  });

  test("stops a child that leaves when asked without the kill, and reports a signal as no exit code", async () => {
    const polite = run("setInterval(() => {}, 1000)");
    const kills: number[] = [];

    await ChildProcess.stop(polite, { killAfterMs: 5_000, kill: (proc) => kills.push(proc.pid) });

    expect(kills).toEqual([]);
    expect(polite.signalCode).toBe("SIGTERM");
    expect(ChildProcess.exitCodeOf(polite)).toBeNull();
    const done = run("process.exit(4)");
    await done.exited;
    expect(ChildProcess.exitCodeOf(done)).toBe(4);
  });

  test.skipIf(!hasPosixSignals())(
    "kills a child that ignores the ask once the wait is over, and falls back to SIGTERM when the ask throws",
    async () => {
      const stubborn = run(ignoresSigterm, "pipe");
      await untilUp(stubborn);
      const startedAt = performance.now();

      await ChildProcess.stop(stubborn, { killAfterMs: 150 });

      expect(stubborn.signalCode).toBe("SIGKILL");
      expect(performance.now() - startedAt).toBeGreaterThanOrEqual(140);

      const unreachable = run("setInterval(() => {}, 1000)");
      await ChildProcess.stop(unreachable, {
        ask: () => {
          throw new AkanError("internalError", "no channel");
        },
        killAfterMs: 5_000,
      });
      expect(unreachable.signalCode).toBe("SIGTERM");
    },
  );

  test("an armed kill is disarmed by the exit, and a Windows tree kill ends the child, by SIGKILL where taskkill is missing", async () => {
    const quick = run("setTimeout(() => {}, 50)");
    const kills: number[] = [];
    ChildProcess.killAfter(quick, 1_000, (proc) => kills.push(proc.pid));
    await quick.exited;
    await Bun.sleep(1_100);
    expect(kills).toEqual([]);

    const stubborn = run(ignoresSigterm, "pipe");
    await untilUp(stubborn);
    ChildProcess.forceKill(stubborn, "win32");
    await stubborn.exited;
    expect(stubborn.signalCode).toBe(hasPosixSignals() ? "SIGKILL" : null);
  });
});
