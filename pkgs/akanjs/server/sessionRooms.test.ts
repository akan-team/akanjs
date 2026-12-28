import { afterAll, afterEach, beforeAll, describe, expect, test } from "bun:test";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import type { BackendEnv } from "akanjs/base";
import type { LiveSubscribePolicy } from "../fetch/client/liveReads";
import type { WsClient } from "../fetch/client/wsClient";
import { setTestEnv } from "../store/store.fixture";
import { TestFolders } from "../test/testFolders";
import { TestPort } from "../test/testPort";
import { until } from "../test/until";

setTestEnv("sessionRooms");
const { FetchClient } = await import("akanjs/fetch");
const { AkanServer } = await import("./akanServer");
const { CookiePage, createNewsLib, newsSignal } = await import("./sessionRooms.fixture");
const { resetEnvCache } = await import("../base/baseEnv");
const { followTabAccount, initAuth } = await import("../client/cookie");
const { registerClientRuntime } = await import("../client/clientRuntime");

type Publish = (topic: string, event: string) => Promise<void>;
type Subscribe = (topic: string, onEvent: (event: string) => void, policy: LiveSubscribePolicy) => () => void;
interface Room {
  heard: string[];
  joins: number;
  resyncs: number;
}

const tokenEndingIn = (seconds: number) =>
  `header.${Buffer.from(JSON.stringify({ self: { id: "u1" }, exp: Date.now() / 1000 + seconds })).toString("base64url")}.signature`;

describe("the rooms of a socket whose session ended while the device slept", () => {
  let dir: string;
  let server: InstanceType<typeof AkanServer>;
  let ws: WsClient;
  let refused: number;
  let join: (topic: string) => Room;

  const publish = async (event: string, ...rooms: Room[]) => {
    for (const topic of ["before", "never"]) await server.getSignal<{ newsOf: Publish }>("news").newsOf(topic, event);
    await until(() => rooms.every(({ heard }) => heard.includes(event)), 5_000, 5);
  };

  beforeAll(async () => {
    dir = await mkdtemp(path.join(tmpdir(), "akan-session-rooms-"));
    process.env.PORT = String(TestPort.next());
    const env = {
      workspaceRoot: dir,
      solid: { filePath: path.join(dir, "solid.db") },
      database: { sqlite: { filePath: path.join(dir, "data.db"), journalMode: "WAL", busyTimeoutMs: 5000 } },
    } as unknown as BackendEnv;
    server = new AkanServer("sessionRooms", env, "all", createNewsLib());
    await server.start({ listen: true, web: false });
  });
  afterAll(async () => {
    await server.stop();
    await TestFolders.remove(dir);
  });
  const openPage = () => {
    refused = 0;
    const { fetch } = FetchClient.build(
      {},
      { news: newsSignal.serializedSignal },
      { origin: `http://localhost:${process.env.PORT}/api` },
    ) as unknown as { fetch: { subscribeNewsOf: Subscribe; instance: InstanceType<typeof FetchClient> } };
    ws = fetch.instance.ws as WsClient;
    ws.logger.warn = (() => undefined) as typeof ws.logger.warn;
    ws.configure({
      onError: () => {
        refused += 1;
      },
    });
    join = (topic) => {
      const room: Room = { heard: [], joins: 0, resyncs: 0 };
      fetch.subscribeNewsOf(topic, (event) => room.heard.push(event), {
        reads: {
          cursors: () => undefined,
          subscribed: () => {
            room.joins += 1;
          },
        },
        onResync: () => {
          room.resyncs += 1;
        },
      });
      return room;
    };
    return fetch;
  };
  afterEach(() => ws.destroy());

  test("a renewed token brings back a room that was live before, and one refused from the start", async () => {
    openPage();
    ws.setJwt(tokenEndingIn(3_600));
    const before = join("before");
    ws.connect();
    await until(() => before.joins === 1);
    await publish("awake", before);

    ws.setJwt(tokenEndingIn(-1));
    ws.connect({ fresh: true });
    const never = join("never");
    await until(() => refused === 2);
    await publish("asleep");

    ws.setJwt(tokenEndingIn(3_600));
    await until(() => before.joins === 2 && never.joins === 1);
    await publish("renewed", before, never);
    expect([before, never]).toEqual([
      { heard: ["awake", "renewed"], joins: 2, resyncs: 1 },
      { heard: ["renewed"], joins: 1, resyncs: 1 },
    ]);
    expect(refused).toBe(2);
  });

  test("a token renewed before the server answered brings its rooms back too", async () => {
    openPage();
    ws.setJwt(tokenEndingIn(-1));
    const never = join("never");
    ws.on("connect", () => ws.setJwt(tokenEndingIn(3_600)));
    ws.connect();
    await until(() => never.joins === 1);
    await publish("renewed", never);
    expect(never.heard).toEqual(["renewed"]);
  });

  test.each([
    ["had ended", -1, null],
    ["had not, in a tab that was handed its token", 3_600, tokenEndingIn(3_600)],
  ])("a session only the server holds, renewed in another tab once it %s, keeps its rooms", async (_, left, handed) => {
    process.env.AKAN_PUBLIC_RENDER_ENV = "ssr";
    const page = new CookiePage(tokenEndingIn(3_600));
    resetEnvCache();
    registerClientRuntime({ fetch: openPage() });
    let moves = 0;
    const unfollow = followTabAccount(() => {
      moves += 1;
    });
    try {
      initAuth();
      ws.setJwt(handed);
      const before = join("before");
      ws.connect();
      await until(() => before.joins === 1);
      page.jwt = tokenEndingIn(left);
      ws.connect({ fresh: true });
      await until(() => before.joins + refused === 2);
      expect(refused).toBe(left < 0 ? 1 : 0);

      const { joins } = before;
      page.renewInAnotherTab(tokenEndingIn(3_600));
      await until(() => before.joins > joins);
      await publish("renewed", before);
      expect([before.heard, moves]).toEqual([["renewed"], 0]);
    } finally {
      unfollow();
      ws.destroy();
      page.leave();
      delete process.env.AKAN_PUBLIC_RENDER_ENV;
      FetchClient.resetSharedClient();
      resetEnvCache();
    }
  });
});
