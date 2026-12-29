import { describe, expect, test } from "bun:test";
import { join } from "node:path";
import { CodeProcessGroup } from "./CodeProcessGroup";
import { OsSandbox } from "./OsSandbox";

describe("CodeProcessGroup", () => {
  test.skipIf(process.platform === "win32")(
    "a command that exited is not reported as timed out while a leftover child still holds its pipes",
    async () => {
      const result = await CodeProcessGroup.run(["bash", "-c", "sleep 1 & exit 0"], {
        cwd: process.cwd(),
        env: process.env,
        onData: () => undefined,
        timeoutMs: 100,
      });
      expect(result).toEqual({ exitCode: 0, timedOut: false, aborted: false });
    },
  );
});

const alive = (pid: number) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

const gone = async (pid: number) => {
  for (let i = 0; i < 200 && alive(pid); i++) await Bun.sleep(50);
  return !alive(pid);
};

const startWithGrandchild = async (options: { signal?: AbortSignal } = {}) => {
  let out = "";
  const pidSeen = Promise.withResolvers<number>();
  const done = CodeProcessGroup.run(["bash", "-c", "sleep 30 & echo $!; wait"], {
    cwd: process.cwd(),
    env: process.env,
    signal: options.signal,
    onData: (chunk) => {
      out += chunk.toString();
      if (out.includes("\n")) pidSeen.resolve(Number(out.trim()));
    },
  });
  return { pid: await pidSeen.promise, done };
};

describe.skipIf(process.platform === "win32")("CodeProcessGroup shutdown", () => {
  test("killAll ends a background grandchild of a live command", async () => {
    const { pid, done } = await startWithGrandchild();
    expect(alive(pid)).toBe(true);
    CodeProcessGroup.killAll({ exiting: true });
    await done;
    expect(await gone(pid)).toBe(true);
  });

  test("killAll without exiting terminates the group", async () => {
    const { pid, done } = await startWithGrandchild();
    CodeProcessGroup.killAll();
    await done;
    expect(await gone(pid)).toBe(true);
  });

  test("an aborted turn ends the commands it started", async () => {
    const controller = new AbortController();
    const { pid, done } = await startWithGrandchild({ signal: controller.signal });
    controller.abort();
    expect((await done).aborted).toBe(true);
    expect(await gone(pid)).toBe(true);
  });

  for (const name of ["SIGTERM", "SIGHUP", "SIGINT"] as const) {
    test(`${name} to the process ends the group and the process dies of the signal`, async () => {
      const child = Bun.spawn(["bun", join(import.meta.dir, "CodeProcessGroup.fixture.ts")], {
        stdout: "pipe",
        stderr: "ignore",
      });
      const reader = child.stdout.getReader();
      const { value } = await reader.read();
      const pid = Number(
        Buffer.from(value ?? [])
          .toString()
          .trim(),
      );
      expect(alive(pid)).toBe(true);
      child.kill(name);
      await child.exited;
      expect(child.signalCode).toBe(name);
      expect(await gone(pid)).toBe(true);
    });
  }

  test("a host that handles SIGTERM keeps its own exit and the group still ends", async () => {
    const child = Bun.spawn(["bun", join(import.meta.dir, "CodeProcessGroup.fixture.ts"), "handled"], {
      stdout: "pipe",
      stderr: "ignore",
    });
    const reader = child.stdout.getReader();
    const { value } = await reader.read();
    const pid = Number(
      Buffer.from(value ?? [])
        .toString()
        .trim(),
    );
    child.kill("SIGTERM");
    expect(await child.exited).toBe(143);
    expect(await gone(pid)).toBe(true);
  });
});

describe("OsSandbox.env", () => {
  test("passes the Windows system variables a child needs there, and nothing secret", () => {
    const env = OsSandbox.env({
      TMPDIR: "/var/folders/x/T/",
      TEMP: "C:\\Temp",
      SystemRoot: "C:\\Windows",
      PATHEXT: ".COM;.EXE",
      LOCALAPPDATA: "C:\\Users\\u\\AppData\\Local",
      ANTHROPIC_API_KEY: "placeholder",
      HTTPS_PROXY: "http://user:placeholder@proxy:8080",
    });
    expect(env).toEqual({
      TEMP: "C:\\Temp",
      SystemRoot: "C:\\Windows",
      PATHEXT: ".COM;.EXE",
      LOCALAPPDATA: "C:\\Users\\u\\AppData\\Local",
    });
  });
});
