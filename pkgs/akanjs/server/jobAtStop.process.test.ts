import { Database } from "bun:sqlite";
import { afterEach, describe, expect, test } from "bun:test";
import path from "node:path";
import type { AkanIpcMessage } from "akanjs/service";
import { ConformanceEnv } from "../test/conformance";
import { hasPosixSignals } from "./lifecycle/hostPlatform";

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
    const textOf = async (file: string) =>
      await Bun.file(file)
        .text()
        .catch(() => "");
    return {
      dir,
      env: { ...publicEnv, ...storageIn(dir), JOB_AT_STOP_LOG: log },
      said: async () => (await textOf(log)).split("\n").filter(Boolean),
      wayOut: async () => await textOf(`${log}.way-out`),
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
      //? The server logs to stdout; stderr is where Bun reports a crash of its own.
      stderr: ipc ? "inherit" : "ignore",
      ...(ipc ? { ipc } : {}),
    });
    cleanups.push(async () => {
      proc.kill("SIGKILL");
      await proc.exited;
    });
    return proc;
  };
  const ended = { said: ["run 1", "tidied", "exit 0"], job: { status: "pending", attempts: 0 } };
  //? Windows ends what Bun started as soon as the process that started it is gone (a job object), so nobody is left to
  //? put the job back: it runs again, or fails as stalled, once its lease is over.
  const parentKilled = async ({ said, job }: Pick<Awaited<ReturnType<typeof place>>, "said" | "job">) => {
    if (hasPosixSignals()) await until(async () => (await said()).includes("exit 0"), 4_000);
    else await Bun.sleep(1_000);
    const lost = { said: ["run 1"], job: { status: "running", attempts: 1 } };
    expect({ said: await said(), job: job() }).toEqual(hasPosixSignals() ? ended : lost);
  };
  //? On Windows a signal runs no handler, so there a gateway stops at the loss of its host, and a host when told to.
  const parent = hasPosixSignals() ? undefined : () => undefined;
  const gatewayOver = async ({ env, said }: Awaited<ReturnType<typeof place>>, ms: { own: string; wait: string }) => {
    const script = `import { AkanApp } from ${JSON.stringify(path.join(import.meta.dir, "akanApp.ts"))};
      await new AkanApp(${JSON.stringify(instance)}, { replica: "0,0,1", port: 0 }).start();`;
    const stopMs = { AKAN_SHUTDOWN_TIMEOUT_MS: ms.own, AKAN_CHILD_SHUTDOWN_WAIT_MS: ms.wait, AKAN_STOP_NOTICE_MS: "0" };
    const gateway = run(["-e", script], { ...env, ...stopMs }, parent);
    await until(async () => (await said()).includes("run 1"));
    return gateway;
  };
  const hostOver = async (app: Awaited<ReturnType<typeof place>>, appEnv: Record<string, string> = {}) => {
    const { env } = await place();
    const port = await freePort();
    const apps = {
      cross: { dir: packageDir, entry: instance, startTimeoutMs: 45_000, env: { ...app.env, ...appEnv } },
    };
    const host = run(
      [path.join(import.meta.dir, "hosted", "hostedHost.instance.ts")],
      { ...env, PORT: port, AKAN_SHUTDOWN_TIMEOUT_MS: "2400", HOSTED_HOST_APPS: JSON.stringify(apps) },
      parent,
    );
    const origin = `http://localhost:${port}`;
    await until(async () => {
      await fetch(`${origin}/apps/cross/api/x`).catch(() => undefined);
      return (await app.said()).includes("run 1");
    });
    return { host, origin };
  };

  test("behind a gateway that waits for less than the server's own timeout", async () => {
    const server = await place();
    const gateway = await gatewayOver(server, { own: "8000", wait: "1500" });
    if (parent) gateway.disconnect();
    else gateway.kill("SIGTERM");
    await gateway.exited;
    expect({ said: await server.said(), job: server.job() }).toEqual(ended);
  }, 60_000);

  test("behind a gateway that is killed, except on Windows", async () => {
    const server = await place();
    const gateway = await gatewayOver(server, { own: "1600", wait: "1500" });
    gateway.kill("SIGKILL");
    await gateway.exited;
    await parentKilled(server);
  }, 60_000);

  test("in a host that is killed, except on Windows", async () => {
    const app = await place();
    const { host } = await hostOver(app, { AKAN_SHUTDOWN_TIMEOUT_MS: "1600" });
    host.kill("SIGKILL");
    await host.exited;
    await parentKilled(app);
  }, 60_000);

  test.each([["answers nobody any more"], ["still answers a caller when its time for that is up"]])(
    "in a host that %s",
    async (how) => {
      const app = await place();
      const { host, origin } = await hostOver(app);
      if (how.startsWith("still")) {
        const body = new ReadableStream({ start: (controller) => controller.enqueue(new TextEncoder().encode("{")) });
        const headers = { "content-type": "application/json" };
        void fetch(`${origin}/api/crossItem/dropCrossAnswer`, { method: "POST", headers, body }).catch(() => undefined);
        await Bun.sleep(200);
      }
      const since = performance.now();
      if (parent) host.send({ type: "shutdown", signal: "SIGTERM" } satisfies AkanIpcMessage);
      else host.kill("SIGTERM");
      await host.exited;
      expect(performance.now() - since).toBeLessThan(4_000);
      expect({ said: await app.said(), job: app.job() }).toEqual(ended);
    },
    60_000,
  );

  const replica = async (ownMs: string) => {
    const { dir, env, said, wayOut, job } = await place();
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
    const expectLeftByItself = async () => {
      await proc.exited;
      const left = { said: await said(), job: job(), code: proc.exitCode, signal: proc.signalCode };
      expect(left, await wayOut()).toEqual({ ...ended, code: 0, signal: null });
    };
    return { proc, expectLeftByItself, job, socketPath };
  };

  test("told ahead of the stop, while it goes on answering", async () => {
    const { proc, expectLeftByItself, job, socketPath } = await replica("30000");
    proc.send({ type: "leaving", killAt: Date.now() + 1_000 } satisfies AkanIpcMessage);
    await until(() => (job() as { status: string }).status === "pending", 3_000);
    const answered = await fetch("http://replica/api/crossItem/crossHostRoleOrNone", { unix: socketPath });
    expect(await answered.json()).toBe("none");
    proc.send({ type: "shutdown", killAt: Date.now() + 1_000 } satisfies AkanIpcMessage);
    await expectLeftByItself();
  }, 60_000);

  test("told all at once and twice, the second time with less time", async () => {
    const { proc, expectLeftByItself } = await replica("30000");
    const since = performance.now();
    for (const ms of [20_000, 1_000])
      for (const type of ["leaving", "shutdown"] as const)
        proc.send({ type, killAt: Date.now() + ms } satisfies AkanIpcMessage);
    await expectLeftByItself();
    expect(performance.now() - since).toBeLessThan(2_000);
  }, 60_000);

  test("by a parent that names no time, within its own timeout", async () => {
    const { proc, expectLeftByItself, job } = await replica("1600");
    proc.send({ type: "leaving" } satisfies AkanIpcMessage);
    await Bun.sleep(900);
    expect(job()).toEqual({ status: "running", attempts: 1 });
    proc.send({ type: "shutdown", signal: "SIGTERM" } satisfies AkanIpcMessage);
    await expectLeftByItself();
  }, 60_000);
});
