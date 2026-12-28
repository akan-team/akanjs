import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { type BackendEnv, dayjs } from "akanjs/base";
import type { DatabaseService } from "akanjs/service";
import type { WsClient } from "../fetch/client/wsClient";
import { setTestEnv } from "../store/store.fixture";
import { TestFolders } from "../test/testFolders";
import { TestPort } from "../test/testPort";
import { until } from "../test/until";

setTestEnv("roomArguments");
const { FetchClient } = await import("akanjs/fetch");
const { AkanServer } = await import("./akanServer");
const { createRoomArgLib, roomArgConstant, RoomArgHeld, roomArgSignal } = await import("./roomArguments.fixture");

type Publish = (...args: unknown[]) => Promise<void>;
type Subscribe = (...args: unknown[]) => () => void;
interface LiveEvent {
  op: string;
  id: string;
}
type RoomArgService = DatabaseService & { createRoomArg: (data: object) => Promise<{ id: string }> };

const [christmas, newYear] = [dayjs("2026-12-25T00:00:00.000Z"), dayjs("2027-01-01T09:30:00.250Z")];
const roomPairs: [name: string, room: string, first: unknown[], second: unknown[]][] = [
  ["two dates", "roomAt", [christmas], [newYear]],
  ["two objects", "roomOf", [{ team: "red" }], [{ team: "blue" }]],
  ["a text and the number it spells", "roomOf", ["1"], [1]],
  ["two lists that join alike", "roomIn", [["x,y"]], [["x", "y"]]],
  ["two pairs of texts that join alike", "roomPair", ["a-b", "c"], ["a", "b-c"]],
  ["two pairs of enum values that join alike", "roomStage", ["in-review", "in"], ["in", "review-in"]],
  ["two scalars", "roomSpan", [{ label: "a", note: null }], [{ label: "b", note: null }]],
  ["two scalars with a field left blank", "roomSpan", [{ label: "a", note: "" }], [{ label: "b", note: "" }]],
  ["two keys in bytes", "roomKey", [new Uint8Array([1, 2])], [new Uint8Array([1, 3])]],
];
const row = { title: "row", at: christmas, tag: "x", stage: "in" };
const livePairs: [name: string, slice: string, first: unknown[], second: unknown[], held: object, other: object][] = [
  ["two dates", "OnDay", [christmas], [newYear], {}, { at: newYear }],
  ["two lists that join alike", "InTags", [["x,y"], null], [["x", "y"], null], { tag: "x,y" }, { tag: "y" }],
  ["two enum values", "InStage", ["in-review"], ["in"], { stage: "in-review" }, { stage: "in" }],
  ["two objects", "Matching", [{ tag: "x" }], [{ tag: "y" }], { tag: "x" }, { tag: "y" }],
];

describe("a room's arguments, over a real socket", () => {
  let dir: string;
  let server: InstanceType<typeof AkanServer>;
  let page: ReturnType<typeof openPage>;

  const openPage = (port: number) => {
    const { fetch } = FetchClient.build(
      { roomArg: roomArgConstant },
      { roomArg: roomArgSignal.serializedSignal },
      { origin: `http://localhost:${port}/api` },
    ) as unknown as { fetch: Record<string, Subscribe> & { instance: InstanceType<typeof FetchClient> } };
    const ws = fetch.instance.ws as WsClient;
    ws.logger.warn = (() => undefined) as typeof ws.logger.warn;
    fetch.instance.connect();
    return {
      ws,
      fetch,
      close: () => fetch.instance.disconnect(),
      open: async (key: string, args: unknown[]) => {
        const seen: unknown[] = [];
        let isJoined = false;
        const leave = fetch[key](...args, (event: unknown) => seen.push(event), {
          onJoined: () => {
            isJoined = true;
          },
        });
        await until(() => isJoined);
        return { seen, leave, isJoined };
      },
    };
  };
  const publish = async (room: string, args: unknown[], event: unknown) =>
    await server.getSignal<Record<string, Publish>>("roomArg")[room]?.(...args, event);

  beforeAll(async () => {
    dir = await mkdtemp(path.join(tmpdir(), "akan-room-arguments-"));
    const port = TestPort.next();
    process.env.PORT = String(port);
    const env = {
      workspaceRoot: dir,
      solid: { filePath: path.join(dir, "solid.db") },
      database: { sqlite: { filePath: path.join(dir, "data.db"), journalMode: "WAL", busyTimeoutMs: 5000 } },
    } as unknown as BackendEnv;
    server = new AkanServer("roomArguments", env, "all", createRoomArgLib());
    await server.start({ listen: true, web: false });
  });
  afterAll(async () => {
    await server.stop();
    await TestFolders.remove(dir);
  });
  beforeEach(() => {
    page = openPage(Number(process.env.PORT));
  });
  afterEach(() => {
    page.close();
    RoomArgHeld.withdrawn.clear();
    RoomArgHeld.isAway = false;
  });

  const subscribeOf = (key: string) => `subscribe${key[0]?.toUpperCase()}${key.slice(1)}`;

  test.each(roomPairs)("%s: one room is told its events", async (_, room, first) => {
    const held = await page.open(subscribeOf(room), first);
    await publish(room, first, "event");
    await until(() => held.seen.length > 0);
    expect(held).toMatchObject({ isJoined: true, seen: ["event"] });
  });

  test.each(roomPairs)("%s: each of two rooms is told its own events", async (_, room, first, second) => {
    const [one, two] = [await page.open(subscribeOf(room), first), await page.open(subscribeOf(room), second)];
    await publish(room, first, "for the first");
    await publish(room, second, "for the second");
    await until(() => one.seen.length + two.seen.length > 1);
    expect([one.seen, two.seen]).toEqual([["for the first"], ["for the second"]]);

    one.leave();
    await publish(room, second, "after the first left");
    await until(() => two.seen.length > 1);
    expect([one.seen, two.seen]).toEqual([["for the first"], ["for the second", "after the first left"]]);
  });

  test("bytes reach the room of the date they were published to", async () => {
    const [one, two] = [
      await page.open("subscribeRoomBytes", [christmas]),
      await page.open("subscribeRoomBytes", [newYear]),
    ];
    await publish("roomBytes", [christmas], new Uint8Array([1]));
    await publish("roomBytes", [newYear], new Uint8Array([2]));
    await until(() => one.seen.length + two.seen.length > 1);
    expect([one.seen, two.seen]).toEqual([[new Uint8Array([1])], [new Uint8Array([2])]]);
  });

  test.each(livePairs)("a live slice of %s is told the rows of its own query", async (_, slice, a, b, held, other) => {
    const service = server.getService<RoomArgService>("roomArg");
    const alone = await page.open(`subscribeRoomArgLive${slice}`, a);
    const first = await service.createRoomArg({ ...row, ...held });
    await until(() => alone.seen.length > 0);
    expect(alone).toMatchObject({ isJoined: true, seen: [{ op: "enter", id: first.id }] });

    const beside = await page.open(`subscribeRoomArgLive${slice}`, b);
    const second = await service.createRoomArg({ ...row, ...other });
    const third = await service.createRoomArg({ ...row, ...held });
    await until(() => alone.seen.length > 1 && beside.seen.length > 0);
    const idsOf = (events: unknown[]) => events.map((event) => (event as LiveEvent).id);
    expect(idsOf(alone.seen)).toEqual([first.id, third.id]);
    expect(idsOf(beside.seen)).toEqual([second.id]);
  });

  //? What a page of 4.0.0 files its subscriptions under, and the only thing it finds an ack by.
  test.each([
    ["a list", "roomIn", [["x", "y"]], "roomIn-x,y"],
    ["an object", "roomOf", [{ team: "red" }], "roomOf-[object Object]"],
    ["a key in bytes", "roomKey", ["AQI="], "roomKey-AQI="],
    ["an argument its slice has gained since", "roomArgLiveInTags", [["x"]], "roomArgLiveInTags-x"],
  ])("an older page is answered under the label of what it sent: %s", async (_, key, data, label) => {
    const socket = new WebSocket(`ws://localhost:${process.env.PORT}/api/ws`);
    const ack = new Promise<unknown>((resolve) => {
      socket.onmessage = (event) => resolve(JSON.parse(String(event.data)));
    });
    socket.onopen = () => socket.send(JSON.stringify({ key, data, subscribe: true, token: 1 }));
    expect(await ack).toMatchObject({ type: "sub", subscribe: true, requestRoomId: label, token: 1 });
    socket.close();
  });

  test("a credential change takes back the one room its guard refuses", async () => {
    const revoked: string[] = [];
    page.ws.configure({ onRevoked: (roomId) => revoked.push(roomId) });
    const [red, blue] = [
      await page.open("subscribeRoomOf", [{ team: "red" }]),
      await page.open("subscribeRoomOf", [{ team: "blue" }]),
    ];
    RoomArgHeld.withdrawn.add(JSON.stringify({ team: "red" }));
    page.ws.setJwt("another-credential");
    await until(() => revoked.length > 0);
    expect(revoked).toHaveLength(1);
    await publish("roomOf", [{ team: "red" }], "for red");
    await publish("roomOf", [{ team: "blue" }], "for blue");
    await until(() => blue.seen.length > 0);
    expect([red.seen, blue.seen]).toEqual([[], ["for blue"]]);
  });

  test.each([
    ["a pubsub room", "subscribeRoomOf", async (tag: string) => await publish("roomOf", [{ tag }], tag)],
    [
      "a live list",
      "subscribeRoomArgLiveMatching",
      async (tag: string) => await server.getService<RoomArgService>("roomArg").createRoomArg({ ...row, tag }),
    ],
  ])(
    "%s that failed while the database was away reads what it missed, and is told what follows",
    async (_, key, write) => {
      const failures: unknown[] = [];
      page.ws.configure({ onError: (error) => failures.push(error) });
      const tag = `failed ${key}`;
      const list = { seen: [] as unknown[], resyncs: 0 };
      RoomArgHeld.isAway = true;
      page.fetch[key]?.({ tag }, (event: unknown) => list.seen.push(event), {
        onResync: () => {
          list.resyncs += 1;
        },
      });
      await until(() => failures.length > 0);
      expect(failures).toMatchObject([{ statusCode: 500 }]);
      await write(tag);
      RoomArgHeld.isAway = false;
      await until(() => list.resyncs > 0);
      expect(list.seen).toEqual([]);

      await write(tag);
      await until(() => list.seen.length > 0);
      expect(list).toMatchObject({ seen: [expect.anything()], resyncs: 1 });
      expect(failures).toHaveLength(1);
    },
  );

  test("after a lost connection each room is told what follows in its own", async () => {
    page.ws.configure({ reconnect: { min: 1, jitter: 0 } });
    const [red, blue] = [
      await page.open("subscribeRoomOf", [{ team: "red" }]),
      await page.open("subscribeRoomOf", [{ team: "blue" }]),
    ];
    const at = await page.open("subscribeRoomAt", [christmas]);
    let reconnects = 0;
    page.ws.on("connect", () => {
      reconnects += 1;
    });
    page.ws.connect({ fresh: true });
    await until(() => reconnects > 0);
    await Bun.sleep(50);
    await publish("roomOf", [{ team: "red" }], "for red");
    await publish("roomOf", [{ team: "blue" }], "for blue");
    await publish("roomAt", [christmas], "for the day");
    await until(() => red.seen.length + blue.seen.length + at.seen.length > 2);
    expect([red.seen, blue.seen, at.seen]).toEqual([["for red"], ["for blue"], ["for the day"]]);
  });
});
