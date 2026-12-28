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
const { createNewsLib, newsSignal } = await import("./sessionRooms.fixture");
const { resetEnvCache } = await import("../base/baseEnv");
const { CookiePage } = await import("../client/cookiePage.fixture");
const { followTabAccount, initAuth } = await import("../client/cookie");
const { registerClientRuntime } = await import("../client/clientRuntime");
await import("../client/tabAccount");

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
  let revoked: string[];
  let join: (topic: string) => Room;

  const publish = async (event: string, ...rooms: Room[]) => {
    for (const topic of ["before", "never", "public", "later"])
      await server.getSignal<{ newsOf: Publish }>("news").newsOf(topic, event);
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
    revoked = [];
    const { fetch } = FetchClient.build(
      {},
      { news: newsSignal.serializedSignal },
      { origin: `http://localhost:${process.env.PORT}/api` },
    ) as unknown as {
      fetch: {
        subscribeNewsOf: Subscribe;
        setJwt: (jwt: string | null) => void;
        instance: InstanceType<typeof FetchClient>;
      };
    };
    ws = fetch.instance.ws as WsClient;
    ws.logger.warn = (() => undefined) as typeof ws.logger.warn;
    ws.configure({
      onError: () => {
        refused += 1;
      },
      onRevoked: (room) => revoked.push(room),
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

  test("a renewed token brings back a room that was live before, what it missed included, and one that never was", async () => {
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
      { heard: ["awake", "asleep", "renewed"], joins: 2, resyncs: 0 },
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

  test("a reconnect whose token is renewed before the server answered brings what was missed once, and no resync", async () => {
    openPage();
    ws.setJwt(tokenEndingIn(3_600));
    const before = join("before");
    ws.connect();
    await until(() => before.joins === 1);
    await publish("awake", before);
    ws.connect({ fresh: true });
    await publish("away");
    ws.once("connect", () => ws.setJwt(tokenEndingIn(3_599)));
    await until(() => before.joins === 2);
    await publish("renewed", before);
    expect(before).toEqual({ heard: ["awake", "away", "renewed"], joins: 2, resyncs: 0 });
  });

  test("a token taken away and given again before the server answered leaves the page its rooms", async () => {
    openPage();
    ws.setJwt(tokenEndingIn(3_600));
    const rooms = ["before", "never"].map(join);
    ws.once("connect", () => {
      ws.setJwt(null);
      ws.setJwt(tokenEndingIn(3_599));
    });
    ws.connect();
    await until(() => rooms.every(({ joins }) => joins === 1));
    await publish("renewed", ...rooms);
    expect([rooms.map(({ heard }) => heard), revoked]).toEqual([[["renewed"], ["renewed"]], []]);
  });

  interface OpenPage {
    page: InstanceType<typeof CookiePage>;
    fetch: ReturnType<typeof openPage>;
    moves: () => number;
  }
  const inCookiePage = async (jwt: string, run: (open: OpenPage) => Promise<void>) => {
    process.env.AKAN_PUBLIC_RENDER_ENV = "ssr";
    const page = new CookiePage(jwt);
    resetEnvCache();
    const fetch = openPage();
    registerClientRuntime({ fetch });
    let moves = 0;
    const unfollow = followTabAccount(() => {
      moves += 1;
    });
    try {
      initAuth();
      await run({ page, fetch, moves: () => moves });
    } finally {
      unfollow();
      ws.destroy();
      page.leave();
      delete process.env.AKAN_PUBLIC_RENDER_ENV;
      FetchClient.resetSharedClient();
      resetEnvCache();
    }
  };

  test.each([
    ["public rooms alone", ["public"]],
    ["no room", []],
  ])(
    "a tab with %s whose session had ended can open one of its own once another tab has renewed it",
    async (_, topics) => {
      await inCookiePage(tokenEndingIn(-1), async ({ page, moves }) => {
        const rooms = topics.map(join);
        ws.connect();
        await until(() => ws.connected && rooms.every(({ joins }) => joins === 1));
        page.renewInAnotherTab(tokenEndingIn(3_600));
        await until(() => page.handshakes === 2 && ws.connected);
        const later = join("later");
        await until(() => later.joins === 1);
        await publish("renewed", later, ...rooms);
        expect([refused, moves()]).toEqual([0, 0]);

        page.renewInAnotherTab(tokenEndingIn(3_599));
        await publish("renewed again", later, ...rooms);
        expect(page.handshakes).toBe(2);
      });
    },
  );

  test("a tab with a room no session opens hears its others while another tab renews without end", async () => {
    await inCookiePage(tokenEndingIn(3_600), async ({ page }) => {
      const before = join("before");
      join("closed");
      ws.connect();
      await until(() => before.joins + refused === 2);
      const { handshakes } = page;
      const renewing = setInterval(() => page.renewInAnotherTab(tokenEndingIn(3_600)), 1);
      try {
        await until(() => before.joins + refused === 4, 900);
        await publish("renewed", before);
        expect(page.handshakes - handshakes).toBeLessThanOrEqual(2);
      } finally {
        clearInterval(renewing);
      }
    });
  });

  test.each([
    ["had ended", -1, null, 1],
    ["had not, in a tab that was handed its token", 3_600, tokenEndingIn(3_600), 1],
    ["had not, in a tab whose rooms are all accepted", 3_600, null, 0],
  ])(
    "a session only the server holds, renewed in another tab once it %s, keeps its rooms",
    async (_, left, handed, more) => {
      await inCookiePage(tokenEndingIn(3_600), async ({ page, fetch, moves }) => {
        fetch.setJwt(handed);
        const before = join("before");
        ws.connect();
        await until(() => before.joins === 1);
        page.jwt = tokenEndingIn(left);
        ws.connect({ fresh: true });
        await until(() => before.joins + refused === 2);
        expect(refused).toBe(left < 0 ? 1 : 0);

        const { joins } = before;
        const { handshakes } = page;
        page.renewInAnotherTab(tokenEndingIn(3_600));
        await until(() => before.joins === joins + more);
        await publish("renewed", before);
        expect([before.heard, moves(), page.handshakes - handshakes]).toEqual([["renewed"], 0, more]);
      });
    },
  );
});
