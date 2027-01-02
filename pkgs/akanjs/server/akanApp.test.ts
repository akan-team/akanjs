import { afterEach, describe, expect, spyOn, test } from "bun:test";
import { mkdtemp, readdir, readFile } from "node:fs/promises";
import { createConnection, type Socket } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { brotliCompressSync, brotliDecompressSync, constants, gunzipSync } from "node:zlib";
import { AkanError } from "../base/akanError";
import { resetEnvCache } from "../base/baseEnv";
import { TrustedProxy } from "../common/TrustedProxy";
import { TestFolders } from "../test/testFolders";
import { TestPort } from "../test/testPort";
import { AkanApp } from "./akanApp";
import { AKAN_CHILD_HOST, makeAkanChildProxyHeaders } from "./akanAppHeaders";
import { GatewayConfig } from "./gateway/gatewayConfig";
import { ListeningPort } from "./gateway/listeningPort";
import { HostAllowlist } from "./routing/hostAllowlist";

const tempRoots: string[] = [];

// Outside `local` the health detail and metrics answer only to this token, which these tests read throughout.
const statusToken = "akan-app-test-status-token";
process.env.AKAN_STATUS_TOKEN = statusToken;
const statusAuth = { authorization: `Bearer ${statusToken}` };

GatewayConfig.healthPingMs = 100;
GatewayConfig.childRestartMinMs = 250;

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

const waitFor = async <T>(
  fn: () => Promise<T | null>,
  timeoutMs = 5_000,
  message = `Timed out after ${timeoutMs}ms`,
): Promise<T> => {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    const value = await fn();
    if (value) return value;
    await wait(50);
  }
  throw new Error(message);
};

const withTimeout = async <T>(promise: Promise<T>, message: string, timeoutMs = 5_000): Promise<T> => {
  let timer: Timer | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error(message)), timeoutMs);
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
};

const withEnvSet = <T>(vars: Record<string, string>, run: () => T): T => {
  const previous = Object.fromEntries(Object.keys(vars).map((key) => [key, process.env[key]]));
  Object.assign(process.env, vars);
  try {
    return run();
  } finally {
    for (const [key, value] of Object.entries(previous)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
};

//? Windows holds a unix socket path to 107 characters; past it the child sockets these tests list leave the folder.
const makeRoot = async (name: string, runtime = "runtime") => {
  const root = await mkdtemp(path.join(tmpdir(), name.slice(0, 16)));
  tempRoots.push(root);
  return { root, serverPath: path.join(root, "server.ts"), runtimeDir: path.join(root, runtime) };
};

interface ChildHealth {
  ready: boolean;
  pid?: number;
  status: string;
  restartCount: number;
  restartPending: boolean;
  lastErrorMessage?: string;
}

const readHealth = async (port: number) => {
  const res = await fetch(`http://127.0.0.1:${port}/_akan/app/health`, { headers: statusAuth }).catch(() => null);
  return res?.ok ? ((await res.json()) as { children: ChildHealth[] }) : null;
};

const waitForReady = (port: number) =>
  waitFor(async () => {
    const body = await readHealth(port);
    return body?.children[0]?.ready ? body : null;
  });

const waitForRestart = (port: number) =>
  waitFor(async () => {
    const body = await readHealth(port);
    const child = body?.children[0];
    return child?.ready && child.restartCount > 0 && !child.restartPending ? body : null;
  }, 6_000);

const portOf = (app: AkanApp) =>
  waitFor(async () => ListeningPort.of(app) ?? null, 5_000, "the gateway never started listening");

const withApp = async (
  serverPath: string,
  options: Omit<NonNullable<ConstructorParameters<typeof AkanApp>[1]>, "port">,
  run: (port: number) => Promise<unknown>,
) => {
  const app = new AkanApp(serverPath, { ...options, port: 0 });
  const running = app.start();
  try {
    return await run(await portOf(app));
  } finally {
    await app.stop();
    await Promise.race([running, wait(1_000)]);
  }
};

const answerHealthPing = `if (message.type === "health.ping") {
  process.send?.({ type: "health.pong", nonce: message.nonce, sentAt: message.sentAt, pid: process.pid });
}`;

const sendReady = (wsUpstream?: string, crossSite?: string, hostedPaths?: string) => `process.send?.({
  type: "ready",
  pid: process.pid,
  replicaIdx: Number(process.env.AKAN_REPLICA_IDX ?? 0),
  role: process.env.SERVER_MODE ?? "all",
  upstream: { type: "unix", socketPath: process.env.AKAN_CHILD_SOCKET },${wsUpstream ? `\n  wsUpstream: ${wsUpstream},` : ""}${crossSite ? `\n  crossSite: ${crossSite},` : ""}${hostedPaths ? `\n  hostedPaths: ${hostedPaths},` : ""}
  healthPath: "/_akan/app/child-health",
});`;

const writeOkChild = (serverPath: string, body: string) =>
  Bun.write(
    serverPath,
    `
      export const server = {
        async start() {
          const http = Bun.serve({
            unix: process.env.AKAN_CHILD_SOCKET,
            fetch() { return new Response(${JSON.stringify(body)}); },
          });
          process.on("message", (message) => {
            if (!message || typeof message !== "object") return;
            ${answerHealthPing}
            if (message.type === "shutdown") {
              http.stop(true);
              process.exit(0);
            }
          });
          ${sendReady()}
        },
      };
    `,
  );

const writeNoisyChild = async (serverPath: string) => {
  await writeOkChild(serverPath, "ok");
  await Bun.write(
    serverPath,
    (await Bun.file(serverPath).text()).replace("async start() {", 'async start() { console.error("boot noise");'),
  );
};

const writtenTo = (spy: { mock: { calls: unknown[][] } }) => spy.mock.calls.map(([chunk]) => String(chunk)).join("");

const writePubsubChild = (serverPath: string) =>
  Bun.write(
    serverPath,
    `
      export const server = {
        async start() {
          const delivered = [];
          const changes = [];
          const acks = [];
          const revocations = [];
          const http = Bun.serve({
            unix: process.env.AKAN_CHILD_SOCKET,
            fetch(req) {
              const url = new URL(req.url);
              const roomId = url.searchParams.get("room");
              const socketId = url.searchParams.get("socket") ?? undefined;
              const models = url.searchParams.getAll("model");
              const ack = url.searchParams.has("ack") ? { ack: Number(url.searchParams.get("ack")) } : {};
              if (url.pathname === "/subscribe")
                process.send?.({ type: "pubsub.subscribe", roomId, socketId, pid: process.pid, ...ack });
              if (url.pathname === "/unsubscribe")
                process.send?.({ type: "pubsub.unsubscribe", roomId, socketId, pid: process.pid });
              if (url.pathname === "/snapshot")
                process.send?.({
                  type: "pubsub.snapshot",
                  rooms: url.searchParams.getAll("room"),
                  ...(url.searchParams.has("live") ? { liveModels: models } : {}),
                  pid: process.pid,
                });
              if (url.pathname === "/publish")
                process.send?.({ type: "pubsub.publish", roomId, data: { n: Number(url.searchParams.get("n")) } });
              if (url.pathname === "/models") process.send?.({ type: "live.models", models, pid: process.pid });
              if (url.pathname === "/change")
                process.send?.({ type: "live.change", change: { refName: models[0], next: url.searchParams.get("n") } });
              if (url.pathname === "/revoke")
                process.send?.({ type: "ws.revoke", claims: { sid: url.searchParams.getAll("sid") } });
              if (url.pathname === "/revocations") return Response.json(revocations);
              if (url.pathname === "/changes") return Response.json(changes);
              if (url.pathname === "/acks") return Response.json(acks);
              return Response.json(delivered);
            },
          });
          process.on("message", (message) => {
            if (!message || typeof message !== "object") return;
            ${answerHealthPing}
            if (message.type === "pubsub.deliver") delivered.push(message.data.n);
            if (message.type === "live.change") changes.push(message.change.refName + ":" + message.change.next);
            if (message.type === "pubsub.subscribed") acks.push(message.ack);
            if (message.type === "ws.revoke") revocations.push(message.claims);
            if (message.type === "shutdown") {
              http.stop(true);
              process.exit(0);
            }
          });
          ${sendReady()}
        },
      };
    `,
  );

const waitForSocketOpen = (socket: WebSocket) =>
  withTimeout(
    new Promise<void>((resolve, reject) => {
      socket.addEventListener("open", () => resolve(), { once: true });
      socket.addEventListener("error", () => reject(new Error("ws connection failed")), { once: true });
    }),
    "timed out waiting for ws open",
  );

const connectRawWebSocket = (port: number): Promise<Socket> =>
  withTimeout(
    new Promise((resolve, reject) => {
      const socket = createConnection({ host: "127.0.0.1", port });
      let response = "";
      socket.once("error", reject);
      socket.on("data", (chunk) => {
        response += chunk.toString("latin1");
        if (!response.includes("\r\n\r\n")) return;
        if (!response.startsWith("HTTP/1.1 101")) {
          reject(new Error(`websocket upgrade failed: ${response.split("\r\n", 1)[0]}`));
          socket.destroy();
          return;
        }
        socket.removeAllListeners("data");
        socket.removeListener("error", reject);
        resolve(socket);
      });
      socket.once("connect", () => {
        socket.write(
          "GET /api/ws HTTP/1.1\r\n" +
            `Host: 127.0.0.1:${port}\r\n` +
            "Upgrade: websocket\r\n" +
            "Connection: Upgrade\r\n" +
            "Sec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\n" +
            "Sec-WebSocket-Version: 13\r\n\r\n",
        );
      });
    }),
    "timed out waiting for raw websocket upgrade",
  );

const upgradeStatusOf = (port: number, pathname: string, host: string): Promise<number> =>
  withTimeout(
    new Promise((resolve, reject) => {
      const socket = createConnection({ host: "127.0.0.1", port });
      let response = "";
      socket.once("error", reject);
      socket.on("data", (chunk) => {
        response += chunk.toString("latin1");
        const statusLine = /^HTTP\/1\.1 (\d{3})/.exec(response);
        if (!statusLine) return;
        socket.destroy();
        resolve(Number(statusLine[1]));
      });
      socket.once("connect", () => {
        socket.write(
          `GET ${pathname} HTTP/1.1\r\n` +
            `Host: ${host}\r\n` +
            "Upgrade: websocket\r\n" +
            "Connection: Upgrade\r\n" +
            "Sec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\n" +
            "Sec-WebSocket-Version: 13\r\n\r\n",
        );
      });
    }),
    `timed out waiting for the ${pathname} upgrade answer`,
  );

const sendRawText = (socket: Socket, text: string) => {
  const payload = Buffer.from(text);
  const mask = Buffer.from([1, 2, 3, 4]);
  const frame = Buffer.alloc(2 + mask.length + payload.length);
  frame[0] = 0x81;
  frame[1] = 0x80 | payload.length;
  mask.copy(frame, 2);
  for (let idx = 0; idx < payload.length; idx++) frame[6 + idx] = payload[idx] ^ mask[idx % 4];
  socket.write(frame);
};

const waitForRawCloseCode = (socket: Socket) =>
  withTimeout(
    new Promise<number>((resolve, reject) => {
      let buffered = Buffer.alloc(0);
      socket.once("error", reject);
      socket.on("data", (chunk) => {
        buffered = Buffer.concat([buffered, typeof chunk === "string" ? Buffer.from(chunk) : chunk]);
        if (buffered.length < 2) return;
        const length = buffered[1] & 0x7f;
        if (buffered.length < 2 + length || (buffered[0] & 0x0f) !== 8) return;
        resolve(length >= 2 ? buffered.readUInt16BE(2) : 1005);
      });
    }),
    "timed out waiting for raw websocket close",
  );

// Poll, not fs.watch: Bun coalesces appends within one window and drops all but the first event.
const observeNextRelayEvent = async (filePath: string, trigger: () => void | Promise<void>): Promise<string> => {
  const previous = (await readFile(filePath, "utf8")).trim().split("\n").filter(Boolean).length;
  await trigger();
  return await waitFor(
    async () => (await readFile(filePath, "utf8")).trim().split("\n").filter(Boolean)[previous] ?? null,
    5_000,
    "timed out waiting for upstream relay event",
  );
};

const writeWebSocketRelayChild = async (serverPath: string, observedPath: string, hostedPaths?: string) => {
  await Bun.write(observedPath, "");
  await Bun.write(
    serverPath,
    `
      import { appendFileSync } from "node:fs";
      import { createHash } from "node:crypto";
      import { createServer } from "node:net";

      const observedPath = ${JSON.stringify(observedPath)};
      const sockets = new Set();
      const closeFrame = (code) => {
        const frame = Buffer.alloc(4);
        frame[0] = 0x88;
        frame[1] = 2;
        frame.writeUInt16BE(code, 2);
        return frame;
      };
      const ws = createServer((socket) => {
        sockets.add(socket);
        socket.once("close", () => sockets.delete(socket));
        let upgraded = false;
        let buffered = Buffer.alloc(0);
        socket.on("data", (chunk) => {
          buffered = Buffer.concat([buffered, chunk]);
          if (!upgraded) {
            const end = buffered.indexOf("\\r\\n\\r\\n");
            if (end === -1) return;
            const request = buffered.subarray(0, end + 4).toString("latin1");
            const key = request.match(/sec-websocket-key:\\s*(.+)\\r\\n/i)?.[1]?.trim();
            if (!key) return socket.destroy();
            const accept = createHash("sha1").update(key + "258EAFA5-E914-47DA-95CA-C5AB0DC85B11").digest("base64");
            socket.write("HTTP/1.1 101 Switching Protocols\\r\\nUpgrade: websocket\\r\\nConnection: Upgrade\\r\\nSec-WebSocket-Accept: " + accept + "\\r\\n\\r\\n");
            appendFileSync(observedPath, "open\\n");
            buffered = buffered.subarray(end + 4);
            upgraded = true;
          }
          while (buffered.length >= 2) {
            const opcode = buffered[0] & 0x0f;
            const masked = (buffered[1] & 0x80) !== 0;
            let length = buffered[1] & 0x7f;
            let offset = 2;
            if (length === 126) {
              if (buffered.length < 4) return;
              length = buffered.readUInt16BE(2);
              offset = 4;
            }
            const frameLength = offset + (masked ? 4 : 0) + length;
            if (buffered.length < frameLength) return;
            const mask = masked ? buffered.subarray(offset, offset + 4) : null;
            if (mask) offset += 4;
            const payload = Buffer.from(buffered.subarray(offset, offset + length));
            if (mask) for (let idx = 0; idx < payload.length; idx++) payload[idx] ^= mask[idx % 4];
            buffered = buffered.subarray(frameLength);
            if (opcode === 8) {
              const code = payload.length >= 2 ? payload.readUInt16BE(0) : 1005;
              appendFileSync(observedPath, String(code) + "\\n");
              socket.write(closeFrame(code));
              socket.end();
            } else if (opcode === 1) {
              const command = payload.toString();
              if (command === "close-abnormally") socket.resetAndDestroy();
              if (command === "close-legally") socket.write(closeFrame(4000));
            }
          }
        });
      });

      export const server = {
        async start() {
          const http = Bun.serve({
            unix: process.env.AKAN_CHILD_SOCKET,
            fetch() { return new Response("ok"); },
          });
          await new Promise((resolve) => ws.listen(0, "127.0.0.1", resolve));
          const address = ws.address();
          process.on("message", (message) => {
            if (!message || typeof message !== "object") return;
            ${answerHealthPing}
            if (message.type === "shutdown") {
              for (const socket of sockets) socket.destroy();
              http.stop(true);
              ws.close(() => process.exit(0));
            }
          });
          ${sendReady(`{ type: "tcp", host: "127.0.0.1", port: address.port }`, undefined, hostedPaths)}
        },
      };
    `,
  );
};

afterEach(async () => {
  await Promise.all(tempRoots.splice(0).map((root) => TestFolders.remove(root)));
});

describe("makeAkanChildProxyHeaders", () => {
  afterEach(() => TrustedProxy.reset());

  test("preserves public forwarded host and protocol for child requests", () => {
    const req = new Request("http://akan-internal/", {
      headers: {
        connection: "keep-alive",
        host: "internal.example",
        "x-forwarded-for": "203.0.113.10",
        "x-forwarded-host": "akanjs.com",
        "x-forwarded-proto": "https",
        "x-real-ip": "10.0.0.5",
      },
    });

    // A private peer is a trusted ingress; from any other peer forwarded headers are the client's own claim.
    const headers = makeAkanChildProxyHeaders(req, 2, { address: "10.0.0.2", port: 443, family: "IPv4" });

    expect(headers.get("connection")).toBeNull();
    expect(headers.get("host")).toBe("akan-child");
    expect(headers.get("x-real-ip")).toBe("10.0.0.5");
    expect(headers.get("x-forwarded-for")).toBe("10.0.0.5");
    expect(headers.get("x-forwarded-host")).toBe("akanjs.com");
    expect(headers.get("x-forwarded-proto")).toBe("https");
    expect(headers.get("x-akan-child-idx")).toBe("2");
  });

  test("hands on the path prefix a unix socket named, or a listed proxy told to write it, and drops any other claim", () => {
    const req = new Request("http://akan-internal/", { headers: { "x-forwarded-prefix": "/apps/ticket" } });
    const from = (address: string) =>
      makeAkanChildProxyHeaders(req, 0, { address, port: 443, family: "IPv4" }).get("x-forwarded-prefix");
    expect(makeAkanChildProxyHeaders(req, 0, null).get("x-forwarded-prefix")).toBe("/apps/ticket");
    expect(from("10.0.0.2")).toBeNull();
    expect(from("127.0.0.1")).toBeNull();
    expect(from("203.0.113.9")).toBeNull();
    expect(makeAkanChildProxyHeaders(req, 0).get("x-forwarded-prefix")).toBeNull();
    TrustedProxy.configure("10.0.0.0/8");
    expect(from("10.0.0.2")).toBeNull();
    process.env.AKAN_PREFIX_ADOPT = "trusted-proxies";
    try {
      expect(from("10.0.0.2")).toBe("/apps/ticket");
      expect(from("203.0.113.9")).toBeNull();
    } finally {
      delete process.env.AKAN_PREFIX_ADOPT;
    }
  });

  test("carries the one Host a replica's ws port admits, which a page rebound to loopback cannot send", () => {
    const allowlist = new HostAllowlist([AKAN_CHILD_HOST]);
    const hop = new Request("http://127.0.0.1:18282/api/ws", {
      headers: makeAkanChildProxyHeaders(new Request("http://app.example/api/ws"), 0),
    });
    const rebound = new Request("http://rebound.example:18282/api/ws", { headers: { host: "rebound.example:18282" } });

    expect(allowlist.allows(hop)).toBe(true);
    expect(allowlist.allows(rebound)).toBe(false);
  });

  test("hands the child the client's Accept-Encoding, and identity when it named none", () => {
    const req = new Request("http://akan-internal/", {
      headers: { host: "internal.example", "accept-encoding": "gzip, deflate, br" },
    });
    const bare = new Request("http://akan-internal/", { headers: { host: "internal.example" } });

    expect(makeAkanChildProxyHeaders(req, 0).get("accept-encoding")).toBe("gzip, deflate, br");
    expect(makeAkanChildProxyHeaders(bare, 0).get("accept-encoding")).toBe("identity");
  });

  test("falls back to request host and protocol without upstream forwarded headers", () => {
    const req = new Request("http://internal.example/", {
      headers: {
        host: "internal.example",
      },
    });

    const headers = makeAkanChildProxyHeaders(req, 0);

    expect(headers.get("x-forwarded-host")).toBe("internal.example");
    expect(headers.get("x-forwarded-proto")).toBe("http");
  });

  test("stamps the socket peer as the client, since the child only ever sees the gateway", () => {
    const req = new Request("http://internal.example/", { headers: { host: "internal.example" } });

    const headers = makeAkanChildProxyHeaders(req, 0, { address: "203.0.113.10", port: 54321, family: "IPv4" });

    expect(headers.get("x-real-ip")).toBe("203.0.113.10");
    expect(headers.get("x-forwarded-for")).toBe("203.0.113.10");
    expect(headers.get("x-forwarded-port")).toBe("54321");
  });

  test("unwraps an IPv4-mapped peer, which a udp4 return path cannot use", () => {
    const req = new Request("http://internal.example/", { headers: { host: "internal.example" } });

    const headers = makeAkanChildProxyHeaders(req, 0, { address: "::ffff:203.0.113.10", port: 1, family: "IPv6" });

    expect(headers.get("x-real-ip")).toBe("203.0.113.10");
  });

  test("keeps what an upstream proxy recorded over its own peer, which is then that proxy", () => {
    const req = new Request("http://internal.example/", {
      headers: { host: "internal.example", "x-real-ip": "203.0.113.10", "x-forwarded-for": "203.0.113.10" },
    });

    const headers = makeAkanChildProxyHeaders(req, 0, { address: "10.0.0.5", port: 443, family: "IPv4" });

    expect(headers.get("x-real-ip")).toBe("203.0.113.10");
    expect(headers.get("x-forwarded-for")).toBe("203.0.113.10");
  });

  test("forwards one resolved address, so the child's reading never reaches an entry the client wrote", () => {
    const req = () =>
      new Request("http://internal.example/", {
        headers: {
          host: "internal.example",
          "x-real-ip": "198.51.100.66",
          "x-forwarded-for": "198.51.100.7, 203.0.113.9, 10.0.0.9",
        },
      });
    const proxy = { address: "10.0.0.5", port: 443, family: "IPv4" };

    const settled = makeAkanChildProxyHeaders(req(), 0, proxy);
    expect(settled.get("x-real-ip")).toBe("198.51.100.66");
    expect(settled.get("x-forwarded-for")).toBe("198.51.100.66");

    TrustedProxy.configure("private");
    const walked = makeAkanChildProxyHeaders(req(), 0, proxy);
    expect(walked.get("x-real-ip")).toBe("203.0.113.9");
    expect(walked.get("x-forwarded-for")).toBe("203.0.113.9");
    expect(TrustedProxy.clientAddress(walked, null)).toBe("203.0.113.9");
  });

  test("takes the port from the party the address came from", () => {
    const forwarded = new Request("http://internal.example/", {
      headers: { host: "internal.example", "x-forwarded-for": "203.0.113.9", "x-forwarded-port": "51000" },
    });
    const unrecorded = new Request("http://internal.example/", {
      headers: { host: "internal.example", "x-forwarded-for": "203.0.113.9" },
    });
    const forged = new Request("http://internal.example/", {
      headers: { host: "internal.example", "x-forwarded-for": "203.0.113.9", "x-forwarded-port": "1" },
    });
    const proxy = { address: "10.0.0.5", port: 443, family: "IPv4" };

    expect(makeAkanChildProxyHeaders(forwarded, 0, proxy).get("x-forwarded-port")).toBe("51000");
    expect(makeAkanChildProxyHeaders(unrecorded, 0, proxy).get("x-forwarded-port")).toBeNull();
    const direct = makeAkanChildProxyHeaders(forged, 0, { address: "198.51.100.7", port: 40_000, family: "IPv4" });
    expect(direct.get("x-forwarded-port")).toBe("40000");
  });

  test("forwards the private peer itself once AKAN_TRUSTED_PROXIES leaves it out", () => {
    TrustedProxy.configure("192.0.2.1/32");
    const req = new Request("http://internal.example/", {
      headers: { host: "internal.example", "x-real-ip": "203.0.113.9", "x-forwarded-for": "203.0.113.9" },
    });

    const headers = makeAkanChildProxyHeaders(req, 0, { address: "10.0.0.5", port: 443, family: "IPv4" });

    expect(headers.get("x-real-ip")).toBe("10.0.0.5");
    expect(headers.get("x-forwarded-for")).toBe("10.0.0.5");
  });

  test("sends no client address at all when there is no peer and nothing proxied the call", () => {
    const req = new Request("http://internal.example/", { headers: { host: "internal.example" } });

    const headers = makeAkanChildProxyHeaders(req, 0);

    expect(headers.get("x-real-ip")).toBeNull();
    expect(headers.get("x-forwarded-for")).toBeNull();
  });

  test("ignores a forwarded address from an untrusted peer, which is the client forging its own", () => {
    const req = new Request("http://internal.example/", {
      headers: { host: "internal.example", "x-real-ip": "10.0.0.1", "x-forwarded-for": "10.0.0.1" },
    });

    const headers = makeAkanChildProxyHeaders(req, 0, { address: "198.51.100.7", port: 40_000, family: "IPv4" });

    expect(headers.get("x-real-ip")).toBe("198.51.100.7");
    expect(headers.get("x-forwarded-for")).toBe("198.51.100.7");
  });

  test("hands the child its own host and scheme in place of an untrusted caller's claim", () => {
    const req = () =>
      new Request("https://app.example/api/x", {
        headers: { host: "app.example", "x-forwarded-host": "evil.example", "x-forwarded-proto": "http" },
      });

    const direct = makeAkanChildProxyHeaders(req(), 0, { address: "198.51.100.7", port: 40_000, family: "IPv4" });
    expect(direct.get("x-forwarded-host")).toBe("app.example");
    expect(direct.get("x-forwarded-proto")).toBe("https");
    const unknown = makeAkanChildProxyHeaders(req(), 0);
    expect(unknown.get("x-forwarded-host")).toBe("app.example");

    TrustedProxy.configure("192.0.2.1/32");
    const unlisted = makeAkanChildProxyHeaders(req(), 0, { address: "10.0.0.5", port: 443, family: "IPv4" });
    expect(unlisted.get("x-forwarded-host")).toBe("app.example");
    expect(unlisted.get("x-forwarded-proto")).toBe("https");
  });

  test("keeps what shows a call to be this server's own from the replica that answers it", () => {
    const req = new Request("https://app.example/api/x", { headers: { "x-akan-own-call": "any" } });
    expect(makeAkanChildProxyHeaders(req, 0, null).has("x-akan-own-call")).toBe(false);
  });

  test("hands the child one id for the request: its own, with a caller's as a link unless the operator lets a listed proxy choose", () => {
    const inbound = "0af7651916cd43dd8448eb211c80319c";
    const traceparent = `00-${inbound}-b7ad6b7169203331-01`;
    const req = (headers: Record<string, string>) => new Request("https://app.example/api/x", { headers });
    const stranger = { address: "198.51.100.7", port: 40_000, family: "IPv4" };
    const ingress = { address: "10.0.0.5", port: 443, family: "IPv4" };
    const idsOf = (headers: Headers) => ({
      requestId: headers.get("x-request-id"),
      traceId: headers.get("traceparent")?.split("-")[1],
      parent: headers.get("traceparent")?.split("-")[2],
      link: headers.get("x-akan-trace-link"),
    });

    const bare = idsOf(makeAkanChildProxyHeaders(req({}), 0, stranger));
    const forged = [
      idsOf(makeAkanChildProxyHeaders(req({ traceparent }), 0, stranger)),
      idsOf(makeAkanChildProxyHeaders(req({ "x-request-id": inbound }), 0, stranger)),
      idsOf(makeAkanChildProxyHeaders(req({ traceparent, "x-akan-trace-link": "c".repeat(32) }), 0)),
    ];
    const loopback = { address: "127.0.0.1", port: 50_000, family: "IPv4" };
    const byDefault = [
      idsOf(makeAkanChildProxyHeaders(req({ traceparent }), 0, ingress)),
      idsOf(makeAkanChildProxyHeaders(req({ "x-request-id": inbound }), 0, ingress)),
      idsOf(makeAkanChildProxyHeaders(req({ traceparent }), 0, loopback)),
    ];
    const viaUnixSocket = idsOf(makeAkanChildProxyHeaders(req({ "x-request-id": inbound }), 0, null));
    process.env.AKAN_TRACE_ADOPT = "trusted-proxies";
    const optedInUnlisted = idsOf(makeAkanChildProxyHeaders(req({ traceparent }), 0, ingress));
    TrustedProxy.configure("10.0.0.5");
    const relayed = idsOf(makeAkanChildProxyHeaders(req({ traceparent }), 0, ingress));
    const malformed = idsOf(
      makeAkanChildProxyHeaders(req({ "x-request-id": "req-1\tx", traceparent: "00-1-2-3" }), 0, ingress),
    );
    TrustedProxy.configure("192.0.2.1/32");
    const unlisted = idsOf(makeAkanChildProxyHeaders(req({ traceparent }), 0, ingress));
    delete process.env.AKAN_TRACE_ADOPT;

    expect(bare.requestId).toMatch(/^[0-9a-f]{32}$/);
    expect(bare).toMatchObject({ traceId: bare.requestId, link: null });
    const minted = [...forged, ...byDefault, optedInUnlisted, unlisted];
    for (const ids of minted) {
      expect(ids.requestId).toMatch(/^[0-9a-f]{32}$/);
      expect(ids.requestId).not.toBe(inbound);
      expect(ids).toMatchObject({ traceId: ids.requestId, link: inbound });
    }
    expect(new Set(minted.map((ids) => ids.requestId)).size).toBe(minted.length);
    expect(relayed).toMatchObject({ requestId: inbound, traceId: inbound, link: null });
    expect(relayed.parent).not.toBe("b7ad6b7169203331");
    expect(viaUnixSocket).toMatchObject({ requestId: inbound, traceId: inbound });
    expect(malformed.requestId).toMatch(/^[0-9a-f]{32}$/);
    expect(malformed).toMatchObject({ traceId: malformed.requestId, link: null });
  });

  test("relays a trusted proxy's host and scheme, even when it recorded no client address", () => {
    const req = () =>
      new Request("http://akan-internal/api/x", {
        headers: { host: "akan-internal", "x-forwarded-host": "app.example", "x-forwarded-proto": "https" },
      });

    const ingress = { address: "10.0.0.2", port: 443, family: "IPv4" };
    const tunnelAgent = { address: "127.0.0.1", port: 50_000, family: "IPv4" };
    for (const peer of [ingress, tunnelAgent, null]) {
      const headers = makeAkanChildProxyHeaders(req(), 0, peer);
      expect(headers.get("x-forwarded-host")).toBe("app.example");
      expect(headers.get("x-forwarded-proto")).toBe("https");
    }
  });
});

//* A stand-in for the generated `migrations`, which notes the replica it was asked in and whether it got the server.
const writeMigrationsOf = async (serverPath: string, toldPath: string) =>
  await Bun.write(
    serverPath,
    `${await Bun.file(serverPath).text()}
      import { appendFileSync } from "node:fs";
      export const migrations = {
        async tellPending(of) {
          appendFileSync(${JSON.stringify(toldPath)}, \`\${process.env.AKAN_REPLICA_IDX} \${of === server}\\n\`);
        },
      };
    `,
  );

const toldBy = (toldPath: string, num: number) =>
  waitFor(async () => {
    const file = Bun.file(toldPath);
    const lines = (await file.exists()) ? (await file.text()).trim().split("\n") : [];
    return lines.length >= num ? lines.sort() : null;
  });

describe("AkanApp", () => {
  test("every replica that has started is asked which migrations it lacks", async () => {
    const { root, serverPath, runtimeDir } = await makeRoot("akan-app-told-");
    const toldPath = path.join(root, "told.txt");
    await writeOkChild(serverPath, "ok");
    await writeMigrationsOf(serverPath, toldPath);
    await withApp(serverPath, { replica: 2, runtimeDir }, async () => {
      expect(await toldBy(toldPath, 2)).toEqual(["0 true", "1 true"]);
    });
  });

  test("restarts only the crashed replica", async () => {
    const { root, serverPath, runtimeDir } = await makeRoot("akan-app-restart-");
    const counterPath = path.join(root, "counter.txt");

    await Bun.write(
      serverPath,
      `
        const counterPath = ${JSON.stringify(counterPath)};
        export const server = {
          async start() {
            const file = Bun.file(counterPath);
            const previous = await file.exists() ? Number(await file.text()) : 0;
            const next = previous + 1;
            await Bun.write(counterPath, String(next));
            const http = Bun.serve({
              unix: process.env.AKAN_CHILD_SOCKET,
              fetch() { return new Response("ok"); },
            });
            process.on("message", (message) => {
              if (!message || typeof message !== "object") return;
              ${answerHealthPing}
              if (message.type === "shutdown") {
                http.stop(true);
                process.exit(0);
              }
            });
            ${sendReady()}
            if (next === 1) setTimeout(() => process.exit(1), 50);
          },
        };
      `,
    );

    await withApp(serverPath, { replica: 1, runtimeDir }, async (port) => {
      const health = await waitForRestart(port);

      expect(health.children[0]?.restartCount).toBeGreaterThanOrEqual(1);
      expect(await Bun.file(counterPath).text()).toBe("2");
    });
  });

  test("a replica that crashes after a dev pages build comes back waiting for its replay", async () => {
    const { root, serverPath, runtimeDir } = await makeRoot("akan-app-replay-");
    const bootsPath = path.join(root, "boots.txt");
    await Bun.write(
      serverPath,
      `
        import { appendFileSync } from "node:fs";
        export const server = {
          async start() {
            appendFileSync(${JSON.stringify(bootsPath)}, (process.env.AKAN_DEV_AWAIT_REPLAY ?? "none") + ",");
            const http = Bun.serve({
              unix: process.env.AKAN_CHILD_SOCKET,
              fetch() { return new Response("ok"); },
            });
            process.on("message", (message) => {
              if (!message || typeof message !== "object") return;
              ${answerHealthPing}
              if (message.type === "pages-updated") process.exit(1);
              if (message.type === "shutdown") {
                http.stop(true);
                process.exit(0);
              }
            });
            ${sendReady()}
          },
        };
      `,
    );

    try {
      await withApp(serverPath, { replica: 1, runtimeDir }, async (port) => {
        await waitForReady(port);
        process.emit("message", { type: "pages-updated", data: { bundlePath: "/pages-2.js", buildId: 2 } } as never);
        await waitForRestart(port);

        expect(await Bun.file(bootsPath).text()).toBe("none,1,");
      });
    } finally {
      delete process.env.AKAN_DEV_AWAIT_REPLAY;
    }
  });

  test("restarts a replica that stops answering health pings, and leaves one that answers", async () => {
    const { root, serverPath, runtimeDir } = await makeRoot("akan-app-health-");
    const counterPath = path.join(root, "counter.txt");

    await Bun.write(
      serverPath,
      `
        const counterPath = ${JSON.stringify(counterPath)};
        export const server = {
          async start() {
            const file = Bun.file(counterPath);
            const boot = (await file.exists() ? Number(await file.text()) : 0) + 1;
            await Bun.write(counterPath, String(boot));
            const http = Bun.serve({
              unix: process.env.AKAN_CHILD_SOCKET,
              fetch() { return new Response("ok"); },
            });
            process.on("message", (message) => {
              if (!message || typeof message !== "object") return;
              if (boot > 1) { ${answerHealthPing} }
              if (message.type === "shutdown") {
                http.stop(true);
                process.exit(0);
              }
            });
            ${sendReady()}
          },
        };
      `,
    );

    await withEnvSet({ AKAN_HEALTH_TIMEOUT_MS: "1000" }, () =>
      withApp(serverPath, { replica: 1, runtimeDir }, async (port) => {
        const restarted = await waitFor(async () => {
          const body = await readHealth(port);
          const child = body?.children[0];
          return child?.ready && child.restartCount > 0 && !child.restartPending ? body : null;
        }, 12_000);
        expect(restarted.children[0]?.restartCount).toBe(1);

        await wait(1_500);
        expect((await readHealth(port))?.children[0]?.restartCount).toBe(1);
        expect(await Bun.file(counterPath).text()).toBe("2");
      }),
    );
  }, 25_000);

  test("a stop answers the requests under way, a page's call to its own server among them", async () => {
    const { serverPath, runtimeDir } = await makeRoot("akan-app-drain-");
    await Bun.write(
      serverPath,
      `
        export const server = {
          async start() {
            const http = Bun.serve({
              unix: process.env.AKAN_CHILD_SOCKET,
              async fetch(req) {
                const { pathname, searchParams } = new URL(req.url);
                if (pathname === "/data") return new Response("data");
                if (pathname !== "/page") return new Response("ok");
                await Bun.sleep(300);
                const own = await fetch("http://localhost:" + searchParams.get("port") + "/data");
                return new Response("page with " + (await own.text()));
              },
            });
            process.on("message", (message) => {
              if (!message || typeof message !== "object") return;
              ${answerHealthPing}
              if (message.type === "shutdown") { http.stop(true); process.exit(0); }
            });
            ${sendReady()}
          },
        };
      `,
    );
    const app = new AkanApp(serverPath, { replica: 1, runtimeDir, wsBasePort: 0, port: 0 });
    const running = app.start();
    const port = await portOf(app);
    await waitForReady(port);

    const page = fetch(`http://127.0.0.1:${port}/page?port=${port}`).then((res) => res.text());
    await wait(100);
    await app.stop();
    await running;

    expect(await page).toBe("page with data");
    await expect(fetch(`http://127.0.0.1:${port}/ok`)).rejects.toThrow();
  }, 20_000);

  test("under akan start a page that is not ready as the server stops is answered by the one that asks again", async () => {
    const { serverPath, runtimeDir } = await makeRoot("akan-app-owed-");
    await writeOkChild(serverPath, "page");
    await Bun.write(
      serverPath,
      (await Bun.file(serverPath).text()).replace(
        'fetch() { return new Response("page"); }',
        "fetch() { return new Promise(() => undefined); }",
      ),
    );
    const saved = process.env.AKAN_COMMAND_TYPE;
    process.env.AKAN_COMMAND_TYPE = "start";
    const app = new AkanApp(serverPath, { replica: 1, runtimeDir, port: 0 });
    const running = app.start();
    const port = await portOf(app);
    await waitForReady(port);

    const ask = (accept: string) =>
      fetch(`http://127.0.0.1:${port}/`, { headers: { accept } }).then(
        async (res) => `${res.status} ${await res.text()}`,
        () => "cut",
      );
    const [page, call] = [ask("text/html,*/*"), ask("application/json")];
    await wait(100);
    await app.stop();
    await running;
    if (saved === undefined) delete process.env.AKAN_COMMAND_TYPE;
    else process.env.AKAN_COMMAND_TYPE = saved;

    expect(await page).toMatch(/^502 <!doctype html>[^]*fetch\(location\.href/);
    expect(await call).toBe("cut");
  }, 20_000);

  test("restarts a ready child when its unix upstream stops accepting connections", async () => {
    const { root, serverPath, runtimeDir } = await makeRoot("akan-app-upstream-");
    const counterPath = path.join(root, "counter.txt");

    await Bun.write(
      serverPath,
      `
        const counterPath = ${JSON.stringify(counterPath)};
        export const server = {
          async start() {
            const file = Bun.file(counterPath);
            const previous = await file.exists() ? Number(await file.text()) : 0;
            const next = previous + 1;
            await Bun.write(counterPath, String(next));
            let http;
            let ws;
            http = Bun.serve({
              unix: process.env.AKAN_CHILD_SOCKET,
              fetch(req) {
                const url = new URL(req.url);
                if (url.pathname === "/stop-http") {
                  setTimeout(() => http?.stop(true), 0);
                  return new Response("stopping");
                }
                return new Response("ok");
              },
            });
            ws = Bun.serve({
              port: Number(process.env.AKAN_CHILD_WS_PORT),
              fetch() { return new Response("ws fallback"); },
            });
            process.on("message", (message) => {
              if (!message || typeof message !== "object") return;
              ${answerHealthPing}
              if (message.type === "shutdown") {
                try { http?.stop(true); } catch {}
                try { ws?.stop(true); } catch {}
                process.exit(0);
              }
            });
            ${sendReady()}
          },
        };
      `,
    );

    await withApp(serverPath, { replica: 1, runtimeDir, wsBasePort: 0 }, async (port) => {
      await waitForReady(port);

      await expect(fetch(`http://127.0.0.1:${port}/stop-http`).then((res) => res.text())).resolves.toBe("stopping");

      const heldForRespawn = await waitFor(async () => {
        const res = await fetch(`http://127.0.0.1:${port}/after-stop`);
        return (await Bun.file(counterPath).text()) === "2" ? `${res.status} ${await res.text()}` : null;
      });
      expect(heldForRespawn).toBe("200 ok");

      const recovered = await waitForRestart(port);

      expect(recovered.children[0]?.restartCount).toBeGreaterThanOrEqual(1);
      expect(await Bun.file(counterPath).text()).toBe("2");
      await expect(fetch(`http://127.0.0.1:${port}/after-restart`).then((res) => res.text())).resolves.toBe("ok");
    });
  }, 20_000);

  test("abandons a dev-hosted child that never boots and marks it crashed", async () => {
    const { serverPath, runtimeDir } = await makeRoot("akan-app-crashloop-");

    await Bun.write(
      serverPath,
      `
          export const server = {
            start() { throw new Error("intentional-boot-failure"); },
          };
        `,
    );

    const app = withEnvSet(
      { AKAN_COMMAND_TYPE: "start" },
      () => new AkanApp(serverPath, { replica: 1, runtimeDir, port: 0 }),
    );
    const running = app.start();
    try {
      const port = await portOf(app);
      const fetchChild = async () => (await readHealth(port))?.children[0] ?? null;
      const crashed = await waitFor(async () => {
        const child = await fetchChild();
        return child?.status === "crashed" ? child : null;
      }, 12_000);

      // Three consecutive failed boots = the initial spawn plus two scheduled restarts.
      expect(crashed.restartCount).toBe(2);
      expect(crashed.restartPending).toBe(false);
      expect(crashed.lastErrorMessage ?? "").toContain("intentional-boot-failure");

      await wait(600);
      const settled = await fetchChild();
      expect(settled?.status).toBe("crashed");
      expect(settled?.restartCount).toBe(2);

      const htmlRes = await fetch(`http://127.0.0.1:${port}/`, { headers: { accept: "text/html" } });
      expect(htmlRes.status).toBe(503);
      expect(htmlRes.headers.get("content-type") ?? "").toContain("text/html");
      const htmlBody = await htmlRes.text();
      expect(htmlBody).toContain("Backend failed to start");
      expect(htmlBody).toContain("intentional-boot-failure");

      const textRes = await fetch(`http://127.0.0.1:${port}/api/anything`);
      expect(textRes.status).toBe(503);
      expect(await textRes.text()).toContain("intentional-boot-failure");
    } finally {
      await app.stop();
      await Promise.race([running, wait(1_000)]);
    }
  }, 20_000);

  test("under akan start tells which sync mends a replica that a left list keeps from booting", async () => {
    const { root, serverPath, runtimeDir } = await makeRoot("left-list");
    const list = path.join(root, "apps/shop/lib/cnst.ts");
    await Bun.write(list, 'export * as post from "./post/post.constant";\n');
    const message = `Cannot find module './post/post.constant' imported from ${list}`;
    await Bun.write(serverPath, `throw new Error(${JSON.stringify(message)});`);
    const cwd = spyOn(process, "cwd").mockReturnValue(root);
    const app = withEnvSet(
      { AKAN_COMMAND_TYPE: "start" },
      () => new AkanApp(serverPath, { replica: 1, runtimeDir, port: 0 }),
    );
    const running = app.start();
    try {
      const port = await portOf(app);
      const said = await waitFor(async () => (await readHealth(port))?.children[0]?.lastErrorMessage ?? null);
      expect(said).toContain("which is gone: run `akan sync shop`.");
    } finally {
      cwd.mockRestore();
      await app.stop();
      await Promise.race([running, wait(1_000)]);
    }
  }, 20_000);

  test("holds a request until a booting replica reports ready", async () => {
    const { serverPath, runtimeDir } = await makeRoot("akan-app-boot-wait-");

    await Bun.write(
      serverPath,
      `
        export const server = {
          async start() {
            Bun.serve({ unix: process.env.AKAN_CHILD_SOCKET, fetch() { return new Response("ok"); } });
            process.on("message", (message) => {
              if (!message || typeof message !== "object") return;
              ${answerHealthPing}
              if (message.type === "shutdown") process.exit(0);
            });
            await Bun.sleep(500);
            process.send?.({
              type: "ready",
              pid: process.pid,
              replicaIdx: 0,
              role: "all",
              upstream: { type: "unix", socketPath: process.env.AKAN_CHILD_SOCKET },
              healthPath: "/_akan/app/child-health",
            });
          },
        };
      `,
    );

    await withApp(serverPath, { replica: 1, runtimeDir }, async (port) => {
      const health = await waitFor(() => readHealth(port));
      expect(health.children[0]?.ready).toBe(false);

      const held = await fetch(`http://127.0.0.1:${port}/while-booting`);
      expect(held.status).toBe(200);
      expect(await held.text()).toBe("ok");
    });
  }, 15_000);

  test("serves a self-reloading page once the upstream wait budget runs out", async () => {
    const { serverPath, runtimeDir } = await makeRoot("akan-app-boot-page-");

    await Bun.write(
      serverPath,
      `
        export const server = {
          async start() {
            Bun.serve({ unix: process.env.AKAN_CHILD_SOCKET, fetch() { return new Response("ok"); } });
            process.on("message", (message) => {
              if (message && typeof message === "object" && message.type === "shutdown") process.exit(0);
            });
            await new Promise(() => {});
          },
        };
      `,
    );

    const originalWait = process.env.AKAN_UPSTREAM_WAIT_MS;
    process.env.AKAN_UPSTREAM_WAIT_MS = "200";
    let app: AkanApp;
    try {
      app = new AkanApp(serverPath, { replica: 1, runtimeDir, port: 0 });
    } finally {
      if (originalWait === undefined) delete process.env.AKAN_UPSTREAM_WAIT_MS;
      else process.env.AKAN_UPSTREAM_WAIT_MS = originalWait;
    }
    const running = app.start();
    try {
      const port = await portOf(app);
      const htmlRes = await waitFor(async () =>
        fetch(`http://127.0.0.1:${port}/`, { headers: { accept: "text/html" } }).catch(() => null),
      );
      expect(htmlRes.status).toBe(503);
      expect(htmlRes.headers.get("content-type") ?? "").toContain("text/html");
      expect(htmlRes.headers.get("cache-control")).toBe("no-store");
      expect(htmlRes.headers.get("x-content-type-options")).toBe("nosniff");
      expect(htmlRes.headers.get("x-frame-options")).toBe("SAMEORIGIN");
      const htmlBody = await htmlRes.text();
      expect(htmlBody).toContain("Backend is starting");
      expect(htmlBody).toContain("location.reload()");

      const koreanRes = await fetch(`http://127.0.0.1:${port}/ko/orders`, { headers: { accept: "text/html" } });
      expect(koreanRes.status).toBe(503);
      const koreanBody = await koreanRes.text();
      expect(koreanBody).toContain('<html lang="ko">');
      expect(koreanBody).toContain("<h1>서버를 시작하고 있습니다</h1>");

      const textRes = await fetch(`http://127.0.0.1:${port}/api/anything`);
      expect(textRes.status).toBe(503);
      expect(await textRes.text()).toContain("No healthy federation child is ready");

      const jsonRes = await fetch(`http://127.0.0.1:${port}/api/anything`, {
        headers: { accept: "application/json" },
      });
      expect(jsonRes.status).toBe(503);
      expect(jsonRes.headers.get("content-type") ?? "").toContain("application/json");
      expect(await jsonRes.json()).toMatchObject({ error: "base.error.serverUnavailable", statusCode: 503 });
    } finally {
      await app.stop();
      await Promise.race([running, wait(1_000)]);
    }
  }, 15_000);

  test("a stop while start is still preparing leaves no child, listener or log socket behind", async () => {
    const { serverPath, runtimeDir } = await makeRoot("akan-app-stop-in-start-");
    await writeOkChild(serverPath, "ok");
    const app = new AkanApp(serverPath, { replica: 1, runtimeDir, port: 0 });
    const running = app.start();
    await app.stop();

    expect(await Promise.race([running.then(() => "returned"), wait(2_000).then(() => "still running")])).toBe(
      "returned",
    );
    await wait(300);
    expect(ListeningPort.of(app)).toBeUndefined();
    expect((await readdir(runtimeDir).catch(() => [])).filter((name) => name.endsWith(".sock"))).toEqual([]);
  }, 20_000);

  test("honors an explicitly configured runtimeDir for child sockets", async () => {
    const { serverPath, runtimeDir } = await makeRoot("akan-rtdir-", "custom-runtime");
    await writeOkChild(serverPath, "ok");

    await withApp(serverPath, { replica: 1, runtimeDir }, async (port) => {
      await waitForReady(port);

      const entries = await readdir(runtimeDir);
      expect(entries.some((name) => /^akan-child-.*\.sock$/.test(name))).toBe(true);
    });
  }, 20_000);

  test("tells a spawned child the gateway hides its stderr, where its Logger would put error lines", async () => {
    const { serverPath, runtimeDir } = await makeRoot("akan-app-child-stderr-");
    await writeOkChild(serverPath, "ok");
    await Bun.write(
      serverPath,
      (await Bun.file(serverPath).text()).replace(
        'return new Response("ok")',
        'return new Response(process.env.AKAN_CHILD_STDERR_HIDDEN ?? "unset")',
      ),
    );

    await withApp(serverPath, { replica: 1, runtimeDir }, async (port) => {
      await waitForReady(port);
      expect(await (await fetch(`http://127.0.0.1:${port}/`)).text()).toBe("1");
    });
  }, 20_000);

  test("prints a child's raw stderr on its own stderr when it writes no log file", async () => {
    const { serverPath, runtimeDir } = await makeRoot("akan-app-child-raw-stderr-");
    await writeNoisyChild(serverPath);
    const logToFile = process.env.AKAN_LOG_TO_FILE;
    process.env.AKAN_LOG_TO_FILE = "0";
    const stderr = spyOn(process.stderr, "write").mockImplementation(() => true);
    try {
      await withApp(serverPath, { replica: 1, runtimeDir }, async (port) => {
        await waitForReady(port);
        await waitFor(async () =>
          writtenTo(stderr).includes("[child:0 federation] [stderr] boot noise\n") ? true : null,
        );
      });
    } finally {
      stderr.mockRestore();
      if (logToFile === undefined) delete process.env.AKAN_LOG_TO_FILE;
      else process.env.AKAN_LOG_TO_FILE = logToFile;
    }
  }, 20_000);

  test("keeps a child's raw stderr to the log file it writes, and prints it too with AKAN_CHILD_STDERR=1", async () => {
    const publicEnv = {
      AKAN_PUBLIC_APP_NAME: "portal",
      AKAN_PUBLIC_REPO_NAME: "repo",
      AKAN_PUBLIC_SERVE_DOMAIN: "localhost",
    };
    const keys = ["AKAN_LOG_TO_FILE", "AKAN_CHILD_STDERR", ...Object.keys(publicEnv)];
    const saved = Object.fromEntries(keys.map((key) => [key, process.env[key]]));
    delete process.env.AKAN_LOG_TO_FILE;
    Object.assign(process.env, publicEnv);
    resetEnvCache();
    const stderr = spyOn(process.stderr, "write").mockImplementation(() => true);
    const bootUntilLogged = async (name: string) => {
      const { serverPath, runtimeDir } = await makeRoot(name);
      await writeNoisyChild(serverPath);
      const logDir = path.join(runtimeDir, "logs");
      await withApp(serverPath, { replica: 1, runtimeDir }, async (port) => {
        await waitForReady(port);
        await waitFor(async () => {
          const childLog = (await readdir(logDir).catch(() => [])).find((file) => file.includes("-0-federation-"));
          const text = childLog ? await readFile(path.join(logDir, childLog), "utf8") : "";
          return text.includes("[child:0 federation] [stderr] boot noise\n") ? true : null;
        });
      });
    };
    try {
      await bootUntilLogged("akan-app-child-file-stderr-");
      expect(writtenTo(stderr)).not.toContain("boot noise");
      process.env.AKAN_CHILD_STDERR = "1";
      await bootUntilLogged("akan-app-child-shown-stderr-");
      expect(writtenTo(stderr)).toContain("[child:0 federation] [stderr] boot noise\n");
    } finally {
      stderr.mockRestore();
      for (const key of keys) {
        if (saved[key] === undefined) delete process.env[key];
        else process.env[key] = saved[key];
      }
      resetEnvCache();
    }
  }, 30_000);

  test("serves immutable client artifacts only while ssr is on", async () => {
    const { root, serverPath, runtimeDir } = await makeRoot("akan-app-web-");

    await Bun.write(path.join(root, ".akan/artifact/client/app.js"), "export const x = 1;\n");
    await writeOkChild(serverPath, "from-child");

    // `GatewayConfig.web` is read at construction, so each case needs its own gateway.
    const readAsset = async (ssr: string | undefined) => {
      if (ssr === undefined) delete process.env.AKAN_SSR;
      else process.env.AKAN_SSR = ssr;
      const app = new AkanApp(serverPath, { replica: 1, runtimeDir, port: 0 });
      const running = app.start();
      try {
        const port = await portOf(app);
        await waitForReady(port);
        return await (await fetch(`http://127.0.0.1:${port}/_akan/client/app.js`)).text();
      } finally {
        delete process.env.AKAN_SSR;
        await app.stop();
        await Promise.race([running, wait(1_000)]);
      }
    };

    expect(await readAsset(undefined)).toContain("export const x = 1;");
    expect(await readAsset("false")).toBe("from-child");
  }, 40_000);

  test("serves immutable artifacts with the asset security headers WebRouter sends", async () => {
    const { root, serverPath, runtimeDir } = await makeRoot("akan-app-asset-headers-");
    await Bun.write(path.join(root, ".akan/artifact/client/app.js"), "export const x = 1;\n");
    await Bun.write(path.join(root, ".akan/artifact/fonts/brand.woff2"), "font-bytes");
    await writeOkChild(serverPath, "from-child");

    await withApp(serverPath, { replica: 1, runtimeDir }, async (port) => {
      await waitForReady(port);
      const res = await fetch(`http://127.0.0.1:${port}/_akan/client/app.js`);
      expect(await res.text()).toContain("export const x = 1;");
      expect(res.headers.get("x-content-type-options")).toBe("nosniff");
      expect(res.headers.get("referrer-policy")).toBe("strict-origin-when-cross-origin");
      expect(res.headers.get("access-control-allow-origin")).toBeNull();
      expect(res.headers.get("x-accel-buffering")).toBe("yes");
      const font = await fetch(`http://127.0.0.1:${port}/_akan/fonts/brand.woff2`);
      expect(await font.text()).toBe("font-bytes");
      expect(font.headers.get("access-control-allow-origin")).toBe("*");
      expect(font.headers.get("x-content-type-options")).toBe("nosniff");
      expect(font.headers.get("x-accel-buffering")).toBeNull();
      const outside = await fetch(`http://127.0.0.1:${port}/_akan/client/..%2Fbase-artifact.json`);
      expect([
        outside.status,
        outside.headers.get("cache-control"),
        outside.headers.get("x-content-type-options"),
      ]).toEqual([404, "no-store", "nosniff"]);
      const ofAnotherVersion = await fetch(`http://127.0.0.1:${port}/_akan/client/gone.js`);
      expect(await ofAnotherVersion.text()).toBe("from-child");
    });
  }, 20_000);

  test("serves a dictionary asset as immutable from its brotli sidecar, and nothing outside dict/", async () => {
    const { root, serverPath, runtimeDir } = await makeRoot("akan-app-dict-asset-");
    const source = 'export const lang = "en";\n';
    await Bun.write(path.join(root, ".akan/artifact/dict/en-abc.js"), source);
    await Bun.write(path.join(root, ".akan/artifact/dict/en-abc.js.br"), brotliCompressSync(source));
    await Bun.write(path.join(root, ".akan/artifact/dict/en.json"), "{}");
    await Bun.write(path.join(root, ".akan/artifact/base-artifact.json"), "{}");
    await writeOkChild(serverPath, "from-child");

    await withApp(serverPath, { replica: 1, runtimeDir }, async (port) => {
      await waitForReady(port);
      const res = await fetch(`http://127.0.0.1:${port}/_akan/dict/en-abc.js`, {
        headers: { "accept-encoding": "br" },
        decompress: false,
      });
      expect(res.status).toBe(200);
      expect(res.headers.get("content-encoding")).toBe("br");
      expect(res.headers.get("cache-control")).toBe("public, max-age=31536000, immutable");
      expect(brotliDecompressSync(new Uint8Array(await res.arrayBuffer())).toString()).toBe(source);
      const current = await fetch(`http://127.0.0.1:${port}/_akan/dict/en.json`);
      expect([current.status, current.headers.get("cache-control")]).toEqual([200, "no-cache"]);
      const escaped = await fetch(`http://127.0.0.1:${port}/_akan/dict/..%2Fbase-artifact.json`);
      expect(escaped.status).toBe(404);
    });
  }, 20_000);

  test("serves each artifact prefix from its own folder only", async () => {
    const { root, serverPath, runtimeDir } = await makeRoot("akan-app-artifact-folders-");
    await Bun.write(path.join(root, ".akan/artifact/base-artifact.json"), "{}");
    await Bun.write(path.join(root, ".akan/artifact/server/pages-abc.js"), "export const pages = {};");
    await Bun.write(path.join(root, ".akan/artifact/styles/root-abc.css"), "body{}");
    await Bun.write(path.join(root, ".akan/artifact/fonts/brand.woff2"), "font-bytes");
    await writeOkChild(serverPath, "from-child");

    await withApp(serverPath, { replica: 1, runtimeDir }, async (port) => {
      await waitForReady(port);
      const statusOf = async (pathname: string) => (await fetch(`http://127.0.0.1:${port}/_akan/${pathname}`)).status;
      const escapes = ["styles", "fonts", "client", "dict"].flatMap((folder) =>
        ["..%2Fbase-artifact.json", "..%5Cbase-artifact.json", "..%2Fserver%2Fpages-abc.js"].map(
          (name) => `${folder}/${name}`,
        ),
      );

      expect(await statusOf("styles/root-abc.css")).toBe(200);
      expect(await statusOf("fonts/brand.woff2")).toBe(200);
      const answerTo = async (escape: string) => {
        const answer = await fetch(`http://127.0.0.1:${port}/_akan/${escape}`);
        return answer.status === 404 ? 404 : await answer.text();
      };
      //? A backslash is part of a file's name off Windows, and no file here has that one: the replica is asked.
      const refusal = (escape: string) => (escape.includes("%5C") && process.platform !== "win32" ? "from-child" : 404);
      expect(
        Object.fromEntries(await Promise.all(escapes.map(async (escape) => [escape, await answerTo(escape)]))),
      ).toEqual(Object.fromEntries(escapes.map((escape) => [escape, refusal(escape)])));
    });
  }, 20_000);

  test("force-kills a child that ignores graceful shutdown within the shutdown budget", async () => {
    const { serverPath, runtimeDir } = await makeRoot("akan-app-slow-shutdown-");

    await Bun.write(
      serverPath,
      `
          export const server = {
            async start() {
              const http = Bun.serve({
                unix: process.env.AKAN_CHILD_SOCKET,
                fetch() { return new Response("ok"); },
              });
              // Simulate a hung shutdown: ignore the shutdown message and trap SIGTERM.
              process.on("SIGTERM", () => {});
              process.on("message", (message) => {
                if (!message || typeof message !== "object") return;
                ${answerHealthPing}
              });
              ${sendReady()}
            },
          };
        `,
    );

    const originalWait = process.env.AKAN_CHILD_SHUTDOWN_WAIT_MS;
    process.env.AKAN_CHILD_SHUTDOWN_WAIT_MS = "500";
    const app = new AkanApp(serverPath, { replica: 1, runtimeDir, port: 0 });
    const running = app.start();
    try {
      const port = await portOf(app);
      const health = await waitFor(async () => {
        const body = await readHealth(port);
        return body?.children[0]?.ready && body.children[0].pid ? body : null;
      });
      const childPid = health.children[0]?.pid;
      if (!childPid) throw new Error("child pid missing from health status");

      const stopStarted = Date.now();
      await app.stop();
      expect(Date.now() - stopStarted).toBeLessThan(4_000);

      const isAlive = (pid: number) => {
        try {
          process.kill(pid, 0);
          return true;
        } catch {
          return false;
        }
      };
      expect(isAlive(childPid)).toBe(false);
    } finally {
      await app.stop();
      if (originalWait === undefined) delete process.env.AKAN_CHILD_SHUTDOWN_WAIT_MS;
      else process.env.AKAN_CHILD_SHUTDOWN_WAIT_MS = originalWait;
      await Promise.race([running, wait(1_000)]);
    }
  }, 20_000);

  test("routes websocket upgrades via the child-reported ws upstream, and answers a plain GET there 426", async () => {
    const { serverPath, runtimeDir } = await makeRoot("akan-app-ws-upstream-");

    await Bun.write(
      serverPath,
      `
          export const server = {
            async start() {
              const http = Bun.serve({
                unix: process.env.AKAN_CHILD_SOCKET,
                fetch() { return new Response("ok"); },
              });
              // Bind an ephemeral ws port instead of the preferred AKAN_CHILD_WS_PORT and report
              // it back, as a child does after falling back from a port collision.
              const ws = Bun.serve({
                port: 0,
                fetch(req, server) {
                  if (server.upgrade(req, { data: {} })) return undefined;
                  return new Response("no-upgrade");
                },
                websocket: {
                  message(socket, message) { socket.send("echo:" + message); },
                },
              });
              process.on("message", (message) => {
                if (!message || typeof message !== "object") return;
                ${answerHealthPing}
                if (message.type === "shutdown") {
                  http.stop(true);
                  ws.stop(true);
                  process.exit(0);
                }
              });
              ${sendReady(`{ type: "tcp", host: "127.0.0.1", port: ws.port }`)}
            },
          };
        `,
    );

    await withApp(serverPath, { replica: 1, runtimeDir }, async (port) => {
      await waitForReady(port);

      const socket = new WebSocket(`ws://127.0.0.1:${port}/api/ws`);
      const reply = await new Promise<string>((resolve, reject) => {
        const timeout = setTimeout(() => reject(new Error("timed out waiting for ws echo")), 5_000);
        socket.addEventListener("open", () => socket.send("hello"));
        socket.addEventListener("message", (event) => {
          clearTimeout(timeout);
          resolve(String(event.data));
        });
        socket.addEventListener("error", () => {
          clearTimeout(timeout);
          reject(new Error("ws connection failed"));
        });
      });
      socket.close();
      expect(reply).toBe("echo:hello");

      const plain = await fetch(`http://127.0.0.1:${port}/api/ws`);
      expect(plain.status).toBe(426);
      expect(plain.headers.get("upgrade")).toBe("websocket");
    });
  }, 20_000);

  test("refuses a body over the request limit at the gateway, declared or streamed, and relays an upload", async () => {
    const { serverPath, runtimeDir } = await makeRoot("akan-app-body-limit-");
    await Bun.write(
      serverPath,
      `
          export const server = {
            async start() {
              const http = Bun.serve({
                unix: process.env.AKAN_CHILD_SOCKET,
                async fetch(req) { return new Response(String((await req.arrayBuffer()).byteLength)); },
              });
              process.on("message", (message) => {
                if (!message || typeof message !== "object") return;
                ${answerHealthPing}
                if (message.type === "shutdown") {
                  http.stop(true);
                  process.exit(0);
                }
              });
              ${sendReady()}
            },
          };
        `,
    );
    const app = withEnvSet(
      { AKAN_MAX_REQUEST_BODY: "1kb" },
      () => new AkanApp(serverPath, { replica: 1, runtimeDir, port: 0 }),
    );
    const running = app.start();
    try {
      const port = await portOf(app);
      await waitForReady(port);
      const url = `http://127.0.0.1:${port}/api/echo`;
      const json = { "content-type": "application/json" };
      const declared = await fetch(url, { method: "POST", headers: json, body: "a".repeat(2048) });
      expect(declared.status).toBe(413);
      const streamed = await fetch(url, {
        method: "POST",
        headers: json,
        body: new Blob([new Uint8Array(2048)]).stream(),
        duplex: "half",
      } as never);
      expect(streamed.status).toBe(413);
      const form = new FormData();
      form.append("file", new Blob([new Uint8Array(4096)]), "a.bin");
      expect((await fetch(url, { method: "POST", body: form })).status).toBe(200);
      expect(await (await fetch(url, { method: "POST", headers: json, body: "{}" })).text()).toBe("2");
    } finally {
      await app.stop();
      await Promise.race([running, wait(1_000)]);
    }
  }, 20_000);

  test("closes a socket that sends too much before its replica's socket opens, and caps sockets per address", async () => {
    const { serverPath, runtimeDir } = await makeRoot("akan-app-ws-bounds-");
    await Bun.write(
      serverPath,
      `
          export const server = {
            async start() {
              const http = Bun.serve({ unix: process.env.AKAN_CHILD_SOCKET, fetch() { return new Response("ok"); } });
              const ws = Bun.serve({
                port: 0,
                async fetch(req, server) {
                  if (new URL(req.url).searchParams.has("slow")) await Bun.sleep(3_000);
                  if (server.upgrade(req, { data: {} })) return undefined;
                  return new Response("no-upgrade");
                },
                websocket: { message(socket, message) { socket.send("echo:" + String(message).slice(0, 8)); } },
              });
              process.on("message", (message) => {
                if (!message || typeof message !== "object") return;
                ${answerHealthPing}
                if (message.type === "shutdown") {
                  http.stop(true);
                  ws.stop(true);
                  process.exit(0);
                }
              });
              ${sendReady(`{ type: "tcp", host: "127.0.0.1", port: ws.port }`)}
            },
          };
        `,
    );
    const app = withEnvSet(
      { AKAN_MAX_WEBSOCKETS_PER_IP: "1" },
      () => new AkanApp(serverPath, { replica: 1, runtimeDir, port: 0 }),
    );
    const running = app.start();
    let port = 0;
    const connect = (query = "") => {
      const socket = new WebSocket(`ws://127.0.0.1:${port}/api/ws${query}`);
      const outcome = new Promise<"open" | "refused">((resolve) => {
        socket.addEventListener("open", () => resolve("open"));
        socket.addEventListener("error", () => resolve("refused"));
      });
      const closed = new Promise<number>((resolve) => socket.addEventListener("close", (event) => resolve(event.code)));
      return { socket, outcome, closed };
    };
    try {
      port = await portOf(app);
      await waitForReady(port);
      const first = connect();
      expect(await withTimeout(first.outcome, "first socket")).toBe("open");
      const second = connect();
      expect(await withTimeout(second.outcome, "second socket")).toBe("refused");
      first.socket.close();
      await withTimeout(first.closed, "first close");

      const flooding = connect("?slow=1");
      expect(await withTimeout(flooding.outcome, "slow socket")).toBe("open");
      const frame = "x".repeat(600 * 1024);
      flooding.socket.send(frame);
      flooding.socket.send(frame);
      expect(await withTimeout(flooding.closed, "flood close")).toBe(1009);

      const after = connect();
      expect(await withTimeout(after.outcome, "socket after close")).toBe("open");
      after.socket.close();
    } finally {
      await app.stop();
      await Promise.race([running, wait(1_000)]);
    }
  }, 20_000);

  test("hands a replica the client address the gateway resolved, over HTTP and websocket alike", async () => {
    const { serverPath, runtimeDir } = await makeRoot("akan-app-client-address-");
    const trustedProxyPath = JSON.stringify(path.join(import.meta.dir, "..", "common", "TrustedProxy.ts"));

    await Bun.write(
      serverPath,
      `
          import { TrustedProxy } from ${trustedProxyPath};
          export const server = {
            async start() {
              const http = Bun.serve({
                unix: process.env.AKAN_CHILD_SOCKET,
                fetch(req) {
                  return Response.json({
                    address: TrustedProxy.clientAddress(req.headers, null),
                    forwardedFor: req.headers.get("x-forwarded-for"),
                  });
                },
              });
              const ws = Bun.serve({
                port: 0,
                hostname: "127.0.0.1",
                fetch(req, server) {
                  const address = TrustedProxy.clientAddress(req.headers, server.requestIP(req)?.address);
                  if (server.upgrade(req, { data: { address } })) return undefined;
                  return new Response("no-upgrade");
                },
                websocket: {
                  open(socket) { socket.send(String(socket.data.address)); },
                  message() {},
                },
              });
              process.on("message", (message) => {
                if (!message || typeof message !== "object") return;
                ${answerHealthPing}
                if (message.type === "shutdown") {
                  http.stop(true);
                  ws.stop(true);
                  process.exit(0);
                }
              });
              ${sendReady(`{ type: "tcp", host: "127.0.0.1", port: ws.port }`)}
            },
          };
        `,
    );

    const forged = { "x-real-ip": "198.51.100.66", "x-forwarded-for": "198.51.100.7, 203.0.113.9" };
    let port = 0;
    const whoami = async (headers: Record<string, string>) =>
      await (await fetch(`http://127.0.0.1:${port}/whoami`, { headers })).json();
    const wsAddress = async (headers: Record<string, string>) => {
      const socket = new WebSocket(`ws://127.0.0.1:${port}/api/ws`, { headers } as unknown as string[]);
      try {
        return await withTimeout(
          new Promise<string>((resolve) => {
            socket.addEventListener("message", (event) => resolve(String(event.data)), { once: true });
          }),
          "timed out waiting for the replica's ws answer",
        );
      } finally {
        socket.close();
      }
    };

    try {
      await withApp(serverPath, { replica: 1, runtimeDir }, async (bound) => {
        port = bound;
        await waitForReady(port);
        expect(await whoami(forged)).toEqual({ address: "198.51.100.66", forwardedFor: "198.51.100.66" });
        expect(await wsAddress(forged)).toBe("198.51.100.66");

        TrustedProxy.configure("private");
        expect(await whoami(forged)).toEqual({ address: "203.0.113.9", forwardedFor: "203.0.113.9" });
        const behindProxies = { "x-forwarded-for": "198.51.100.7, 10.0.0.9, 192.168.0.4" };
        expect(await whoami(behindProxies)).toEqual({ address: "198.51.100.7", forwardedFor: "198.51.100.7" });
        expect(await wsAddress(forged)).toBe("203.0.113.9");
      });
    } finally {
      TrustedProxy.reset();
    }
  }, 20_000);

  test("answers health with its status alone and metrics with 401 to a caller without the token", async () => {
    const { serverPath, runtimeDir } = await makeRoot("akan-app-status-access-");
    await writeOkChild(serverPath, "ok");
    const saved = { env: process.env.AKAN_PUBLIC_ENV, logToken: process.env.AKAN_LOG_STREAM_TOKEN };
    process.env.AKAN_PUBLIC_ENV = "debug";
    process.env.AKAN_LOG_STREAM_TOKEN = "akan-app-test-log-token";
    let port = 0;
    const statusOf = (pathname: string, headers: Record<string, string> = {}) =>
      fetch(`http://127.0.0.1:${port}/_akan/app/${pathname}`, { headers });

    try {
      await withApp(serverPath, { replica: 1, runtimeDir }, async (bound) => {
        port = bound;
        await waitForReady(port);

        for (const headers of [{}, { authorization: "Bearer not-the-token" }] as Record<string, string>[]) {
          const health = await statusOf("health", headers);
          expect(health.status).toBe(200);
          expect(health.headers.get("cache-control")).toBe("no-store");
          expect(await health.json()).toEqual({ status: "running" });
          const metrics = await statusOf("metrics", headers);
          expect(metrics.status).toBe(401);
          expect(metrics.headers.get("www-authenticate")).toBe("Bearer");
        }

        for (const headers of [statusAuth, { authorization: "Bearer akan-app-test-log-token" }]) {
          const health = (await (await statusOf("health", headers)).json()) as { children: ChildHealth[] };
          expect(health.children[0]?.ready).toBe(true);
          expect(health.children[0]?.pid).toBeNumber();
          const metrics = await statusOf("metrics", headers);
          expect(metrics.status).toBe(200);
          expect(await metrics.json()).toHaveProperty("children");
        }

        const from = (address: string, presented: string) => ({
          "x-forwarded-for": address,
          authorization: `Bearer ${presented}`,
        });
        for (let attempt = 0; attempt < 10; attempt++)
          expect((await statusOf("metrics", from("198.51.100.4", "not-the-token"))).status).toBe(401);
        expect((await statusOf("metrics", from("198.51.100.4", statusToken))).status).toBe(401);
        expect((await statusOf("metrics", from("198.51.100.5", statusToken))).status).toBe(200);
      });
    } finally {
      if (saved.env === undefined) delete process.env.AKAN_PUBLIC_ENV;
      else process.env.AKAN_PUBLIC_ENV = saved.env;
      if (saved.logToken === undefined) delete process.env.AKAN_LOG_STREAM_TOKEN;
      else process.env.AKAN_LOG_STREAM_TOKEN = saved.logToken;
    }
  }, 20_000);

  test("under akan start answers loopback names, IP literals and the app's own hosts, and refuses any other Host", async () => {
    const { root, serverPath, runtimeDir } = await makeRoot("akan-app-dev-hosts-");
    await writeOkChild(serverPath, "page");
    await Bun.write(
      path.join(root, ".akan", "artifact", "base-artifact.json"),
      JSON.stringify({ domains: ["shop.example.com"] }),
    );
    const identity = {
      AKAN_PUBLIC_APP_NAME: "alpha",
      AKAN_PUBLIC_REPO_NAME: "akanjs",
      AKAN_PUBLIC_SERVE_DOMAIN: "akanjs.com",
    };
    const saved = Object.fromEntries(Object.keys(identity).map((key) => [key, process.env[key]]));
    Object.assign(process.env, identity);
    const app = withEnvSet(
      { AKAN_COMMAND_TYPE: "start" },
      () => new AkanApp(serverPath, { replica: 1, runtimeDir, port: 0 }),
    );
    const running = app.start();
    let port = 0;
    const at = (pathname: string, host: string) => fetch(`http://127.0.0.1:${port}${pathname}`, { headers: { host } });
    try {
      port = await portOf(app);
      await waitForReady(port);
      for (const pathname of ["/", "/_akan/studio", "/_akan/devtools"]) {
        const refused = await at(pathname, `evil.test:${port}`);
        expect(refused.status).toBe(403);
        expect(await refused.text()).toContain("AKAN_ALLOWED_HOSTS");
      }
      expect(await upgradeStatusOf(port, "/_akan/hmr", `evil.test:${port}`)).toBe(403);

      for (const host of ["localhost", "127.0.0.1", "[::1]", "192.168.0.12", "shop.example.com"])
        expect([host, await (await at("/", `${host}:${port}`)).text()]).toEqual([host, "page"]);
      expect(await upgradeStatusOf(port, "/_akan/hmr", `localhost:${port}`)).toBe(101);
    } finally {
      await app.stop();
      await Promise.race([running, wait(1_000)]);
      for (const [key, value] of Object.entries(saved)) {
        if (value === undefined) delete process.env[key];
        else process.env[key] = value;
      }
    }
  }, 20_000);

  test("under akan start answers a Host it cannot place yet as starting, then admits the hosts of the artifact a replica came up on and refuses the rest", async () => {
    const { root, serverPath, runtimeDir } = await makeRoot("akan-app-late-hosts-");
    const artifactPath = path.join(root, ".akan", "artifact", "base-artifact.json");
    const goPath = path.join(root, "go");
    await writeOkChild(serverPath, "page");
    await Bun.write(
      serverPath,
      (await Bun.file(serverPath).text()).replace(
        "async start() {",
        `async start() { while (!(await Bun.file(${JSON.stringify(goPath)}).exists())) await Bun.sleep(20); await Bun.write(${JSON.stringify(artifactPath)}, JSON.stringify({ domains: ["late.example.com"] }));`,
      ),
    );
    const identity = {
      AKAN_PUBLIC_APP_NAME: "alpha",
      AKAN_PUBLIC_REPO_NAME: "akanjs",
      AKAN_PUBLIC_SERVE_DOMAIN: "akanjs.com",
    };
    const saved = Object.fromEntries(Object.keys(identity).map((key) => [key, process.env[key]]));
    Object.assign(process.env, identity);
    const app = withEnvSet(
      { AKAN_COMMAND_TYPE: "start" },
      () => new AkanApp(serverPath, { replica: 1, runtimeDir, port: 0 }),
    );
    process.env.AKAN_DEV_AWAIT_ARTIFACT = "1";
    const running = app.start();
    try {
      const port = await portOf(app);
      const at = (host: string) => fetch(`http://127.0.0.1:${port}/`, { headers: { host: `${host}:${port}` } });
      for (const host of ["late.example.com", "evil.test"]) {
        const early = await at(host);
        expect([host, early.status]).toEqual([host, 503]);
        expect(await early.text()).not.toContain("AKAN_ALLOWED_HOSTS");
      }

      await Bun.write(goPath, "");
      await waitForReady(port);

      const own = await at("late.example.com");
      expect([own.status, await own.text()]).toEqual([200, "page"]);
      const other = await at("evil.test");
      expect(other.status).toBe(403);
      expect(await other.text()).toContain("AKAN_ALLOWED_HOSTS");
      expect(process.env.AKAN_DEV_AWAIT_ARTIFACT).toBeUndefined();
    } finally {
      delete process.env.AKAN_DEV_AWAIT_ARTIFACT;
      await app.stop();
      await Promise.race([running, wait(1_000)]);
      for (const [key, value] of Object.entries(saved)) {
        if (value === undefined) delete process.env[key];
        else process.env[key] = value;
      }
    }
  }, 20_000);

  test("under akan start keeps a replica that listened before its artifact from settling the hosts and the await flag", async () => {
    const { root, serverPath, runtimeDir } = await makeRoot("akan-app-web-pending-");
    const artifactPath = path.join(root, ".akan", "artifact", "base-artifact.json");
    const goPath = path.join(root, "go");
    await Bun.write(
      serverPath,
      `
        export const server = {
          async start() {
            const http = Bun.serve({ unix: process.env.AKAN_CHILD_SOCKET, fetch() { return new Response("api"); } });
            process.on("message", (message) => {
              if (!message || typeof message !== "object") return;
              ${answerHealthPing}
              if (message.type === "shutdown") {
                http.stop(true);
                process.exit(0);
              }
            });
            const ready = (extra) => process.send?.({
              type: "ready",
              pid: process.pid,
              replicaIdx: Number(process.env.AKAN_REPLICA_IDX ?? 0),
              role: process.env.SERVER_MODE ?? "all",
              upstream: { type: "unix", socketPath: process.env.AKAN_CHILD_SOCKET },
              healthPath: "/_akan/app/child-health",
              ...extra,
            });
            ready({ rscWorker: "starting", webPending: true });
            while (!(await Bun.file(${JSON.stringify(goPath)}).exists())) await Bun.sleep(20);
            await Bun.write(${JSON.stringify(artifactPath)}, JSON.stringify({ domains: ["pending.example.com"] }));
            ready({});
          },
        };
      `,
    );
    const identity = {
      AKAN_PUBLIC_APP_NAME: "alpha",
      AKAN_PUBLIC_REPO_NAME: "akanjs",
      AKAN_PUBLIC_SERVE_DOMAIN: "akanjs.com",
    };
    const saved = Object.fromEntries(Object.keys(identity).map((key) => [key, process.env[key]]));
    Object.assign(process.env, identity);
    const app = withEnvSet(
      { AKAN_COMMAND_TYPE: "start" },
      () => new AkanApp(serverPath, { replica: 1, runtimeDir, port: 0 }),
    );
    process.env.AKAN_DEV_AWAIT_ARTIFACT = "1";
    process.env.AKAN_DEV_MIGRATIONS = "{}";
    const running = app.start();
    try {
      const port = await portOf(app);
      const at = (host: string) => fetch(`http://127.0.0.1:${port}/`, { headers: { host: `${host}:${port}` } });
      const local = await at("localhost");
      expect([local.status, await local.text()]).toEqual([200, "api"]);
      expect((await at("pending.example.com")).status).toBe(503);
      expect(process.env.AKAN_DEV_AWAIT_ARTIFACT).toBe("1");

      await Bun.write(goPath, "");
      const own = await waitFor(async () => {
        const res = await at("pending.example.com");
        return res.status === 503 ? null : res;
      });

      expect([own.status, await own.text()]).toEqual([200, "api"]);
      expect(process.env.AKAN_DEV_AWAIT_ARTIFACT).toBeUndefined();
      expect(process.env.AKAN_DEV_MIGRATIONS).toBeUndefined();
    } finally {
      delete process.env.AKAN_DEV_AWAIT_ARTIFACT;
      delete process.env.AKAN_DEV_MIGRATIONS;
      await app.stop();
      await Promise.race([running, wait(1_000)]);
      for (const [key, value] of Object.entries(saved)) {
        if (value === undefined) delete process.env[key];
        else process.env[key] = value;
      }
    }
  }, 20_000);

  test("under akan start shows a browser why the first build failed, once its host has told of it", async () => {
    const { serverPath, runtimeDir } = await makeRoot("failed-build");
    await writeOkChild(serverPath, "page");
    await Bun.write(
      serverPath,
      (await Bun.file(serverPath).text()).replace(/new Response\([^)]*\)/, "new Response(null, { status: 404 })"),
    );
    const app = withEnvSet(
      { AKAN_COMMAND_TYPE: "start" },
      () => new AkanApp(serverPath, { replica: 1, runtimeDir, port: 0 }),
    );
    const running = app.start();
    try {
      const port = await portOf(app);
      const seen = async () => {
        const res = await fetch(`http://localhost:${port}/orders`, { headers: { accept: "text/html" } });
        return [res.status, (await res.text()).includes("Boot build failed: Unexpected }")];
      };
      expect(await waitFor(async () => ((await seen())[0] === 404 ? true : null))).toBe(true);
      process.emit(
        "message",
        {
          type: "build-status",
          data: { generation: 0, phase: "pages", ok: false, files: [], message: "Boot build failed: Unexpected }" },
        },
        undefined,
      );
      expect(await seen()).toEqual([503, true]);
    } finally {
      await app.stop();
      await Promise.race([running, wait(1_000)]);
    }
  }, 20_000);

  const onDeployedGateway = async (
    name: string,
    env: Record<string, string | undefined>,
    run: (at: (pathname: string, host: string) => Promise<Response>, port: number) => Promise<void>,
  ) => {
    const { root, serverPath, runtimeDir } = await makeRoot(name);
    await writeOkChild(serverPath, "page");
    await Bun.write(
      path.join(root, ".akan", "artifact", "base-artifact.json"),
      JSON.stringify({ domains: ["shop.example.com"] }),
    );
    const identity: Record<string, string | undefined> = {
      AKAN_PUBLIC_APP_NAME: "alpha",
      AKAN_PUBLIC_REPO_NAME: "akanjs",
      AKAN_PUBLIC_SERVE_DOMAIN: "akanjs.com",
      AKAN_PUBLIC_ENV: "debug",
      NODE_ENV: "production",
      AKAN_COMMAND_TYPE: undefined,
      AKAN_ALLOWED_HOSTS: undefined,
      AKAN_DEVTOOLS: undefined,
      AKAN_LOG_DEBUG_HEADER: undefined,
      AKAN_EXPOSE_RSC_MANIFEST: undefined,
      ...env,
    };
    const saved = Object.fromEntries(Object.keys(identity).map((key) => [key, process.env[key]]));
    const restore = (values: Record<string, string | undefined>) => {
      for (const [key, value] of Object.entries(values)) {
        if (value === undefined) delete process.env[key];
        else process.env[key] = value;
      }
    };
    restore(identity);
    resetEnvCache();
    const app = new AkanApp(serverPath, { replica: 1, runtimeDir, port: 0 });
    const running = app.start();
    try {
      const port = await portOf(app);
      await waitForReady(port);
      await run((pathname, host) => fetch(`http://127.0.0.1:${port}${pathname}`, { headers: { host } }), port);
    } finally {
      await app.stop();
      await Promise.race([running, wait(1_000)]);
      restore(saved);
      resetEnvCache();
    }
  };

  test("on a deployed server answers a dev route only for the app's own hosts, and any Host for the rest", async () => {
    const devtools = { AKAN_DEVTOOLS: "true", AKAN_LOG_DEBUG_HEADER: "a-debug-secret-of-at-least-32-characters" };
    await onDeployedGateway("akan-app-deployed-dev-hosts-", devtools, async (at, port) => {
      for (const pathname of ["/_akan/studio", "/_akan//devtools", "/__rsc/manifest", "/_akan/ssr-dev/page.js"]) {
        const refused = await at(pathname, `evil.test:${port}`);
        expect([pathname, refused.status]).toEqual([pathname, 403]);
      }
      expect(await upgradeStatusOf(port, "/_akan/hmr", `evil.test:${port}`)).toBe(403);
      expect(await (await at("/en/tasks", `evil.test:${port}`)).text()).toBe("page");
      for (const host of ["localhost", "127.0.0.1", "alpha-debug.akanjs.com", "shop.example.com"])
        expect([host, await (await at("/_akan/studio", `${host}:${port}`)).text()]).toEqual([host, "page"]);
    });
  }, 20_000);

  test("on a deployed server with every dev surface closed, relays a dev path like any path the app does not know", async () => {
    await onDeployedGateway("akan-app-deployed-closed-", {}, async (at, port) => {
      for (const pathname of ["/_akan/studio", "/_akan/devtools", "/__rsc/manifest", "/_akan/ssr-dev/page.js"])
        expect([pathname, await (await at(pathname, `evil.test:${port}`)).text()]).toEqual([pathname, "page"]);
    });
    await onDeployedGateway("akan-app-deployed-manifest-", { AKAN_EXPOSE_RSC_MANIFEST: "1" }, async (at, port) => {
      expect((await at("/__rsc/manifest", `evil.test:${port}`)).status).toBe(403);
      expect(await (await at("/__rsc/manifest", `localhost:${port}`)).text()).toBe("page");
    });
  }, 30_000);

  test("answers ready 503 until a replica is ready and again once the last one dies, while health stays 200", async () => {
    const { root, serverPath, runtimeDir } = await makeRoot("akan-app-ready-");
    const goPath = path.join(root, "go");
    const counterPath = path.join(root, "counter.txt");
    await Bun.write(
      serverPath,
      `
        const counterPath = ${JSON.stringify(counterPath)};
        export const server = {
          async start() {
            const file = Bun.file(counterPath);
            const boot = (await file.exists() ? Number(await file.text()) : 0) + 1;
            await Bun.write(counterPath, String(boot));
            Bun.serve({
              unix: process.env.AKAN_CHILD_SOCKET,
              fetch(req) {
                if (new URL(req.url).pathname === "/die") setTimeout(() => process.exit(1), 10);
                return new Response("ok");
              },
            });
            process.on("message", (message) => {
              if (!message || typeof message !== "object") return;
              ${answerHealthPing}
              if (message.type === "shutdown") process.exit(0);
            });
            if (boot > 1) return;
            while (!(await Bun.file(${JSON.stringify(goPath)}).exists())) await Bun.sleep(20);
            ${sendReady()}
          },
        };
      `,
    );
    let port = 0;
    const statusOf = (pathname: string, headers: Record<string, string> = {}) =>
      fetch(`http://127.0.0.1:${port}/_akan/app/${pathname}`, { headers }).catch(() => null);
    const readyAnswering = (code: number, headers: Record<string, string> = {}) =>
      waitFor(async () => {
        const res = await statusOf("ready", headers);
        return res?.status === code ? res : null;
      });
    const saved = process.env.AKAN_PUBLIC_ENV;
    process.env.AKAN_PUBLIC_ENV = "debug";

    try {
      await withApp(serverPath, { replica: 1, runtimeDir }, async (bound) => {
        port = bound;
        const booting = await readyAnswering(503, statusAuth);
        expect(await booting.json()).toMatchObject({
          status: "unavailable",
          ready: false,
          children: [{ ready: false }],
        });
        expect((await statusOf("health"))?.status).toBe(200);

        await Bun.write(goPath, "");
        const serving = await readyAnswering(200, statusAuth);
        expect(await serving.json()).toMatchObject({ status: "ready", ready: true, children: [{ ready: true }] });
        expect(await (await readyAnswering(200)).json()).toEqual({ status: "ready" });

        expect(await (await fetch(`http://127.0.0.1:${port}/die`)).text()).toBe("ok");
        const dead = await readyAnswering(503);
        expect(dead.headers.get("cache-control")).toBe("no-store");
        expect(await dead.json()).toEqual({ status: "unavailable" });
        const health = await statusOf("health");
        expect(health?.status).toBe(200);
        expect(await health?.json()).toEqual({ status: "running" });
      });
    } finally {
      if (saved === undefined) delete process.env.AKAN_PUBLIC_ENV;
      else process.env.AKAN_PUBLIC_ENV = saved;
    }
  }, 20_000);

  test("is ready on a batch-only gateway once a batch replica is, since it serves no traffic to wait for", async () => {
    const { serverPath, runtimeDir } = await makeRoot("akan-app-ready-batch-");
    await Bun.write(
      serverPath,
      `
        export const server = {
          async start() {
            process.on("message", (message) => {
              if (!message || typeof message !== "object") return;
              ${answerHealthPing}
              if (message.type === "shutdown") process.exit(0);
            });
            process.send?.({ type: "ready", pid: process.pid, replicaIdx: 0, role: "batch" });
          },
        };
      `,
    );

    await withApp(serverPath, { replica: "0,1,0", runtimeDir }, async (port) => {
      const ready = await waitFor(async () => {
        const res = await fetch(`http://127.0.0.1:${port}/_akan/app/ready`, { headers: statusAuth }).catch(() => null);
        return res?.status === 200 ? res : null;
      });
      expect(await ready.json()).toMatchObject({ ready: true, children: [{ role: "batch", ready: true }] });
    });
  }, 15_000);

  test("answers ready 503 while a replica's RSC worker restarts, and 200 again once its pong says it is back", async () => {
    const { root, serverPath, runtimeDir } = await makeRoot("akan-app-ready-rsc-");
    let port = 0;
    const workerPath = path.join(root, "worker.txt");
    await Bun.write(workerPath, "starting");
    await Bun.write(
      serverPath,
      `
        export const server = {
          async start() {
            Bun.serve({ unix: process.env.AKAN_CHILD_SOCKET, fetch: () => new Response("ok") });
            const worker = () => Bun.file(${JSON.stringify(workerPath)}).text();
            process.on("message", async (message) => {
              if (!message || typeof message !== "object") return;
              if (message.type === "health.ping")
                process.send?.({ type: "health.pong", nonce: message.nonce, sentAt: message.sentAt, pid: process.pid, rscWorker: await worker() });
              if (message.type === "shutdown") process.exit(0);
            });
            process.send?.({ type: "ready", pid: process.pid, replicaIdx: 0, role: "all", upstream: { type: "unix", socketPath: process.env.AKAN_CHILD_SOCKET }, rscWorker: await worker() });
          },
        };
      `,
    );
    const readyAnswering = (code: number) =>
      waitFor(async () => {
        const res = await fetch(`http://127.0.0.1:${port}/_akan/app/ready`, { headers: statusAuth }).catch(() => null);
        return res?.status === code ? res : null;
      }, 8_000);

    await withApp(serverPath, { replica: 1, runtimeDir }, async (bound) => {
      port = bound;
      await waitForReady(port);
      expect(await (await readyAnswering(503)).json()).toMatchObject({
        ready: false,
        children: [{ ready: true, rscWorker: "starting" }],
      });
      await Bun.write(workerPath, "ready");
      expect(await (await readyAnswering(200)).json()).toMatchObject({
        ready: true,
        children: [{ rscWorker: "ready" }],
      });
      await Bun.write(workerPath, "restarting");
      expect(await (await readyAnswering(503)).json()).toMatchObject({ children: [{ rscWorker: "restarting" }] });
      expect(await (await fetch(`http://127.0.0.1:${port}/`)).text()).toBe("ok");
      await Bun.write(workerPath, "ready");
      await readyAnswering(200);
    });
  }, 30_000);

  test("compresses a replica's JSON for the client, and relays one past 4 MiB as it came", async () => {
    const { serverPath, runtimeDir } = await makeRoot("akan-app-json-");

    await Bun.write(
      serverPath,
      `
          const rows = (count) => JSON.stringify(Array.from({ length: count }, (_, id) => ({ id, title: "repeated title" })));
          const bodies = { "/small": rows(200), "/large": rows(160_000) };
          export const server = {
            async start() {
              const http = Bun.serve({
                unix: process.env.AKAN_CHILD_SOCKET,
                fetch(req) {
                  return new Response(bodies[new URL(req.url).pathname] ?? "", { headers: { "content-type": "application/json" } });
                },
              });
              process.on("message", (message) => {
                if (!message || typeof message !== "object") return;
                ${answerHealthPing}
                if (message.type === "shutdown") {
                  http.stop(true);
                  process.exit(0);
                }
              });
              ${sendReady()}
            },
          };
        `,
    );

    await withApp(serverPath, { replica: 1, runtimeDir }, async (port) => {
      await waitForReady(port);
      const small = await fetch(`http://127.0.0.1:${port}/small`, { headers: { "accept-encoding": "br" } });
      expect(small.headers.get("content-encoding")).toBe("br");
      expect(((await small.json()) as unknown[]).length).toBe(200);

      const large = await fetch(`http://127.0.0.1:${port}/large`, { headers: { "accept-encoding": "br" } });
      expect(large.headers.get("content-encoding")).toBeNull();
      expect(((await large.json()) as unknown[]).length).toBe(160_000);
    });
  }, 20_000);

  test("relays a body the replica encoded for the client as it came", async () => {
    const { serverPath, runtimeDir } = await makeRoot("akan-app-encoded-");

    await Bun.write(
      serverPath,
      `
          import { brotliCompressSync } from "node:zlib";
          const page = "<!doctype html><html><body>" + "<p>cached</p>".repeat(400) + "</body></html>";
          const encoded = brotliCompressSync(page);
          export const server = {
            async start() {
              const http = Bun.serve({
                unix: process.env.AKAN_CHILD_SOCKET,
                fetch(req) {
                  const accepted = req.headers.get("accept-encoding") ?? "";
                  if (!accepted.includes("br")) return new Response(accepted, { headers: { "content-type": "text/plain" } });
                  return new Response(encoded, { headers: { "content-type": "text/html; charset=utf-8", "content-encoding": "br" } });
                },
              });
              process.on("message", (message) => {
                if (!message || typeof message !== "object") return;
                ${answerHealthPing}
                if (message.type === "shutdown") {
                  http.stop(true);
                  process.exit(0);
                }
              });
              ${sendReady()}
            },
          };
        `,
    );

    await withApp(serverPath, { replica: 1, runtimeDir }, async (port) => {
      await waitForReady(port);
      const page = `<!doctype html><html><body>${"<p>cached</p>".repeat(400)}</body></html>`;
      const relayed = await fetch(`http://127.0.0.1:${port}/en`, {
        headers: { "accept-encoding": "gzip, br" },
        decompress: false,
      });
      expect(relayed.headers.get("content-encoding")).toBe("br");
      expect(brotliDecompressSync(Buffer.from(await relayed.arrayBuffer())).toString()).toBe(page);

      const bare = await fetch(`http://127.0.0.1:${port}/en`, {
        headers: { "accept-encoding": "" },
        decompress: false,
      });
      expect(bare.headers.get("content-encoding")).toBeNull();
      await expect(bare.text()).resolves.toBe("identity");
    });
  }, 20_000);

  test("compresses a replica's streamed HTML for the client without holding back its shell", async () => {
    const { serverPath, runtimeDir } = await makeRoot("akan-app-html-");

    await Bun.write(
      serverPath,
      `
          const shell = "<!doctype html><html><body>" + "<p>shell</p>".repeat(400);
          let finish = () => {};
          export const server = {
            async start() {
              const http = Bun.serve({
                unix: process.env.AKAN_CHILD_SOCKET,
                fetch(req) {
                  if (new URL(req.url).pathname === "/finish") {
                    finish();
                    return new Response("ok");
                  }
                  const body = new ReadableStream({
                    async start(controller) {
                      controller.enqueue(new TextEncoder().encode(shell));
                      await new Promise((resolve) => { finish = resolve; });
                      controller.enqueue(new TextEncoder().encode("<p>late</p></body></html>"));
                      controller.close();
                    },
                  });
                  return new Response(body, { headers: { "content-type": "text/html; charset=utf-8" } });
                },
              });
              process.on("message", (message) => {
                if (!message || typeof message !== "object") return;
                ${answerHealthPing}
                if (message.type === "shutdown") {
                  http.stop(true);
                  process.exit(0);
                }
              });
              ${sendReady()}
            },
          };
        `,
    );

    await withApp(serverPath, { replica: 1, runtimeDir }, async (port) => {
      await waitForReady(port);
      const shell = `<!doctype html><html><body>${"<p>shell</p>".repeat(400)}`;
      const page = await fetch(`http://127.0.0.1:${port}/en`, {
        headers: { "accept-encoding": "gzip" },
        decompress: false,
      });
      expect(page.headers.get("content-encoding")).toBe("gzip");
      const reader = (page.body as ReadableStream<Uint8Array>).getReader();
      const chunks: Uint8Array[] = [];
      const decoded = () => gunzipSync(Buffer.concat(chunks), { finishFlush: constants.Z_SYNC_FLUSH }).toString();
      do {
        const { value, done } = await reader.read();
        if (done) throw new Error("page ended before its shell decoded");
        chunks.push(value);
      } while (decoded() !== shell);

      await fetch(`http://127.0.0.1:${port}/finish`);
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        chunks.push(value);
      }
      expect(gunzipSync(Buffer.concat(chunks)).toString()).toBe(`${shell}<p>late</p></body></html>`);
    });
  }, 20_000);

  test("reaches a replica's ws port, which admits only the Host the gateway's own socket sends", async () => {
    const { root, serverPath, runtimeDir } = await makeRoot("akan-app-ws-host-");
    const wsPortPath = path.join(root, "ws-port");

    await Bun.write(
      serverPath,
      `
          import { AKAN_CHILD_HOST } from ${JSON.stringify(path.join(import.meta.dir, "akanAppHeaders.ts"))};
          import { HostAllowlist } from ${JSON.stringify(path.join(import.meta.dir, "routing/hostAllowlist.ts"))};
          const allowlist = new HostAllowlist([AKAN_CHILD_HOST]);
          export const server = {
            async start() {
              const http = Bun.serve({
                unix: process.env.AKAN_CHILD_SOCKET,
                fetch() { return new Response("ok"); },
              });
              const ws = Bun.serve({
                port: 0,
                hostname: "127.0.0.1",
                fetch(req, server) {
                  if (!allowlist.allows(req)) return allowlist.refuse();
                  if (server.upgrade(req, { data: {} })) return undefined;
                  return new Response("no-upgrade");
                },
                websocket: {
                  message(socket, message) { socket.send("echo:" + message); },
                },
              });
              await Bun.write(${JSON.stringify(wsPortPath)}, String(ws.port));
              process.on("message", (message) => {
                if (!message || typeof message !== "object") return;
                ${answerHealthPing}
                if (message.type === "shutdown") {
                  http.stop(true);
                  ws.stop(true);
                  process.exit(0);
                }
              });
              ${sendReady(`{ type: "tcp", host: "127.0.0.1", port: ws.port }`)}
            },
          };
        `,
    );

    await withApp(serverPath, { replica: 1, runtimeDir }, async (port) => {
      await waitForReady(port);
      const wsPort = Number(await Bun.file(wsPortPath).text());
      expect((await fetch(`http://127.0.0.1:${wsPort}/api/ws`)).status).toBe(403);

      const socket = new WebSocket(`ws://127.0.0.1:${port}/api/ws`);
      const reply = await new Promise<string>((resolve, reject) => {
        const timeout = setTimeout(() => reject(new Error("timed out waiting for ws echo")), 5_000);
        socket.addEventListener("open", () => socket.send("hello"));
        socket.addEventListener("message", (event) => {
          clearTimeout(timeout);
          resolve(String(event.data));
        });
        socket.addEventListener("close", (event) => {
          clearTimeout(timeout);
          reject(new Error(`ws closed with ${event.code} before the echo`));
        });
      });
      socket.close();
      expect(reply).toBe("echo:hello");
    });
  }, 20_000);

  test("refuses a cross-site socket with 403 at the gateway, by the origins its replica allows", async () => {
    const { serverPath, runtimeDir } = await makeRoot("akan-app-ws-origin-");

    await Bun.write(
      serverPath,
      `
          export const server = {
            async start() {
              const http = Bun.serve({
                unix: process.env.AKAN_CHILD_SOCKET,
                fetch() { return new Response("ok"); },
              });
              const ws = Bun.serve({
                port: 0,
                fetch(req, server) {
                  if (server.upgrade(req, { data: {} })) return undefined;
                  return new Response("no-upgrade");
                },
                websocket: {
                  message(socket, message) { socket.send("echo:" + message); },
                },
              });
              process.on("message", (message) => {
                if (!message || typeof message !== "object") return;
                ${answerHealthPing}
                if (message.type === "shutdown") {
                  http.stop(true);
                  ws.stop(true);
                  process.exit(0);
                }
              });
              ${sendReady(`{ type: "tcp", host: "127.0.0.1", port: ws.port }`, `{ allowedOrigins: ["https://partner.example"], enabled: true }`)}
            },
          };
        `,
    );

    await withApp(serverPath, { replica: 1, runtimeDir }, async (port) => {
      await waitForReady(port);

      const refused = await fetch(`http://127.0.0.1:${port}/api/ws`, { headers: { origin: "https://evil.example" } });
      expect(refused.status).toBe(403);

      const socket = new WebSocket(`ws://127.0.0.1:${port}/api/ws`, {
        headers: { origin: "https://partner.example" },
      } as unknown as string[]);
      const reply = await new Promise<string>((resolve, reject) => {
        const timeout = setTimeout(() => reject(new Error("timed out waiting for ws echo")), 5_000);
        socket.addEventListener("open", () => socket.send("hello"));
        socket.addEventListener("message", (event) => {
          clearTimeout(timeout);
          resolve(String(event.data));
        });
        socket.addEventListener("error", () => {
          clearTimeout(timeout);
          reject(new Error("ws connection failed"));
        });
      });
      socket.close();
      expect(reply).toBe("echo:hello");
    });
  }, 20_000);

  test("keeps delivering a room to a replica while another of its sockets still holds it", async () => {
    const { serverPath, runtimeDir } = await makeRoot("akan-app-pubsub-sockets-");
    await writePubsubChild(serverPath);

    await withApp(serverPath, { replica: 2, runtimeDir }, async (port) => {
      await waitFor(async () => {
        const body = await readHealth(port);
        return body?.children.length === 2 && body.children.every((child) => child.ready) ? body : null;
      });
      const entries = await readdir(runtimeDir);
      const socketOf = (idx: number) =>
        path.join(runtimeDir, entries.find((name) => name.endsWith(`-0${idx}.sock`)) ?? `missing-${idx}`);
      const [holder, publisher] = [socketOf(0), socketOf(1)];
      const call = async (socketPath: string, pathname: string) =>
        (await (await fetch(`http://child${pathname}`, { unix: socketPath })).json()) as number[];
      const metrics = async () =>
        (await (await fetch(`http://127.0.0.1:${port}/_akan/app/metrics`, { headers: statusAuth })).json()) as {
          rooms: number;
          sockets: number;
          children: { metrics: { pubsubDropCount?: number } }[];
        };
      const until = (check: () => Promise<boolean>, message: string) =>
        waitFor(async () => ((await check()) ? true : null), 2_000, message);

      await call(holder, "/subscribe?room=r&socket=s1");
      await call(holder, "/subscribe?room=r&socket=s2");
      await call(holder, "/snapshot?room=r");
      await until(async () => (await metrics()).sockets === 2, "the gateway never saw both subscribes");
      await call(publisher, "/publish?room=r&n=1");
      await until(async () => (await call(holder, "/")).includes(1), "the room was never delivered");

      await call(holder, "/unsubscribe?room=r&socket=s1");
      await until(async () => (await metrics()).sockets === 1, "the gateway never saw the unsubscribe");
      await call(publisher, "/publish?room=r&n=2");
      await until(async () => (await call(holder, "/")).includes(2), "the replica's remaining socket lost the room");

      await call(holder, "/unsubscribe?room=r&socket=s2");
      await until(async () => (await metrics()).rooms === 0, "the room outlived its last socket");
      await call(publisher, "/publish?room=r&n=3");
      await until(
        async () => ((await metrics()).children[1]?.metrics.pubsubDropCount ?? 0) > 0,
        "the last publish was never dropped",
      );
      expect(await call(holder, "/")).toEqual([1, 2]);
    });
  }, 20_000);

  test("stops counting the sockets of a room a snapshot no longer confirms, whose unsubscribes were lost", async () => {
    const { serverPath, runtimeDir } = await makeRoot("akan-snapsock-");
    await writePubsubChild(serverPath);

    await withApp(serverPath, { replica: 2, runtimeDir }, async (port) => {
      await waitFor(async () => {
        const body = await readHealth(port);
        return body?.children.length === 2 && body.children.every((child) => child.ready) ? body : null;
      });
      const entries = await readdir(runtimeDir);
      const socketOf = (idx: number) =>
        path.join(runtimeDir, entries.find((name) => name.endsWith(`-0${idx}.sock`)) ?? `missing-${idx}`);
      const [holder, publisher] = [socketOf(0), socketOf(1)];
      const call = async (socketPath: string, pathname: string) =>
        (await (await fetch(`http://child${pathname}`, { unix: socketPath })).json()) as number[];
      const metrics = async () =>
        (await (await fetch(`http://127.0.0.1:${port}/_akan/app/metrics`, { headers: statusAuth })).json()) as {
          rooms: number;
          sockets: number;
        };
      const until = (check: () => Promise<boolean>, message: string) =>
        waitFor(async () => ((await check()) ? true : null), 2_000, message);

      await call(holder, "/subscribe?room=r&socket=s1");
      await call(holder, "/subscribe?room=q&socket=s1");
      await call(holder, "/subscribe?room=r&socket=s2");
      await call(holder, "/snapshot?room=r&room=q");
      await until(async () => (await metrics()).sockets === 2, "the gateway never saw the subscribes");

      await call(holder, "/snapshot?room=q");
      await until(async () => (await metrics()).rooms === 1, "the snapshot never dropped the room");
      expect(await metrics()).toMatchObject({ rooms: 1, sockets: 1 });
      await call(publisher, "/publish?room=q&n=1");
      await until(async () => (await call(holder, "/")).includes(1), "the confirmed room lost its replica");

      await call(holder, "/unsubscribe?room=q&socket=s1");
      await until(async () => (await metrics()).rooms === 0, "the confirmed room outlived its last socket");
      expect(await metrics()).toMatchObject({ rooms: 0, sockets: 0 });
    });
  }, 20_000);

  test("routes a live change only to another replica that reported a live room for its model", async () => {
    const { serverPath, runtimeDir } = await makeRoot("akan-app-live-models-");
    await writePubsubChild(serverPath);

    await withApp(serverPath, { replica: 2, runtimeDir }, async (port) => {
      await waitFor(async () => {
        const body = await readHealth(port);
        return body?.children.length === 2 && body.children.every((child) => child.ready) ? body : null;
      });
      const entries = await readdir(runtimeDir);
      const socketOf = (idx: number) =>
        path.join(runtimeDir, entries.find((name) => name.endsWith(`-0${idx}.sock`)) ?? `missing-${idx}`);
      const [holder, writer] = [socketOf(0), socketOf(1)];
      const call = async (socketPath: string, pathname: string) =>
        (await (await fetch(`http://child${pathname}`, { unix: socketPath })).json()) as unknown;
      const rooms = async () =>
        (
          (await (await fetch(`http://127.0.0.1:${port}/_akan/app/metrics`, { headers: statusAuth })).json()) as {
            rooms: number;
          }
        ).rooms;
      //? A child's messages reach the gateway in order, so a room count it then sees proves the earlier ones arrived.
      const roomsReach = (expected: number) =>
        waitFor(async () => ((await rooms()) === expected ? true : null), 2_000, `the gateway never held ${expected}`);
      const changesReach = (expected: string[]) =>
        waitFor(
          async () => (JSON.stringify(await call(holder, "/changes")) === JSON.stringify(expected) ? true : null),
          2_000,
          `the holder never received exactly ${JSON.stringify(expected)}`,
        );

      await call(writer, "/models?model=task");
      await call(holder, "/models?model=task");
      await call(holder, "/subscribe?room=a");
      await roomsReach(1);
      await call(writer, "/change?model=story&n=1");
      await call(writer, "/change?model=task&n=2");
      await changesReach(["task:2"]);

      await call(holder, "/models");
      await call(holder, "/subscribe?room=b");
      await roomsReach(2);
      await call(writer, "/change?model=task&n=3");
      await call(writer, "/subscribe?room=w");
      await roomsReach(3);
      await call(holder, "/snapshot?live&model=task&room=a&room=b&room=c");
      await roomsReach(4);
      await call(writer, "/change?model=task&n=4");
      await changesReach(["task:2", "task:4"]);
      expect(await call(writer, "/changes")).toEqual([]);
    });
  }, 20_000);

  test("hands a revocation from one replica to every other, whatever rooms they hold", async () => {
    const { serverPath, runtimeDir } = await makeRoot("akan-app-revoke-");
    await writePubsubChild(serverPath);

    await withApp(serverPath, { replica: 2, runtimeDir }, async (port) => {
      await waitFor(async () => {
        const body = await readHealth(port);
        return body?.children.length === 2 && body.children.every((child) => child.ready) ? body : null;
      });
      const entries = await readdir(runtimeDir);
      const socketOf = (idx: number) =>
        path.join(runtimeDir, entries.find((name) => name.endsWith(`-0${idx}.sock`)) ?? `missing-${idx}`);
      const [holder, revoker] = [socketOf(0), socketOf(1)];
      const call = async (socketPath: string, pathname: string) =>
        (await (await fetch(`http://child${pathname}`, { unix: socketPath })).json()) as unknown;

      await call(revoker, "/revoke?sid=s-1&sid=s-2");
      await waitFor(
        async () => ((await call(holder, "/revocations")) as unknown[]).length > 0 || null,
        2_000,
        "the other replica never heard the revocation",
      );
      expect(await call(holder, "/revocations")).toEqual([{ sid: ["s-1", "s-2"] }]);
      expect(await call(revoker, "/revocations")).toEqual([]);
    });
  }, 20_000);

  test("answers a subscribe once its room and the live models reported before it route to the child", async () => {
    const { serverPath, runtimeDir } = await makeRoot("akan-app-subscribe-ack-");
    await writePubsubChild(serverPath);

    await withApp(serverPath, { replica: 2, runtimeDir }, async (port) => {
      await waitFor(async () => {
        const body = await readHealth(port);
        return body?.children.length === 2 && body.children.every((child) => child.ready) ? body : null;
      });
      const entries = await readdir(runtimeDir);
      const socketOf = (idx: number) =>
        path.join(runtimeDir, entries.find((name) => name.endsWith(`-0${idx}.sock`)) ?? `missing-${idx}`);
      const [holder, writer] = [socketOf(0), socketOf(1)];
      const call = async (socketPath: string, pathname: string) =>
        (await (await fetch(`http://child${pathname}`, { unix: socketPath })).json()) as unknown;
      const reaches = (pathname: string, expected: unknown) =>
        waitFor(
          async () => (JSON.stringify(await call(holder, pathname)) === JSON.stringify(expected) ? true : null),
          2_000,
          `${pathname} never reached ${JSON.stringify(expected)}`,
        );

      await call(holder, "/models?model=task");
      await call(holder, "/subscribe?room=a&socket=s1&ack=7");
      await reaches("/acks", [7]);
      await call(writer, "/publish?room=a&n=1");
      await call(writer, "/change?model=task&n=2");
      await reaches("/", [1]);
      await reaches("/changes", ["task:2"]);
      await call(holder, "/subscribe?room=b&socket=s1");
      await call(holder, "/subscribe?room=c&socket=s1&ack=8");
      await reaches("/acks", [7, 8]);
    });
  }, 20_000);

  test("normalizes upstream close codes before relaying them to the client", async () => {
    const { root, serverPath, runtimeDir } = await makeRoot("akan-app-ws-upstream-close-");
    const observedPath = path.join(root, "observed.txt");
    await writeWebSocketRelayChild(serverPath, observedPath);

    const app = new AkanApp(serverPath, { replica: 1, runtimeDir, port: 0 });
    const running = app.start();
    try {
      const port = await portOf(app);
      await waitForReady(port);

      const abnormal = await connectRawWebSocket(port);
      const abnormalClosed = waitForRawCloseCode(abnormal);
      sendRawText(abnormal, "close-abnormally");
      expect(await abnormalClosed).toBe(1001);
      abnormal.destroy();
      //? `await expect(promise).resolves` after a relayed ws close crashes Bun 1.4.2 on Windows (oven-sh/bun#44025).
      expect(await fetch(`http://127.0.0.1:${port}/`).then((res) => res.text())).toBe("ok");

      const legal = await connectRawWebSocket(port);
      const legalClosed = waitForRawCloseCode(legal);
      sendRawText(legal, "close-legally");
      expect(await legalClosed).toBe(4000);
      legal.destroy();
      expect(await fetch(`http://127.0.0.1:${port}/`).then((res) => res.text())).toBe("ok");
    } finally {
      await app.stop();
      await withTimeout(running, "timed out waiting for AkanApp to stop", 1_000);
    }
  }, 20_000);

  test("upgrades a socket under a path its replica hosts apps on, and no other path", async () => {
    const { root, serverPath, runtimeDir } = await makeRoot("akan-app-ws-hosted-");
    const observedPath = path.join(root, "observed.txt");
    await writeWebSocketRelayChild(serverPath, observedPath, `["/apps"]`);

    const app = new AkanApp(serverPath, { replica: 1, runtimeDir, port: 0 });
    const running = app.start();
    try {
      const port = await portOf(app);
      await waitForReady(port);

      expect(await upgradeStatusOf(port, "/apps/ticket/api/ws", `localhost:${port}`)).toBe(101);
      expect(await upgradeStatusOf(port, "/appsx/ticket/api/ws", `localhost:${port}`)).toBe(200);
      expect(await upgradeStatusOf(port, "/apps", `localhost:${port}`)).toBe(200);
    } finally {
      await app.stop();
      await withTimeout(running, "timed out waiting for AkanApp to stop", 1_000);
    }
  }, 20_000);

  test("normalizes client close codes before relaying them to the upstream", async () => {
    const { root, serverPath, runtimeDir } = await makeRoot("akan-app-ws-client-close-");
    const observedPath = path.join(root, "observed.txt");
    await writeWebSocketRelayChild(serverPath, observedPath);

    const app = new AkanApp(serverPath, { replica: 1, runtimeDir, port: 0 });
    const running = app.start();
    try {
      const port = await portOf(app);
      await waitForReady(port);

      let abnormal: Socket | undefined;
      expect(
        await observeNextRelayEvent(observedPath, async () => {
          abnormal = await connectRawWebSocket(port);
        }),
      ).toBe("open");
      expect(
        await observeNextRelayEvent(observedPath, () => {
          abnormal?.resetAndDestroy();
        }),
      ).toBe("1001");
      expect(await fetch(`http://127.0.0.1:${port}/`).then((res) => res.text())).toBe("ok");

      let legal: WebSocket | undefined;
      expect(
        await observeNextRelayEvent(observedPath, async () => {
          legal = new WebSocket(`ws://127.0.0.1:${port}/api/ws`);
          await waitForSocketOpen(legal);
        }),
      ).toBe("open");
      expect(await observeNextRelayEvent(observedPath, () => legal?.close(4000))).toBe("4000");
      expect(await fetch(`http://127.0.0.1:${port}/`).then((res) => res.text())).toBe("ok");
    } finally {
      await app.stop();
      await withTimeout(running, "timed out waiting for AkanApp to stop", 1_000);
    }
  }, 20_000);
});

describe("AkanApp solo", () => {
  const soloEnvKeys = ["AKAN_SOLO", "SERVER_MODE", "AKAN_REPLICA", "AKAN_REPLICA_IDX", "AKAN_APP_DIR", "PORT"] as const;

  // `#startSolo` writes the child env onto this process, so every case restores what it found.
  const withSoloEnv = async (env: { [key: string]: string | undefined }, fn: () => Promise<void>) => {
    const saved = new Map(soloEnvKeys.map((key) => [key, process.env[key]]));
    Object.entries(env).forEach(([key, value]) => {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    });
    try {
      await fn();
    } finally {
      for (const [key, value] of saved) {
        if (value === undefined) delete process.env[key];
        else process.env[key] = value;
      }
    }
  };

  const writeReportingServer = async (serverPath: string, reportPath: string) =>
    await Bun.write(
      serverPath,
      `
        export const server = {
          async start({ listen }) {
            await Bun.write(${JSON.stringify(reportPath)}, JSON.stringify({
              pid: process.pid,
              listen,
              role: process.env.SERVER_MODE,
              replicaIdx: process.env.AKAN_REPLICA_IDX,
              childSocket: process.env.AKAN_CHILD_SOCKET ?? null,
              port: process.env.PORT ?? null,
            }));
            if (!process.send) return;
            process.send({
              type: "ready",
              pid: process.pid,
              replicaIdx: Number(process.env.AKAN_REPLICA_IDX ?? 0),
              role: process.env.SERVER_MODE ?? "all",
              upstream: { type: "unix", socketPath: process.env.AKAN_CHILD_SOCKET },
            });
            await new Promise(() => {});
          },
        };
      `,
    );

  const makeSoloRoot = async (name: string) => {
    const { root, serverPath, runtimeDir } = await makeRoot(name);
    const reportPath = path.join(root, "report.json");
    await writeReportingServer(serverPath, reportPath);
    return { root, serverPath, reportPath, runtimeDir };
  };

  // The child creates the file before it writes it, and on Windows a poll lands in between: an empty file is no report.
  const readReport = async (reportPath: string) =>
    await waitFor(
      async () =>
        (await Bun.file(reportPath).exists())
          ? await Bun.file(reportPath)
              .json()
              .catch(() => null)
          : null,
      6_000,
      "timed out waiting for the server to report how it was started",
    );

  test("runs the single environment-configured replica in this process", async () => {
    const { serverPath, reportPath, runtimeDir } = await makeSoloRoot("akan-app-solo-");
    await withSoloEnv({ AKAN_SOLO: undefined, AKAN_REPLICA: undefined }, async () => {
      const app = new AkanApp(serverPath, { runtimeDir, port: 0 });
      await app.start();
      const report = (await readReport(reportPath)) as { pid: number; listen: boolean; childSocket: string | null };
      expect(report.pid).toBe(process.pid);
      expect(report.listen).toBe(true);
      expect(report.childSocket).toBeNull();
      expect(await readdir(runtimeDir).catch(() => [])).toEqual([]);
    });
  }, 10_000);

  test("a server that has started is asked which migrations it lacks", async () => {
    const { root, serverPath, reportPath, runtimeDir } = await makeSoloRoot("akan-app-solo-told-");
    const toldPath = path.join(root, "told.txt");
    await writeMigrationsOf(serverPath, toldPath);
    await withSoloEnv({ AKAN_SOLO: undefined, AKAN_REPLICA: undefined }, async () => {
      await new AkanApp(serverPath, { runtimeDir, port: 0 }).start();
      expect(await toldBy(toldPath, 1)).toEqual(["0 true"]);
      expect(await Bun.file(reportPath).exists()).toBe(true);
    });
  }, 10_000);

  test("logs the solo boot at info, which is all a container with no gateway shows", async () => {
    const { serverPath, runtimeDir } = await makeSoloRoot("akan-app-solo-boot-log-");
    await withSoloEnv({ AKAN_SOLO: undefined, AKAN_REPLICA: undefined }, async () => {
      const writes: string[] = [];
      const original = process.stdout.write;
      process.stdout.write = ((chunk: unknown) => {
        writes.push(String(chunk));
        return true;
      }) as typeof process.stdout.write;
      try {
        const app = new AkanApp(serverPath, { runtimeDir, port: 0 });
        await app.start();
      } finally {
        process.stdout.write = original;
      }
      expect(writes.join("")).toContain("replica in this process (solo)");
    });
  }, 10_000);

  test("refuses a server file that exports neither server nor app as invalidArtifact", async () => {
    const { serverPath, runtimeDir } = await makeRoot("akan-app-solo-no-export-");
    await Bun.write(serverPath, "export const nothing = true;\n");
    await withSoloEnv({ AKAN_SOLO: undefined, AKAN_REPLICA: undefined }, async () => {
      const failure = await new AkanApp(serverPath, { runtimeDir, port: 0 }).start().catch((error: unknown) => error);
      expect(AkanError.is(failure, "invalidArtifact")).toBe(true);
      expect(failure).toMatchObject({ statusCode: 500, message: "server.ts must export server or app with start()" });
    });
  }, 10_000);

  test("spawns a child when the topology was passed explicitly", async () => {
    const { serverPath, reportPath, runtimeDir } = await makeSoloRoot("akan-app-solo-explicit-");
    await withSoloEnv({ AKAN_SOLO: undefined, AKAN_REPLICA: undefined }, async () => {
      await withApp(serverPath, { replica: 1, runtimeDir }, async () => {
        const report = (await readReport(reportPath)) as { pid: number; childSocket: string | null };
        expect(report.pid).not.toBe(process.pid);
        expect(report.childSocket).not.toBeNull();
      });
    });
  }, 10_000);

  test("spawns a child when AKAN_SOLO is off", async () => {
    const { serverPath, reportPath, runtimeDir } = await makeSoloRoot("akan-app-solo-off-");
    await withSoloEnv({ AKAN_SOLO: "false", AKAN_REPLICA: undefined }, async () => {
      await withApp(serverPath, { runtimeDir }, async () => {
        expect(((await readReport(reportPath)) as { pid: number }).pid).not.toBe(process.pid);
      });
    });
  }, 10_000);

  test("spawns a child for a batch-only replica, which would leave nothing listening", async () => {
    const { serverPath, reportPath, runtimeDir } = await makeSoloRoot("akan-app-solo-batch-");
    await withSoloEnv({ AKAN_SOLO: undefined, AKAN_REPLICA: "0,1,0" }, async () => {
      await withApp(serverPath, { runtimeDir }, async () => {
        const report = (await readReport(reportPath)) as { pid: number; role: string };
        expect(report.pid).not.toBe(process.pid);
        expect(report.role).toBe("batch");
      });
    });
  }, 10_000);

  // Loopback fetches from the RSC worker assume `AKAN_PUBLIC_SERVER_PORT` (default 8282) unless `PORT` says otherwise.
  test("publishes the resolved port to the replica it runs in this process", async () => {
    const { serverPath, reportPath, runtimeDir } = await makeSoloRoot("akan-app-solo-port-");
    const port = 48_282;
    await withSoloEnv({ AKAN_SOLO: undefined, AKAN_REPLICA: undefined, PORT: undefined }, async () => {
      const app = new AkanApp(serverPath, { runtimeDir, port });
      await app.start();
      expect(((await readReport(reportPath)) as { port: string | null }).port).toBe(String(port));
    });
  }, 10_000);

  test("publishes the resolved port to a spawned child, which proxies its own fetches back here", async () => {
    const { serverPath, reportPath, runtimeDir } = await makeSoloRoot("akan-app-child-port-");
    //? Replicas spawn before the gateway listens and are handed the configured port, so this one needs a free port by number.
    const port = TestPort.next();
    await withSoloEnv({ AKAN_SOLO: "false", AKAN_REPLICA: undefined, PORT: "8282" }, async () => {
      const app = new AkanApp(serverPath, { runtimeDir, port });
      const running = app.start();
      try {
        expect(((await readReport(reportPath)) as { port: string | null }).port).toBe(String(port));
      } finally {
        await app.stop();
        await Promise.race([running, wait(1_000)]);
      }
    });
  }, 10_000);
});
