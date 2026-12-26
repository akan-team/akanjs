import { afterEach, describe, expect, test } from "bun:test";
import { createConnection, type Socket } from "node:net";
import path from "node:path";
import { ConformanceEnv } from "../../test/conformance";
import { SocketCaps } from "./socketCaps";

const envKeys = ["AKAN_MAX_WEBSOCKETS", "AKAN_MAX_WEBSOCKETS_PER_IP"] as const;
afterEach(() => {
  for (const key of envKeys) delete process.env[key];
});

/** What an upgrade is answered, and the socket it opened. */
const upgrade = (port: number, pathname: string) =>
  new Promise<{ status: number; socket: Socket }>((resolve, reject) => {
    const socket = createConnection({ host: "127.0.0.1", port }, () => {
      const headers = ["Upgrade: websocket", "Connection: Upgrade", "Sec-WebSocket-Version: 13"];
      const key = "Sec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==";
      socket.write([`GET ${pathname} HTTP/1.1`, "Host: localhost", ...headers, key, "", ""].join("\r\n"));
    });
    socket.once("error", reject);
    socket.once("data", (chunk) => resolve({ status: Number(chunk.toString("latin1").slice(9, 12)), socket }));
  });

describe("SocketCaps", () => {
  test("holds nothing back without a cap", () => {
    const caps = new SocketCaps();
    for (let idx = 0; idx < 100; idx++) caps.enter({}, "203.0.113.1");
    expect(caps.refusalOf("203.0.113.1")).toBeNull();
  });

  test("counts all sockets and each address, an IPv6 one by its /64, and forgets a socket once", () => {
    process.env.AKAN_MAX_WEBSOCKETS = "3";
    process.env.AKAN_MAX_WEBSOCKETS_PER_IP = "2";
    const caps = new SocketCaps();
    const [first, second, third] = [{}, {}, {}];
    caps.enter(first, "2001:db8:1:2::1");
    caps.enter(second, "2001:db8:1:2::2");
    expect(caps.refusalOf("2001:db8:1:2::3")).toBe("websocket_address_limit");
    expect(caps.refusalOf("2001:db8:1:3::1")).toBeNull();
    caps.enter(third, null);
    expect(caps.refusalOf(null)).toBe("websocket_limit");
    caps.leave(first);
    caps.leave(first);
    expect(caps.refusalOf("2001:db8:1:2::3")).toBeNull();
    expect([SocketCaps.answer("websocket_limit").status, SocketCaps.answer("websocket_address_limit").status]).toEqual([
      503, 429,
    ]);
  });

  test("a server that runs without a gateway keeps to them, over its own sockets and its hosted apps' alike", async () => {
    const temp = await ConformanceEnv.tempDir("akan-socket-caps");
    const probe = Bun.serve({ port: 0, fetch: () => new Response() });
    const port = Number(probe.port);
    await probe.stop(true);
    const hostedDir = path.join(import.meta.dir, "..", "hosted");
    const server = Bun.spawn(["bun", path.join(hostedDir, "hostedHost.instance.ts")], {
      cwd: path.join(import.meta.dir, "..", ".."),
      env: {
        ...ConformanceEnv.isolatedProcessEnv(),
        AKAN_PUBLIC_APP_NAME: "crossTest",
        AKAN_PUBLIC_REPO_NAME: "akan",
        AKAN_PUBLIC_SERVE_DOMAIN: "example.com",
        AKAN_PUBLIC_ENV: "testing",
        AKAN_PUBLIC_OPERATION_MODE: "local",
        SERVER_MODE: "all",
        NODE_ENV: "test",
        AKAN_TEST_INSTANCE_ENV: JSON.stringify({
          workspaceRoot: temp.dir,
          solid: { filePath: path.join(temp.dir, "solid.db") },
          database: { sqlite: { filePath: path.join(temp.dir, "app.db"), journalMode: "WAL", busyTimeoutMs: 5000 } },
        }),
        AKAN_RUNTIME_DIR: path.join(temp.dir, "runtime"),
        HOSTED_HOST_APPS: JSON.stringify({ fake: { dir: hostedDir, entry: "hostedApp.fixture.ts" } }),
        PORT: String(port),
        AKAN_MAX_WEBSOCKETS_PER_IP: "2",
        BUN_CONFIG_HTTP_IDLE_TIMEOUT: "2",
      },
      stdout: "ignore",
      stderr: "inherit",
    });
    const sockets: Socket[] = [];
    const open = async (pathname: string) => {
      const { status, socket } = await upgrade(port, pathname);
      sockets.push(socket);
      return { status, socket };
    };
    try {
      const deadline = Date.now() + 40_000;
      while (Date.now() < deadline && !(await fetch(`http://127.0.0.1:${port}/`).catch(() => null)))
        await Bun.sleep(100);

      const own = await open("/api/ws");
      const hosted = await open("/apps/fake/api/ws");
      expect([own.status, hosted.status]).toEqual([101, 101]);
      expect([(await open("/api/ws")).status, (await open("/apps/fake/api/ws")).status]).toEqual([429, 429]);

      hosted.socket.destroy();
      own.socket.destroy();
      let reopened = 429;
      while (reopened !== 101 && Date.now() < deadline) {
        await Bun.sleep(50);
        reopened = (await open("/apps/fake/api/ws")).status;
      }
      expect(reopened).toBe(101);

      const late = await fetch(`http://127.0.0.1:${port}/apps/fake/late?ms=9000`);
      expect([late.status, await late.text()]).toEqual([200, "late"]);
    } finally {
      for (const socket of sockets) socket.destroy();
      server.kill();
      await server.exited;
      await temp.remove();
    }
  }, 60_000);
});
