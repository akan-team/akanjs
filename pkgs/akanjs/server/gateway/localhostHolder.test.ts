import { afterEach, describe, expect, spyOn, test } from "bun:test";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { Logger } from "akanjs/common";
import { TestFolders } from "../../test/testFolders";
import { AkanApp } from "../akanApp";
import { LocalhostHolder } from "./localhostHolder";

const hasIpv6 = () => {
  try {
    Bun.serve({ port: 0, hostname: "::1", fetch: () => new Response() }).stop(true);
    return true;
  } catch {
    return false;
  }
};

const devEnv = { AKAN_COMMAND_TYPE: "start", AKAN_LISTEN_HOST: "127.0.0.1" };
const envBefore = { ...process.env };
afterEach(() => {
  process.env = { ...envBefore };
});

const holding =
  'const s = Bun.serve({ port: Number(process.argv[1]), hostname: "::1", fetch: () => new Response("theirs") });';

describe("who answers localhost on the port of akan start", () => {
  test("is nobody else while ours, on 127.0.0.1, is alone on it", async () => {
    using ours = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: () => new Response("ours") });
    expect(await LocalhostHolder.on(Number(ours.port))).toBeNull();
  });

  test.skipIf(!hasIpv6())("is the server that holds the port on ::1, named where lsof is there", async () => {
    using ours = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: () => new Response("ours") });
    const theirs = Bun.spawn([process.execPath, "-e", `${holding} console.log(s.port);`, String(ours.port)], {
      stdout: "pipe",
    });
    try {
      await theirs.stdout.getReader().read();
      const told: string[] = [];
      const logger = Object.assign(new Logger("test"), { error: (message: string) => void told.push(message) });
      await LocalhostHolder.tell(Number(ours.port), logger);

      expect(told).toHaveLength(1);
      const [, holder] = /^http:\/\/localhost:(?:\d+) reaches (.+?), not this app/.exec(told[0] ?? "") ?? [];
      expect(holder).toMatch(new RegExp(`^(pid ${theirs.pid} \\(\\S+\\)|another program)$`));
      expect(told[0]).toContain(`This app answers at http://127.0.0.1:${ours.port}.`);
    } finally {
      theirs.kill();
      await theirs.exited;
    }
  });

  test.skipIf(!hasIpv6())("is told by the gateway of akan start once it listens", async () => {
    Object.assign(process.env, devEnv);
    using theirs = Bun.serve({ port: 0, hostname: "::1", fetch: () => new Response("theirs") });
    const root = await mkdtemp(path.join(tmpdir(), "akan-localhost-holder-"));
    await Bun.write(
      path.join(root, "server.ts"),
      "export const server = { start: () => new Promise(() => undefined) };",
    );
    const app = new AkanApp(path.join(root, "server.ts"), {
      runtimeDir: path.join(root, "runtime"),
      port: Number(theirs.port),
      replica: 1,
    });
    const told = Promise.withResolvers<string>();
    const error = spyOn(app.logger, "error").mockImplementation((message) => {
      if (message.includes("localhost")) told.resolve(message);
    });
    const running = app.start();
    try {
      expect(await told.promise).toContain(`http://localhost:${theirs.port} reaches`);
    } finally {
      error.mockRestore();
      await app.stop();
      await running;
      await TestFolders.remove(root);
    }
  });
});
