import { Database } from "bun:sqlite";
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdir, rm } from "node:fs/promises";
import path from "node:path";
import type { AkanIpcMessage } from "akanjs/service";
import { ConformanceEnv } from "../../test/conformance";
import { TestPort } from "../../test/testPort";
import type { HostedAppSpec } from "./hostedApp";

interface Received {
  type: string;
  roomId?: string;
  subscribe?: boolean;
  data?: { op?: string; id?: string };
}

const packageDir = path.join(import.meta.dir, "..", "..");
const publicEnv = {
  AKAN_PUBLIC_APP_NAME: "crossTest",
  AKAN_PUBLIC_REPO_NAME: "akan",
  AKAN_PUBLIC_SERVE_DOMAIN: "example.com",
  AKAN_PUBLIC_ENV: "testing",
  AKAN_PUBLIC_OPERATION_MODE: "cloud",
  SERVER_MODE: "all",
  NODE_ENV: "test",
};
const storageOf = (dir: string) =>
  JSON.stringify({
    workspaceRoot: dir,
    solid: { filePath: path.join(dir, "solid.db") },
    database: { sqlite: { filePath: path.join(dir, "app.db"), journalMode: "WAL", busyTimeoutMs: 5000 } },
  });
const alive = (pid: number) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};
const until = async (met: () => boolean | Promise<boolean>, ms = 10_000) => {
  const deadline = Date.now() + ms;
  while (!(await met()) && Date.now() < deadline) await Bun.sleep(50);
  return await met();
};

describe("a server hosting another server", () => {
  let origin = "";
  let pidFile = "";
  let holdFile = "";
  let wakerDir = "";
  let tenantDir = "";
  let logPath = "";
  let host: Bun.Subprocess | null = null;
  let remove: (() => Promise<void>) | null = null;
  const pidOf = async () => Number(await Bun.file(pidFile).text());
  const call = async (route: string, body: object, headers: Record<string, string> = {}) =>
    await fetch(`${origin}${route}`, {
      method: "POST",
      headers: { "content-type": "application/json", ...headers },
      body: JSON.stringify(body),
    });

  beforeAll(async () => {
    const temp = await ConformanceEnv.tempDir("akan-hosted");
    remove = temp.remove;
    const hostDir = path.join(temp.dir, "host");
    const crossDir = path.join(temp.dir, "cross");
    wakerDir = path.join(temp.dir, "waker");
    tenantDir = path.join(temp.dir, "tenants");
    pidFile = path.join(crossDir, "pid");
    holdFile = path.join(crossDir, "hold");
    await mkdir(crossDir, { recursive: true });
    await Bun.write(holdFile, "");
    const apps: Record<string, HostedAppSpec> = {
      cross: {
        dir: packageDir,
        entry: "server/hosted/hostedApp.instance.ts",
        idleMs: 400,
        startTimeoutMs: 45_000,
        env: {
          ...publicEnv,
          AKAN_TEST_INSTANCE_ENV: storageOf(crossDir),
          AKAN_RUNTIME_DIR: path.join(crossDir, "runtime"),
          HOSTED_INSTANCE_HOLD_FILE: holdFile,
          HOSTED_INSTANCE_PID_FILE: pidFile,
        },
      },
      fake: { dir: import.meta.dir, entry: "hostedApp.fixture.ts" },
      shared: {
        dir: packageDir,
        entry: "server/hosted/hostedApp.instance.ts",
        idleMs: 300,
        startTimeoutMs: 45_000,
        env: {
          ...publicEnv,
          AKAN_TEST_INSTANCE_ENV: storageOf(path.join(tenantDir, "{tenant}")),
          AKAN_RUNTIME_DIR: path.join(tenantDir, "{tenant}", "runtime"),
          HOSTED_INSTANCE_PID_FILE: path.join(tenantDir, "{tenant}", "pid"),
        },
      },
      waker: {
        dir: packageDir,
        entry: "server/hosted/hostedApp.instance.ts",
        idleMs: 300,
        startTimeoutMs: 45_000,
        env: {
          ...publicEnv,
          AKAN_TEST_INSTANCE_ENV: storageOf(wakerDir),
          AKAN_RUNTIME_DIR: path.join(wakerDir, "runtime"),
          HOSTED_INSTANCE_WAKE_IN_MS: "6000",
          HOSTED_INSTANCE_PID_FILE: path.join(wakerDir, "pid"),
        },
      },
    };
    const port = TestPort.next();
    logPath = path.join(temp.dir, "host.log");
    host = Bun.spawn(["bun", path.join(import.meta.dir, "hostedHost.instance.ts")], {
      cwd: packageDir,
      env: {
        ...ConformanceEnv.isolatedProcessEnv(),
        ...publicEnv,
        AKAN_TEST_INSTANCE_ENV: storageOf(hostDir),
        AKAN_RUNTIME_DIR: path.join(hostDir, "runtime"),
        HOSTED_HOST_APPS: JSON.stringify(apps),
        PORT: String(port),
      },
      stdout: Bun.file(logPath),
      stderr: Bun.file(`${logPath}.err`),
    });
    const logged = async () =>
      `${await Bun.file(`${logPath}.err`)
        .text()
        .catch(() => "")}${await Bun.file(logPath)
        .text()
        .catch(() => "")}`;
    if (!(await until(async () => (await logged()).includes("ready") || host?.exitCode !== null, 45_000)))
      throw new Error(`the host did not start:\n${(await logged()).slice(-2000)}`);
    if (host.exitCode !== null) throw new Error(`the host exited:\n${(await logged()).slice(-2000)}`);
    origin = `http://localhost:${port}`;
  }, 60_000);

  afterAll(async () => {
    host?.kill();
    await host?.exited;
    await remove?.();
  });

  test("answers its own endpoints beside the apps, and refuses from admit", async () => {
    expect((await call("/api/crossItem/createCrossItem", { data: { title: "Own", category: "host" } })).status).toBe(
      200,
    );
    expect((await call("/apps/fake/api/x", {}, { "x-refuse": "1" })).status).toBe(403);
    const echoed = (await (await call("/apps/fake/api/x?y=1", { a: 1 })).json()) as { path: string; body: string };
    expect(echoed).toMatchObject({ path: "/api/x?y=1", body: '{"a":1}' });
    expect((await fetch(`${origin}/apps/none/api`)).status).toBe(404);
  }, 30_000);

  test.concurrent("relays a hosted server's endpoints and its live socket, and stops it once its held work ends", async () => {
    const socket = new WebSocket(`${origin.replace("http", "ws")}/apps/cross/api/ws`);
    const received: Received[] = [];
    socket.addEventListener("message", (event) => received.push(JSON.parse(String(event.data)) as Received));
    await new Promise((resolve, reject) => {
      socket.addEventListener("open", resolve);
      socket.addEventListener("error", reject);
    });
    socket.send(JSON.stringify({ key: "crossItemLiveInCategory", data: ["news"], subscribe: true }));
    expect(await until(() => received.length > 0)).toBe(true);
    expect(received.shift()).toMatchObject({ type: "sub", subscribe: true });
    const created = await call("/apps/cross/api/crossItem/createCrossItem", {
      data: { title: "Scoop", category: "news" },
    });
    expect(created.status).toBe(200);
    const { id } = (await created.json()) as { id: string };
    expect(await until(() => received.some((message) => message.type === "pub"))).toBe(true);
    expect(received.find((message) => message.type === "pub")).toMatchObject({ data: { op: "enter", id } });

    const firstPid = await pidOf();
    expect(alive(firstPid)).toBe(true);
    socket.close();
    await Bun.sleep(1_200);
    expect(alive(firstPid)).toBe(true);
    await rm(holdFile);
    expect(await until(() => !alive(firstPid))).toBe(true);

    const again = await call("/apps/cross/api/crossItem/createCrossItem", {
      data: { title: "Late", category: "news" },
    });
    expect(again.status).toBe(200);
    expect(alive(await pidOf())).toBe(true);
  }, 60_000);

  test.concurrent("runs one app as a server per tenant its host names, each on that tenant's own database", async () => {
    const stored = (tenant: string) => {
      const db = new Database(path.join(tenantDir, tenant, "app.db"), { readonly: true });
      try {
        const tables = db.query("SELECT name FROM sqlite_master WHERE type = 'table'").all() as { name: string }[];
        return JSON.stringify(tables.map(({ name }) => db.query(`SELECT * FROM "${name}"`).all()));
      } finally {
        db.close();
      }
    };
    const pidIn = async (tenant: string) => Number(await Bun.file(path.join(tenantDir, tenant, "pid")).text());
    for (const tenant of ["acme", "zeta"]) {
      const created = await call(`/apps/shared/api/crossItem/createCrossItem?org=${tenant}`, {
        data: { title: `Only ${tenant}`, category: "news" },
      });
      expect(created.status).toBe(200);
    }
    const [acme, zeta] = [await pidIn("acme"), await pidIn("zeta")];
    expect(acme).not.toBe(zeta);
    expect(await until(() => !alive(acme) && !alive(zeta), 20_000)).toBe(true);
    expect([stored("acme").includes("Only acme"), stored("acme").includes("Only zeta")]).toEqual([true, false]);
    expect([stored("zeta").includes("Only zeta"), stored("zeta").includes("Only acme")]).toEqual([true, false]);
  }, 60_000);

  test.concurrent("starts a stopped server again for the time it said it has work", async () => {
    const pidPath = path.join(wakerDir, "pid");
    const created = await call("/apps/waker/api/crossItem/createCrossItem", {
      data: { title: "Due", category: "news" },
    });
    expect(created.status).toBe(200);
    const firstPid = Number(await Bun.file(pidPath).text());
    expect(await until(() => !alive(firstPid), 20_000)).toBe(true);
    //? By its file, not its number: Windows gives the number of a process that ended to a later one.
    await Bun.file(pidPath).delete();
    if (!(await until(async () => await Bun.file(pidPath).exists(), 20_000)))
      throw new Error(`the app was not started again:\n${(await Bun.file(logPath).text()).slice(-2000)}`);
  }, 60_000);

  test("hands an endpoint the caller its host named, and nothing the caller claimed itself", async () => {
    const forged = Buffer.from(JSON.stringify({ role: "admin" })).toString("base64url");
    const claims = { "x-akan-host-context": forged, "x-akan-host-token": "guess" };
    const ask = async (route: string) => await fetch(`${origin}${route}`, { headers: claims });
    const named = await ask("/apps/cross/api/crossItem/crossHostRole?as=member");
    expect([named.status, await named.json()]).toEqual([200, "member"]);
    expect((await ask("/apps/cross/api/crossItem/crossHostRole")).status).toBe(401);
    expect(await (await ask("/apps/cross/api/crossItem/crossHostRoleOrNone")).json()).toBe("none");
    expect(await (await ask("/api/crossItem/crossHostRoleOrNone?as=member")).json()).toBe("none");
  }, 30_000);

  test("names a caller by address to a hosted server's socket message", async () => {
    const socket = new WebSocket(`${origin.replace("http", "ws")}/apps/cross/api/ws`, {
      headers: { "x-forwarded-for": "203.0.113.9" },
    } as unknown as string[]);
    const answer = new Promise<unknown>((resolve, reject) => {
      socket.onmessage = (event) => resolve(JSON.parse(String(event.data)));
      socket.onerror = () => reject(new Error("the socket failed"));
    });
    socket.onopen = () => socket.send(JSON.stringify({ key: "crossCallerAddress", data: [] }));
    try {
      expect(await answer).toMatchObject({ key: "crossCallerAddress", data: "203.0.113.9" });
    } finally {
      socket.close();
    }
  }, 30_000);

  test("reaches a hosted server's MCP endpoint under its path, with the tools of that server", async () => {
    const rpc = async (method: string, params: object) => {
      const res = await fetch(`${origin}/apps/cross/mcp?as=member`, {
        method: "POST",
        headers: { "content-type": "application/json", accept: "application/json, text/event-stream" },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
      });
      return { status: res.status, text: await res.text() };
    };
    const opened = await rpc("initialize", {
      protocolVersion: "2025-11-25",
      capabilities: {},
      clientInfo: { name: "probe", version: "0" },
    });
    expect(opened.status).toBe(200);
    expect(opened.text).toContain('"serverInfo"');
    const listed = await rpc("tools/list", {});
    expect(listed.status).toBe(200);
    expect(listed.text).toContain("crossHostRole");
    const called = await rpc("tools/call", { name: "crossHostRole", arguments: {} });
    expect(called.text).toContain("member");
  }, 60_000);

  test("says that a caller it let through to a hosted server's MCP endpoint has nowhere to sign in", async () => {
    const list = async (query: string) => {
      const res = await fetch(`${origin}/apps/cross/mcp${query}`, {
        method: "POST",
        headers: { "content-type": "application/json", accept: "application/json, text/event-stream" },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
      });
      return await res.text();
    };
    const said = async () => (await Bun.file(logPath).text()).split("publishes 1 guarded MCP tool(s) at").length - 1;
    expect(await list("?as=member")).toContain("crossForNamed");
    expect(await said()).toBe(0);
    expect(await list("")).not.toContain("crossForNamed");
    await list("");
    expect(await until(async () => (await said()) === 1)).toBe(true);
    const unconfigured = (await Bun.file(logPath).text())
      .split("\n")
      .filter((line) => line.includes("no authorization server is configured"));
    expect(unconfigured.map((line) => line.includes("[cross]"))).toEqual([false]);
  }, 60_000);

  test("as a gateway's replica, names its app paths and relays a socket that reaches its socket port", async () => {
    const temp = await ConformanceEnv.tempDir("akan-hosted-replica");
    const wsPort = TestPort.next();
    const socketPath = path.join(temp.dir, "replica.sock");
    const ready = Promise.withResolvers<Extract<AkanIpcMessage, { type: "ready" }>>();
    const replica = Bun.spawn(["bun", path.join(import.meta.dir, "hostedHost.instance.ts")], {
      cwd: packageDir,
      env: {
        ...ConformanceEnv.isolatedProcessEnv(),
        ...publicEnv,
        AKAN_TEST_INSTANCE_ENV: storageOf(temp.dir),
        AKAN_RUNTIME_DIR: path.join(temp.dir, "runtime"),
        HOSTED_HOST_APPS: JSON.stringify({ fake: { dir: import.meta.dir, entry: "hostedApp.fixture.ts" } }),
        AKAN_CHILD_SOCKET: socketPath,
        AKAN_CHILD_WS_PORT: String(wsPort),
      },
      stdout: "ignore",
      stderr: "inherit",
      ipc: (message: AkanIpcMessage) => {
        if (message.type === "ready") ready.resolve(message);
      },
    });
    try {
      const message = await Promise.race([ready.promise, replica.exited.then(() => null)]);
      expect(message?.hostedPaths).toEqual(["/apps"]);
      const answered = await fetch("http://akan-child/apps/fake/api/x", { unix: socketPath });
      expect(((await answered.json()) as { path: string }).path).toBe("/api/x");
      const port = message?.wsUpstream?.type === "tcp" ? message.wsUpstream.port : wsPort;
      const socket = new WebSocket(`ws://127.0.0.1:${port}/apps/fake/api/ws`, {
        headers: { host: "akan-child" },
      } as unknown as string[]);
      const first = await new Promise<string>((resolve, reject) => {
        socket.onmessage = (event) => resolve(String(event.data));
        socket.onerror = reject;
        socket.onclose = (event) => reject(new Error(`closed ${event.code}`));
      });
      expect(first).toBe("open:/api/ws");
      socket.close();
    } finally {
      replica.kill();
      await replica.exited;
      await temp.remove();
    }
  }, 60_000);

  test("takes its apps down with it", async () => {
    await call("/apps/cross/api/crossItem/createCrossItem", { data: { title: "Last", category: "news" } });
    const pid = await pidOf();
    expect(alive(pid)).toBe(true);
    host?.kill("SIGTERM");
    await host?.exited;
    expect(await until(() => !alive(pid))).toBe(true);
  }, 60_000);
});
