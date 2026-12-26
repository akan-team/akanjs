import { afterAll, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { mkdtemp } from "node:fs/promises";
import { connect, type Socket } from "node:net";
import { networkInterfaces, tmpdir } from "node:os";
import path from "node:path";
import { TrustedProxy } from "akanjs/common";
import { TestFolders } from "../test/testFolders";
import { TestPort } from "../test/testPort";
import { until } from "../test/until";
import { AkanApp } from "./akanApp";

//? The one way to be a peer other than loopback here; a machine with no network has none.
const ownAddress =
  Object.values(networkInterfaces())
    .flatMap((addresses) => addresses ?? [])
    .find(({ family, internal }) => family === "IPv4" && !internal)?.address ?? "";
const callers = 20;
const claims = ["x-real-ip: 203.0.113.9", "x-forwarded-for: 203.0.113.9"];
const upgrade = [
  "connection: Upgrade",
  "upgrade: websocket",
  "sec-websocket-version: 13",
  "sec-websocket-key: dGhlIHNhbXBsZSBub25jZQ==",
];
const request = (target: string, ...headers: string[]) =>
  `${[`GET ${target} HTTP/1.1`, "host: example.com", ...headers, ...claims].join("\r\n")}\r\n\r\n`;
const callOf = (key: string) => {
  const text = JSON.stringify({ key, data: [] });
  return Buffer.concat([Buffer.from([0x81, 0x80 | text.length, 0, 0, 0, 0]), Buffer.from(text)]);
};

const ways: { name: string; leave: (socket: Socket) => unknown; takesBack?: boolean }[] = [
  { name: "hangs up", leave: (socket) => socket.end() },
  { name: "is cut off", leave: (socket) => socket.destroy() },
  //? A reset may take back what the server has not read yet.
  { name: "resets the connection", leave: (socket) => socket.resetAndDestroy(), takesBack: true },
];
const modes = [
  { name: "one process", options: { solo: true } },
  { name: "a gateway with two replicas", options: { replica: 2 } },
];

describe.if(!!ownAddress).each(modes)("the address of a caller who has left, with $name", ({ options }) => {
  let dir = "";
  let port = 0;
  let app: AkanApp;
  let running: Promise<void>;
  let saved: Record<string, string | undefined> = {};
  const cwd = process.cwd();

  const linesOf = async (file: "asked" | "told") =>
    (await Bun.file(path.join(dir, file)).text()).split("\n").filter((line) => line);
  const asked = async (times: number) => await until(async () => (await linesOf("asked")).length >= times, 10_000, 5);
  const told = async () => {
    await until(async () => (await linesOf("told")).length >= callers, 10_000);
    return await linesOf("told");
  };
  const heard = (socket: Socket) =>
    new Promise<string>((resolve) => socket.once("data", (data) => resolve(data.toString())));
  const dial = async () => {
    const socket = connect({ host: ownAddress, port });
    socket.on("error", () => undefined);
    await new Promise<void>((resolve) => socket.once("connect", resolve));
    return socket;
  };

  beforeAll(async () => {
    dir = await mkdtemp(path.join(tmpdir(), "akan-cl-"));
    port = TestPort.next();
    saved = { ...process.env };
    Object.assign(process.env, {
      AKAN_TEST_CALLER_LEAVES_DIR: dir,
      AKAN_TRUSTED_PROXIES: "none",
      AKAN_PUBLIC_APP_NAME: "callerLeavesTest",
      AKAN_PUBLIC_REPO_NAME: "akan",
      AKAN_PUBLIC_SERVE_DOMAIN: "example.com",
      AKAN_PUBLIC_ENV: "local",
      AKAN_PUBLIC_OPERATION_MODE: "local",
      AKAN_SSR: "0",
      AKAN_CSR: "0",
      NODE_ENV: "production",
      PORT: String(port),
    });
    TrustedProxy.reset();
    app = new AkanApp(path.join(import.meta.dir, "callerLeaves.fixture.ts"), {
      runtimeDir: path.join(dir, "run"),
      port,
      ...options,
    });
    running = app.start();
    await until(async () => (await fetch(`http://127.0.0.1:${port}/api/awake`).catch(() => null))?.ok, 30_000);
  }, 40_000);
  beforeEach(async () => {
    await Promise.all(["asked", "told"].map((file) => Bun.write(path.join(dir, file), "")));
  });
  afterAll(async () => {
    await app.stop();
    await running;
    //? In one process the server is this one's: `AkanApp` ends it with the process, and Windows keeps its open files.
    if ("solo" in options) await (await import("./callerLeaves.fixture")).server.stop();
    for (const key of Object.keys(process.env)) if (!(key in saved)) delete process.env[key];
    Object.assign(process.env, saved);
    TrustedProxy.reset();
    process.chdir(cwd);
    await TestFolders.remove(dir);
  }, 20_000);

  test.each(ways)(
    "is its own on a socket that sends a message and $name, whatever it claims",
    async ({ leave, takesBack }) => {
      for (let i = 0; i < callers; i += 1) {
        const socket = await dial();
        socket.write(request("/api/ws", ...upgrade));
        expect(await heard(socket)).toStartWith("HTTP/1.1 101");
        //? Answered, so the gateway's own socket to a replica is open: it drops what waits for one when the caller goes.
        socket.write(callOf("hello"));
        expect(await heard(socket)).toContain("hello");
        socket.write(callOf("officeMessage"));
        if (takesBack) await asked(i + 1);
        leave(socket);
      }
      expect([...new Set(await told())]).toEqual([ownAddress]);
    },
    30_000,
  );

  test.each(ways)(
    "is its own on a request it waits no answer of and $name, whatever it claims",
    async ({ leave }) => {
      for (let i = 0; i < callers; i += 1) {
        const socket = await dial();
        socket.write(request("/api/officeQuery"));
        //? The gateway drops a request whose caller goes before a replica has it.
        await asked(i + 1);
        leave(socket);
      }
      expect([...new Set(await told())]).toEqual([ownAddress]);
    },
    30_000,
  );
});
