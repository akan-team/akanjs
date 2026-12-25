import { Database } from "bun:sqlite";
import { afterEach, describe, expect, test } from "bun:test";
import path from "node:path";
import type { AkanIpcMessage } from "akanjs/service";
import { ConformanceEnv } from "../test/conformance";

const packageDir = path.join(import.meta.dir, "..");
const instance = path.join(import.meta.dir, "jobAtStop.instance.ts");
const publicEnv = {
  AKAN_PUBLIC_APP_NAME: "crossTest",
  AKAN_PUBLIC_REPO_NAME: "akan",
  AKAN_PUBLIC_SERVE_DOMAIN: "example.com",
  AKAN_PUBLIC_ENV: "testing",
  AKAN_PUBLIC_OPERATION_MODE: "local",
  SERVER_MODE: "all",
  NODE_ENV: "test",
};
const storageIn = (dir: string) => ({
  AKAN_TEST_INSTANCE_ENV: JSON.stringify({
    workspaceRoot: dir,
    solid: { filePath: path.join(dir, "solid.db"), queuePollIntervalMs: 50 },
    database: { sqlite: { filePath: path.join(dir, "app.db"), journalMode: "WAL", busyTimeoutMs: 5000 } },
  }),
  AKAN_RUNTIME_DIR: path.join(dir, "runtime"),
});
const freePort = async () => {
  const probe = Bun.serve({ port: 0, fetch: () => new Response() });
  const { port } = probe;
  await probe.stop(true);
  return String(port);
};
const until = async (met: () => boolean | Promise<boolean>, ms = 45_000) => {
  const deadline = Date.now() + ms;
  while (!(await met())) {
    if (Date.now() > deadline) throw new Error(`condition not met within ${ms}ms`);
    await Bun.sleep(20);
  }
};

describe("a server whose job outlasts its stop puts it back, cleans up and ends by itself", () => {
  const cleanups: (() => Promise<unknown>)[] = [];
  afterEach(async () => {
    for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
  });

  const place = async () => {
    const { dir, remove } = await ConformanceEnv.tempDir("akan-job-at-stop-process");
    cleanups.push(remove);
    const log = path.join(dir, "log");
    return {
      dir,
      env: { ...publicEnv, ...storageIn(dir), JOB_AT_STOP_LOG: log },
      said: async () => {
        const text = await Bun.file(log)
          .text()
          .catch(() => "");
        return text.split("\n").filter(Boolean);
      },
      job: () => {
        const db = new Database(path.join(dir, "solid.db"), { readonly: true });
        try {
          return db.query(`SELECT "status", "attempts" FROM "_akan_solid_jobs"`).get();
        } finally {
          db.close();
        }
      },
    };
  };
  const run = (
    args: string[],
    env: Record<string, string | undefined>,
    ipc?: (message: AkanIpcMessage) => void,
  ): Bun.Subprocess => {
    const proc = Bun.spawn(["bun", ...args], {
      cwd: packageDir,
      env: { ...ConformanceEnv.isolatedProcessEnv(), ...env },
      stdout: "ignore",
      stderr: "ignore",
      ...(ipc ? { ipc } : {}),
    });
    cleanups.push(async () => {
      proc.kill("SIGKILL");
      await proc.exited;
    });
    return proc;
  };
  const ended = { said: ["run 1", "tidied", "exit 0"], job: { status: "pending", attempts: 0 } };

  test("behind a gateway that waits for less than the server's own timeout", async () => {
    const { env, said, job } = await place();
    const script = `import { AkanApp } from ${JSON.stringify(path.join(import.meta.dir, "akanApp.ts"))};
      await new AkanApp(${JSON.stringify(instance)}, { replica: "0,0,1", port: 0 }).start();`;
    const gateway = run(["-e", script], {
      ...env,
      AKAN_SHUTDOWN_TIMEOUT_MS: "8000",
      AKAN_CHILD_SHUTDOWN_WAIT_MS: "1500",
      AKAN_STOP_NOTICE_MS: "0",
    });
    await until(async () => (await said()).includes("run 1"));
    gateway.kill("SIGTERM");
    await gateway.exited;
    expect({ said: await said(), job: job() }).toEqual(ended);
  }, 60_000);

  test.each([["answers nobody any more"], ["still answers a caller when its time for that is up"]])(
    "in a host that %s",
    async (how) => {
      const app = await place();
      const host = await place();
      const port = await freePort();
      const proc = run([path.join(import.meta.dir, "hosted", "hostedHost.instance.ts")], {
        ...host.env,
        PORT: port,
        AKAN_SHUTDOWN_TIMEOUT_MS: "2400",
        HOSTED_HOST_APPS: JSON.stringify({
          cross: { dir: packageDir, entry: instance, startTimeoutMs: 45_000, env: app.env },
        }),
      });
      const origin = `http://localhost:${port}`;
      await until(async () => {
        await fetch(`${origin}/apps/cross/api/x`).catch(() => undefined);
        return (await app.said()).includes("run 1");
      });
      if (how.startsWith("still")) {
        const body = new ReadableStream({ start: (controller) => controller.enqueue(new TextEncoder().encode("{")) });
        const headers = { "content-type": "application/json" };
        void fetch(`${origin}/api/crossItem/dropCrossAnswer`, { method: "POST", headers, body }).catch(() => undefined);
        await Bun.sleep(200);
      }
      const since = performance.now();
      proc.kill("SIGTERM");
      await proc.exited;
      expect(performance.now() - since).toBeLessThan(4_000);
      expect({ said: await app.said(), job: app.job() }).toEqual(ended);
    },
    60_000,
  );

  const replica = async (ownMs: string) => {
    const { dir, env, said, job } = await place();
    const ready = Promise.withResolvers<void>();
    const socketPath = path.join(dir, "replica.sock");
    const proc = run(
      [instance],
      { ...env, AKAN_CHILD_SOCKET: socketPath, AKAN_CHILD_WS_PORT: "", AKAN_SHUTDOWN_TIMEOUT_MS: ownMs },
      (message) => {
        if (message.type === "ready") ready.resolve();
      },
    );
    await ready.promise;
    await until(async () => (await said()).includes("run 1"));
    return { proc, said, job, socketPath };
  };

  test("told ahead of the stop, while it goes on answering", async () => {
    const { proc, said, job, socketPath } = await replica("30000");
    proc.send({ type: "leaving", killAt: Date.now() + 1_000 } satisfies AkanIpcMessage);
    await until(() => (job() as { status: string }).status === "pending", 3_000);
    const answered = await fetch("http://replica/api/crossItem/crossHostRoleOrNone", { unix: socketPath });
    expect(await answered.json()).toBe("none");
    proc.send({ type: "shutdown", killAt: Date.now() + 1_000 } satisfies AkanIpcMessage);
    await proc.exited;
    expect({ said: await said(), job: job() }).toEqual(ended);
  }, 60_000);

  test("told all at once and twice, the second time with less time", async () => {
    const { proc, said, job } = await replica("30000");
    const since = performance.now();
    for (const ms of [20_000, 1_000])
      for (const type of ["leaving", "shutdown"] as const)
        proc.send({ type, killAt: Date.now() + ms } satisfies AkanIpcMessage);
    await proc.exited;
    expect(performance.now() - since).toBeLessThan(2_000);
    expect({ said: await said(), job: job() }).toEqual(ended);
  }, 60_000);

  test("by a parent that names no time, within its own timeout", async () => {
    const { proc, said, job } = await replica("1600");
    proc.send({ type: "leaving" } satisfies AkanIpcMessage);
    await Bun.sleep(900);
    expect(job()).toEqual({ status: "running", attempts: 1 });
    proc.send({ type: "shutdown", signal: "SIGTERM" } satisfies AkanIpcMessage);
    await proc.exited;
    expect({ said: await said(), job: job() }).toEqual(ended);
  }, 60_000);
});
