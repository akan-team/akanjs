import { afterEach, expect, spyOn, test } from "bun:test";
import { mkdtemp, readdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { TestFolders } from "../test/testFolders";
import { until } from "../test/until";
import { AkanApp } from "./akanApp";
import { ListeningPort } from "./gateway/listeningPort";
import { ProcessExit } from "./lifecycle/processExit";
import { UnixSocketPath } from "./lifecycle/unixSocketPath";
import { LogTailClient } from "./logging/logTailClient";

const roots: string[] = [];
const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const socketsIn = async (dir: string) => (await readdir(dir).catch(() => [])).filter((name) => name.endsWith(".sock"));

afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => TestFolders.remove(root)));
});

const makeApp = async (runtimeLength: number) => {
  const root = await mkdtemp(path.join(tmpdir(), "akan-sockpath-"));
  roots.push(root);
  const serverPath = path.join(root, "server.ts");
  const runtimeDir = path.join(root, "w".repeat(Math.max(1, runtimeLength - root.length - 9)), "runtime");
  await Bun.write(
    serverPath,
    `
      export const server = {
        async start() {
          const http = Bun.serve({ unix: process.env.AKAN_CHILD_SOCKET, fetch: () => new Response("from-child") });
          process.on("message", (message) => {
            if (message?.type === "health.ping")
              process.send?.({ type: "health.pong", nonce: message.nonce, sentAt: message.sentAt, pid: process.pid });
            if (message?.type === "shutdown") {
              http.stop(true);
              process.exit(0);
            }
          });
          process.send?.({
            type: "ready",
            pid: process.pid,
            replicaIdx: Number(process.env.AKAN_REPLICA_IDX ?? 0),
            role: process.env.SERVER_MODE ?? "all",
            upstream: { type: "unix", socketPath: process.env.AKAN_CHILD_SOCKET },
            healthPath: "/_akan/app/child-health",
          });
        },
      };
    `,
  );
  return { serverPath, runtimeDir };
};

test("a runtime folder too long for a socket serves from a folder under temp and leaves no socket behind", async () => {
  const limit = spyOn(UnixSocketPath, "limitOf").mockReturnValue(107);
  const { serverPath, runtimeDir } = await makeApp(150);
  const fallback = UnixSocketPath.fallbackDirOf(runtimeDir);
  roots.push(fallback);
  const app = new AkanApp(serverPath, { replica: 2, runtimeDir, port: 0 });
  const running = app.start();
  try {
    const started = Date.now();
    let body = "";
    while (body !== "from-child" && Date.now() - started < 10_000) {
      const port = ListeningPort.of(app);
      if (port) body = (await (await fetch(`http://127.0.0.1:${port}/`).catch(() => null))?.text()) ?? "";
      if (body !== "from-child") await wait(50);
    }

    expect(body).toBe("from-child");
    expect(await socketsIn(runtimeDir)).toEqual([]);
    const listening = await until(async () => {
      const found = await socketsIn(fallback);
      return found.length > 2 && found.sort();
    });
    expect(listening).toEqual([
      expect.stringMatching(/^akan-child-[0-9a-f]{8}-00\.sock$/),
      expect.stringMatching(/^akan-child-[0-9a-f]{8}-01\.sock$/),
      "akan-control.sock",
    ]);
    const tail = await LogTailClient.connect(LogTailClient.socketPath(runtimeDir), { onRecord: () => undefined });
    tail.close();
  } finally {
    await app.stop();
    await Promise.race([running, wait(1_000)]);
    limit.mockRestore();
  }
  expect(await socketsIn(fallback)).toEqual([]);
}, 20_000);

test("a second gateway in the same folder sweeps a dead run's socket and leaves the first one's alone", async () => {
  const { serverPath, runtimeDir } = await makeApp(1);
  const dead = path.join(runtimeDir, "akan-child-deadbeef-00.sock");
  const apps: { app: AkanApp; running: Promise<unknown> }[] = [];
  const serve = async () => {
    const app = new AkanApp(serverPath, { replica: 1, runtimeDir, port: 0 });
    apps.push({ app, running: app.start() });
    for (let waited = 0; waited < 10_000; waited += 50) {
      const url = `http://127.0.0.1:${ListeningPort.of(app)}/`;
      if (
        (await fetch(url).then(
          (res) => res.text(),
          () => "",
        )) === "from-child"
      )
        return url;
      await wait(50);
    }
    throw new Error("the gateway never served");
  };
  try {
    await serve();
    const [live] = (await socketsIn(runtimeDir)).filter((name) => name.startsWith("akan-child-"));
    await Bun.write(dead, "");
    await serve();

    const left = await socketsIn(runtimeDir);
    expect(left).toContain(live ?? "no socket");
    expect(left).not.toContain(path.basename(dead));
  } finally {
    for (const { app, running } of apps) {
      await app.stop();
      await Promise.race([running, wait(1_000)]);
    }
  }
}, 30_000);

test("a socket path too long even under temp refuses to start before any replica spawns", async () => {
  const limit = spyOn(UnixSocketPath, "limitOf").mockReturnValue(40);
  const spawn = spyOn(Bun, "spawn");
  const { serverPath, runtimeDir } = await makeApp(150);
  const exited = spyOn(ProcessExit, "with").mockImplementation(() => undefined);
  const app = new AkanApp(serverPath, { replica: 1, runtimeDir, port: 0 });
  const said = spyOn(app.logger, "error").mockImplementation(() => undefined);
  try {
    await app.start();

    expect(exited.mock.calls).toEqual([[1]]);
    expect(said).toHaveBeenCalledTimes(1);
    const [, socketPath = "", length] =
      /^The unix socket path (.+) is (\d+) bytes long/.exec(String(said.mock.calls[0]?.[0])) ?? [];
    expect(socketPath.startsWith(UnixSocketPath.fallbackDirOf(runtimeDir))).toBe(true);
    expect(Number(length)).toBe(UnixSocketPath.lengthOf(socketPath));
    expect(said.mock.calls[0]?.[0]).toContain("allows at most 40");
    expect(spawn).not.toHaveBeenCalled();
    expect(ListeningPort.of(app)).toBeUndefined();
  } finally {
    await app.stop();
    for (const spied of [spawn, limit, exited, said]) spied.mockRestore();
  }
});
