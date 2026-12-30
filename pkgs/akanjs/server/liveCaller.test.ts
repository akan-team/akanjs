import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, spyOn, test } from "bun:test";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import type { BackendEnv } from "akanjs/base";
import type { ClientSignal } from "akanjs/fetch";
import type { DatabaseService } from "akanjs/service";
import { setTestEnv } from "../store/store.fixture";
import { TestFolders } from "../test/testFolders";
import { TestPort } from "../test/testPort";
import { until } from "../test/until";

setTestEnv("crossTest");
const { FetchClient } = await import("akanjs/fetch");
const { LiveRoomLimit } = await import("akanjs/service");
const { store, StoreInstance, StoreRegistry } = await import("akanjs/store");
const { AkanServer } = await import("./akanServer");
const { crossItemConstant, createCrossLib } = await import("./multiInstance.fixture");
const { answers, callerSignal } = await import("./liveCaller.fixture");
const { WsCleanups } = await import("../signal/wsCleanups");
const { RoomLooks } = await import("./resolver/roomLooks");
const { WsCredentialRevocation } = await import("./routing/wsCredentialRevocation");

type Service = DatabaseService & { createCrossItem: (data: { title: string; category: string }) => Promise<unknown> };
interface Frame {
  type: string;
  roomId: string;
  subscribe?: boolean;
  token?: number;
  current?: boolean;
  seq?: number;
  cursor?: { seq: number };
  revokedRooms?: string[];
}

let serial = 0;
const tokenOf = (name: string, roles: string[] = []) => {
  const claims = { name, roles, jti: `${serial++}`, exp: Math.floor(Date.now() / 1000) + 3_600 + serial };
  return `header.${Buffer.from(JSON.stringify(claims)).toString("base64url")}.signature`;
};

let dir: string;
let server: InstanceType<typeof AkanServer>;
let service: Service;
let pages = 0;

const openPage = (name: string | null) => {
  const { sig, fetch } = FetchClient.build(
    { crossItem: crossItemConstant },
    { crossItem: callerSignal.serializedSignal },
    { origin: `http://localhost:${process.env.PORT}/api` },
  ) as unknown as {
    sig: { crossItem: ClientSignal<"crossItem"> };
    fetch: { instance: InstanceType<typeof FetchClient>; setJwt: (jwt: string | null) => void };
  };
  class CrossItemStore extends store(sig.crossItem, () => ({})) {}
  StoreRegistry.register(CrossItemStore as never);
  const st = new StoreInstance(StoreRegistry.merge(`caller${pages++}`, CrossItemStore as never));
  if (name) fetch.setJwt(tokenOf(name));
  return {
    do: st.do as unknown as Record<string, (...args: unknown[]) => Promise<void>>,
    is: (next: string | null) => fetch.setJwt(next && tokenOf(next)),
    connect: () => fetch.instance.connect(),
    isLive: () => !fetch.instance.ws.awaitsRooms,
    close: () => fetch.instance.disconnect(),
    shown: () =>
      [...((st.get() as Record<string, unknown>).crossItemListOfCaller as Iterable<{ title: string }>)]
        .map(({ title }) => title)
        .sort(),
  };
};

const write = async (category: string, ...titles: string[]) => {
  for (const title of titles) await service.createCrossItem({ title, category });
};

beforeAll(async () => {
  dir = await mkdtemp(path.join(tmpdir(), "akan-live-caller-"));
  process.env.PORT = String(TestPort.next());
  const env = {
    workspaceRoot: dir,
    solid: { filePath: path.join(dir, "solid.db") },
    database: { sqlite: { filePath: path.join(dir, "data.db"), journalMode: "WAL", busyTimeoutMs: 5000 } },
  } as unknown as BackendEnv;
  server = new AkanServer("liveCaller", env, "all", createCrossLib(callerSignal));
  await server.start({ listen: true, web: false });
  service = server.getService("crossItem") as unknown as Service;
});
afterAll(async () => {
  await server.stop();
  await TestFolders.remove(dir);
});
beforeEach(() => {
  Object.assign(answers, { runs: 0, gate: null, left: 0 });
  Object.assign(answers.argument, { delayMs: 0, most: 0, failures: 0, gate: null });
  answers.teamOf.clear();
});

describe("a live list whose rows depend on who asks", () => {
  let page: ReturnType<typeof openPage>;
  const live = async (name: string | null) => {
    page = openPage(name);
    await page.do.initCrossItemOfCaller();
    await page.do.watchLiveCrossItemOfCaller([]);
    page.connect();
    await until(() => answers.runs >= 2);
    await until(page.isLive);
  };
  afterEach(() => page.close());

  test.each([
    ["a call without a token", "ann", null],
    ["another account", "amy", "bob"],
  ])("follows its caller after %s", async (_, last, next) => {
    const name = next ?? "nobody";
    await live(last);
    await write(last, ...[1, 2, 3].map((n) => `${last} ${n}`));
    await until(() => page.shown().length === 3);
    page.is(next);
    await Bun.sleep(100);
    await page.do.refreshCrossItemOfCaller({ invalidate: true });
    await write(last, `${last} 4`);
    await write(name, ...[1, 2, 3].map((n) => `${name} ${n}`));
    //? The read above gives way to a newer one of the page's own, which may still be on its way.
    await until(() => page.shown().filter((title) => title.startsWith(name)).length >= 3, 10_000, 10);
    expect(page.shown()).toEqual([1, 2, 3].map((n) => `${name} ${n}`));
  });

  test("comes back to its room after more tokens than one socket takes", async () => {
    await live("joy");
    const looks = spyOn(RoomLooks, "admit").mockReturnValue(false);
    page.is("joy");
    await until(() => !page.isLive());
    looks.mockRestore();
    await until(page.isLive, 10_000);
    await write("joy", "joy's");
    await until(() => page.shown().includes("joy's"));
  });

  test("keeps its room when the same caller's token is renewed", async () => {
    await live("cat");
    page.is("cat");
    await Bun.sleep(100);
    await write("cat", "cat's");
    await until(() => page.shown().includes("cat's"));
  });

  test("shows each row of 12 written after its room was closed and joined anew", async () => {
    await live("kim");
    await write("kim", ...Array.from({ length: 30 }, (_, n) => `before ${n}`));
    await until(() => page.shown().includes("before 29"));
    const { runs } = answers;
    answers.argument.failures = 1;
    page.is("kim");
    await until(() => answers.runs >= runs + 2);
    await until(page.isLive);
    const rows = Array.from({ length: 12 }, (_, n) => `after ${n + 10}`);
    await write("kim", ...rows);
    await until(() => page.shown().includes("after 21"));
    expect(page.shown().filter((title) => title.startsWith("after"))).toEqual(rows);
  });

  test("shows the rows written while its room was asked for again, and those after", async () => {
    await live("lee");
    await write("lee", "row 10");
    await until(() => page.shown().length === 1);
    const gate = Promise.withResolvers<void>();
    Object.assign(answers.argument, { failures: 1, gate: gate.promise });
    page.is("lee");
    await until(() => answers.argument.failures === 0 && answers.argument.running === 1);
    await write("lee", ...Array.from({ length: 6 }, (_, n) => `row ${n + 11}`));
    gate.resolve();
    await until(() => page.shown().length === 7);
    await write("lee", ...Array.from({ length: 7 }, (_, n) => `row ${n + 17}`));
    await until(() => page.shown().length === 14);
    expect(page.shown()).toEqual(Array.from({ length: 14 }, (_, n) => `row ${n + 10}`));
  });
});

describe("what a socket is told when its caller changes", () => {
  let ws: WebSocket;
  let frames: Frame[];
  let first: string;
  const send = (frame: object) => ws.send(JSON.stringify(frame));
  const present = (jwt: string | null) => send({ key: "__auth", data: [jwt] });
  const signIn = (name: string | null, roles?: string[]) => present(name && tokenOf(name, roles));
  const subscribe = (slice: string, data: unknown[], token?: number) =>
    send({ key: `crossItemLive${slice}`, data, subscribe: true, token });
  const got = async (count: number) => {
    await until(() => frames.length >= count);
    await Bun.sleep(30);
    return frames
      .splice(0)
      .map(({ type, subscribe, token, revokedRooms }) => (type === "auth" ? { revokedRooms } : { subscribe, token }));
  };
  const join = async (slice: string, data: unknown[], token?: number) => {
    subscribe(slice, data, token);
    await until(() => frames.length === 1);
    return frames.splice(0).map(({ roomId }) => roomId);
  };
  const kept = [{ revokedRooms: [] }];
  const askedFor = (token: number) => ({ subscribe: false, token });

  beforeEach(async () => {
    frames = [];
    ws = new WebSocket(`ws://localhost:${process.env.PORT}/api/ws`);
    ws.onmessage = ({ data }) => void frames.push(JSON.parse(data as string) as Frame);
    await new Promise((resolve) => ws.addEventListener("open", resolve));
    present((first = tokenOf("dan")));
    expect(await got(1)).toEqual(kept);
  });
  afterEach(() => ws.close());

  test("every subscribe of the room it left is answered anew, and a list the same for everybody stays", async () => {
    await join("OfEverybody", [], 1);
    await join("OfCaller", [], 2);
    await join("OfCaller", [null], 3);
    signIn(null);
    expect(await got(3)).toEqual([askedFor(2), askedFor(3), ...kept]);
  });

  test("a room subscribed to many times is asked for again by its last few subscribes", async () => {
    //? One after the other: the last few are the last answered, and answers may overtake each other.
    for (let token = 1; token <= 40; token++) {
      subscribe("OfCaller", [], token);
      await until(() => frames.length === token, 5_000, 1);
    }
    frames.splice(0);
    signIn("eve");
    expect(await got(9)).toEqual([...[33, 34, 35, 36, 37, 38, 39, 40].map(askedFor), ...kept]);
  });

  test("a room asked for with a long argument takes the place of as many as fit in its length", async () => {
    const shelf = (name: string, places: number) => name.repeat(places * 65_536 - 200);
    const ask = async (argument: string, isSubscribe = true) => {
      frames.splice(0);
      ws.send(JSON.stringify({ key: "crossItemLiveOfCaller", data: [argument], subscribe: isSubscribe }));
      await until(() => frames.length > 0);
      return (frames[0] as Frame & { code?: string }).code ?? "taken";
    };
    LiveRoomLimit.configure({ roomsPerSocket: 4 });
    try {
      expect([await ask("a"), await ask(shelf("b", 3))]).toEqual(["taken", "taken"]);
      expect([await ask("c"), await ask("a")]).toEqual(["liveRoomLimit", "taken"]);
      await ask(shelf("b", 3), false);
      expect([await ask("c"), await ask("d"), await ask("e"), await ask("f")]).toEqual([
        "taken",
        "taken",
        "taken",
        "liveRoomLimit",
      ]);
    } finally {
      LiveRoomLimit.reset();
    }
  });

  test("each subscribe that asks again is told to read again, and a first one is not", async () => {
    await join("OfCaller", [], 2);
    await join("OfCaller", [null], 3);
    signIn("eve");
    await got(3);
    for (const [token, data, rejoin] of [
      [4, [], true],
      [5, [null], true],
      [6, ["another shelf"], false],
    ])
      send({ key: "crossItemLiveOfCaller", data, subscribe: true, token, rejoin });
    await until(() => frames.length === 3);
    expect(Object.fromEntries(frames.map(({ token, current }) => [token, current]))).toEqual({
      4: false,
      5: false,
      6: undefined,
    });
  });

  test.each([
    ["the same caller's", "dan"],
    ["another caller's", "eve"],
  ])("a client counts on in %s room", async (_, next) => {
    await join("OfCaller", [], 13);
    await write("dan", ...Array.from({ length: 30 }, (_, n) => `row ${n}`));
    await until(() => frames.length === 30);
    const last = frames.splice(0).at(-1)?.seq ?? Number.NaN;
    answers.argument.failures = 1;
    signIn(next);
    expect(await got(2)).toEqual([askedFor(13), ...kept]);
    send({ key: "crossItemLiveOfCaller", data: [], subscribe: true, token: 14, rejoin: true });
    await until(() => frames.length === 1);
    expect(frames[0]?.cursor?.seq).toBeGreaterThanOrEqual(last);
  });

  test("a subscribe still running when the caller changes joins nothing and is asked for again", async () => {
    const running = Promise.withResolvers<void>();
    answers.gate = running.promise;
    subscribe("OfCaller", [], 4);
    await until(() => answers.runs === 1);
    signIn("eve");
    await until(() => frames.length === 1);
    running.resolve();
    expect(await got(2)).toEqual([...kept, askedFor(4)]);
  });

  test("a client that numbers no subscribe is told its room was taken back", async () => {
    const revokedRooms = await join("OfCaller", []);
    signIn("eve");
    expect(await got(1)).toEqual([{ revokedRooms }]);
  });

  test("a role the new token lacks moves the room, and one it still has does not", async () => {
    signIn("dan", ["admin"]);
    await got(1);
    await join("OfRole", [], 5);
    signIn("dan", ["admin", "member"]);
    expect(await got(1)).toEqual(kept);
    signIn("dan", ["member"]);
    expect(await got(2)).toEqual([askedFor(5), ...kept]);
  });

  test.each([
    ["OfVisit", [["a", "b"]]],
    ["OfSocket", []],
    ["OfShelf", []],
  ])("keeps the room of %s while its query stays the same, however its arguments differ", async (slice, data) => {
    await join(slice, data);
    signIn("dan");
    signIn("dan");
    expect(await got(2)).toEqual([...kept, ...kept]);
    expect(answers.runs).toBe(3);
  });

  test.each([["OfCaller"], ["OfRecent"]])("builds no query of %s again when the token is renewed", async (slice) => {
    await join(slice, [], 11);
    signIn("dan");
    signIn("dan");
    expect(await got(2)).toEqual([...kept, ...kept]);
    expect(answers.runs).toBe(1);
  });

  test.each([["OfSocket"], ["OfShelf"]])("moves the room of %s with its caller", async (slice) => {
    await join(slice, [], 6);
    signIn("eve");
    expect(await got(2)).toEqual([askedFor(6), ...kept]);
  });

  test("what a query built again leaves for the end of the room runs with it", async () => {
    await join("OfSocket", [], 7);
    signIn("dan");
    expect(await got(1)).toEqual(kept);
    expect(answers.left).toBe(0);
    send({ key: "crossItemLiveOfSocket", data: [], subscribe: false });
    await got(1);
    expect(answers).toMatchObject({ runs: 2, left: 2 });
  });

  test("a socket whose looks leave too many cleanups is closed", async () => {
    const { max } = WsCleanups;
    const closed = new Promise<number>((resolve) => ws.addEventListener("close", ({ code }) => resolve(code)));
    try {
      Object.assign(WsCleanups, { max: 2 });
      await join("OfSocket", [], 12);
      signIn("dan");
      signIn("dan");
      expect(await closed).toBe(1013);
    } finally {
      Object.assign(WsCleanups, { max });
    }
  });

  describe("a right that changes without a new token", () => {
    const recheck = () => WsCredentialRevocation.recheckRooms({ name: ["dan"] });
    beforeEach(() => void answers.teamOf.set("dan", "blue"));

    test("moves the room once it is told of", async () => {
      await join("OfTeam", [], 8);
      recheck();
      await until(() => answers.runs === 2);
      answers.teamOf.set("dan", "red");
      recheck();
      expect(await got(1)).toEqual([askedFor(8)]);
    });

    test("is seen by a subscribe still running, whatever else is looked at after it", async () => {
      const [running, again] = [Promise.withResolvers<void>(), Promise.withResolvers<void>()];
      answers.gate = running.promise;
      subscribe("OfTeam", [], 9);
      await until(() => answers.runs === 1);
      answers.teamOf.set("dan", "red");
      recheck();
      answers.gate = again.promise;
      running.resolve();
      await until(() => answers.runs === 2);
      present(first);
      await until(() => frames.length === 1);
      again.resolve();
      expect(await got(2)).toEqual([...kept, askedFor(9)]);
    });
  });

  describe("a socket that names its caller over and over", () => {
    const { perMinute } = RoomLooks;
    const isClosedBy = async (signIns: number) => {
      const closed = Promise.withResolvers<number>();
      ws.addEventListener("close", ({ code }) => closed.resolve(code));
      for (let sent = 0; sent < signIns; sent++) present(first);
      return await closed.promise;
    };
    beforeEach(() => void (RoomLooks.perMinute = 90));
    afterEach(() => void (RoomLooks.perMinute = perMinute));

    test("is closed by the rooms looked at for it, not by its frames", async () => {
      for (let sent = 0; sent < 1_000; sent++) present(first);
      await got(1_000);
      for (const shelf of ["a", "b", "c"]) await join("OfCaller", [shelf]);
      const { asked } = answers.argument;
      expect(await isClosedBy(1_000)).toBe(1013);
      expect(answers.argument.asked - asked).toBeLessThanOrEqual(90);
    });

    test("is closed by a room it is still on its way into as well", async () => {
      RoomLooks.perMinute = 5;
      answers.argument.delayMs = 20;
      subscribe("OfCaller", []);
      const renewing = setInterval(() => present(first), 1);
      try {
        expect(await isClosedBy(1)).toBe(1013);
      } finally {
        clearInterval(renewing);
      }
    });
  });

  describe("an argument that is slow or fails", () => {
    const joinShelves = async (count: number) => {
      for (let token = 1; token <= count; token++) subscribe("OfCaller", [`shelf ${token}`], token);
      await got(count);
      answers.argument.most = 0;
    };

    test("is waited for by several rooms at once, but not by all", async () => {
      await joinShelves(20);
      answers.argument.delayMs = 30;
      signIn("eve");
      expect(await got(21)).toHaveLength(21);
      expect(answers.argument.most).toBe(8);
    });

    test("moves the room at a new token, and keeps it where a failed look is to change nothing", async () => {
      await join("OfCaller", [], 10);
      answers.argument.failures = 2;
      if (answers.socket) await WsCredentialRevocation.recheckSocket(answers.socket, { failOpen: true });
      await Bun.sleep(30);
      expect(frames).toEqual([]);
      signIn("dan");
      expect(await got(2)).toEqual([askedFor(10), ...kept]);
    });
  });
});
