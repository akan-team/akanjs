import { describe, expect, test } from "bun:test";
import { SolidPubSub, type WebsocketAdaptor, WebSocketRedisAdaptor } from "akanjs/service";
import { RoomReplay } from "./roomReplay";

const pub = (roomId: string, n: number) => ({ type: "pub" as const, roomId, data: { n } });

const until = async (condition: () => boolean, timeoutMs = 5_000) => {
  const deadline = Date.now() + timeoutMs;
  while (!condition()) {
    if (Date.now() > deadline) throw new Error("timed out waiting for the socket");
    await Bun.sleep(2);
  }
};

describe("RoomReplay", () => {
  test("numbers a watched room's frames from 1 and leaves an unwatched room's alone", () => {
    const replay = new RoomReplay({ vouches: true });
    expect(replay.frameOf(pub("idle", 0), false)).toBe(JSON.stringify(pub("idle", 0)));
    replay.watch("room");
    expect(JSON.parse(replay.frameOf(pub("room", 1), true))).toMatchObject({ seq: 1 });
    expect(JSON.parse(replay.frameOf(pub("room", 2), false))).toMatchObject({ seq: 2 });
    expect(replay.cursor("room")).toMatchObject({ seq: 2 });
    expect(replay.cursor("idle")).toBeNull();
  });

  test("hands back what followed a cursor, and a gap when it cannot vouch for all of it", () => {
    const replay = new RoomReplay({ vouches: true, depth: 3 });
    replay.watch("room");
    const cursor = replay.cursor("room");
    if (!cursor) throw new Error("watched room has no cursor");
    for (const n of [1, 2, 3, 4, 5]) replay.frameOf(pub("room", n), true);
    expect(replay.since("room", { epoch: cursor.epoch, seq: 3 })?.map((frame) => JSON.parse(frame).seq)).toEqual([
      4, 5,
    ]);
    expect(replay.since("room", { epoch: cursor.epoch, seq: 5 })).toEqual([]);
    expect(replay.since("room", { epoch: cursor.epoch, seq: 1 })).toBeNull();
    expect(replay.since("room", { epoch: "another", seq: 3 })).toBeNull();
    expect(replay.since("room", { epoch: cursor.epoch, seq: 9 })).toBeNull();
    expect(new RoomReplay({ vouches: false }).since("room", { epoch: cursor.epoch, seq: 3 })).toBeNull();
  });

  test("replays nothing published before the subscribe a cursor was handed to, whatever seq it names", () => {
    const replay = new RoomReplay({ vouches: true });
    replay.watch("room");
    for (const n of [1, 2, 3]) replay.frameOf(pub("room", n), true);
    const late = replay.cursor("room");
    if (!late) throw new Error("watched room has no cursor");
    expect(replay.since("room", { epoch: late.epoch, seq: 0 })).toBeNull();
    expect(replay.since("room", { epoch: late.epoch, seq: 3 })).toEqual([]);
    const [processId, generation, , mac] = late.epoch.split(".");
    expect(replay.since("room", { epoch: [processId, generation, "0", mac].join("."), seq: 0 })).toBeNull();
    replay.watch("other");
    expect(replay.since("other", { epoch: late.epoch, seq: 0 })).toBeNull();
  });

  test("forgets a room nobody watched for retainMs, and numbers it on under a new epoch", () => {
    const replay = new RoomReplay({ vouches: true, retainMs: 1_000 });
    replay.watch("room", 0);
    replay.frameOf(pub("room", 1), false, 10);
    const before = replay.cursor("room");
    expect(replay.frameOf(pub("room", 2), false, 2_000)).toBe(JSON.stringify(pub("room", 2)));
    replay.watch("room", 2_001);
    expect(replay.cursor("room")).toMatchObject({ seq: 1 });
    expect(replay.cursor("room")?.epoch).not.toBe(before?.epoch);
  });

  test("begins a numbering after every number it gave, in that room or in another, and keeps nothing to do so", () => {
    const replay = new RoomReplay({ vouches: true, subscribed: () => true });
    replay.watch("room");
    replay.watch("quiet");
    for (let n = 1; n <= 30; n++) replay.frameOf(pub("room", n), true);
    replay.watch("next");
    expect([replay.cursor("next")?.seq, replay.cursor("quiet")?.seq]).toEqual([30, 0]);
    replay.forget("room");
    expect([replay.cursor("room"), replay.bytes]).toEqual([null, 0]);
    replay.watch("room");
    expect(JSON.parse(replay.frameOf(pub("room", 31), true))).toMatchObject({ seq: 31 });
  });

  test("a publish reaches a room somebody is in or left lately, and any room where others may hear of it", () => {
    const inside = new Set<string>();
    const replay = new RoomReplay({ vouches: true, retainMs: 1_000, subscribed: (roomId) => inside.has(roomId) });
    expect(replay.reaches("room", 0)).toBe(false);
    replay.watch("room", 0);
    expect(replay.reaches("room", 500)).toBe(true);
    inside.add("room");
    expect(replay.reaches("room", 9_000)).toBe(true);
    inside.delete("room");
    replay.left("room", 9_000);
    expect(replay.reaches("room", 10_000)).toBe(true);
    expect(replay.reaches("room", 10_001)).toBe(false);
    expect(new RoomReplay({ vouches: false }).reaches("room", 0)).toBe(true);
    expect(new RoomReplay({ vouches: true, relayed: () => true }).reaches("room", 0)).toBe(true);
  });

  test("a publish left out ends the room's numbering, so a socket that comes back is told of a gap", () => {
    const replay = new RoomReplay({ vouches: true, retainMs: 1_000 });
    replay.watch("room", 0);
    const before = replay.cursor("room");
    if (!before) throw new Error("watched room has no cursor");
    replay.left("room", 0);
    expect(replay.reaches("room", 2_000)).toBe(false);
    replay.watch("room", 2_001);
    expect(replay.since("room", before)).toBeNull();
  });

  test("counts a room's retention from its last subscriber leaving, however long it sat quiet before", () => {
    const replay = new RoomReplay({ vouches: true, retainMs: 1_000 });
    replay.watch("room", 0);
    replay.left("room", 5_000);
    expect(JSON.parse(replay.frameOf(pub("room", 1), false, 5_500))).toMatchObject({ seq: 1 });
  });

  test("drops an idle room once its retention ran out, with no publish to it to notice", () => {
    const replay = new RoomReplay({ vouches: true, retainMs: 1_000 });
    replay.watch("idle", 0);
    replay.frameOf(pub("idle", 1), true, 1);
    replay.left("idle", 2);
    replay.watch("busy", 5_000);
    expect(replay.cursor("idle")).toBeNull();
    expect(replay.cursor("busy")).not.toBeNull();
  });

  test("never drops a room a socket here still subscribes to, so its numbering never restarts under it", () => {
    const held = new Set(["held"]);
    const replay = new RoomReplay({ vouches: true, rooms: 2, subscribed: (roomId) => held.has(roomId) });
    replay.watch("held", 0);
    for (const n of [1, 2, 3]) replay.frameOf(pub("held", n), true, n);
    for (const roomId of ["a", "b", "c"]) replay.watch(roomId, 10);
    expect(replay.cursor("a")).toBeNull();
    expect(replay.cursor("b")).toBeNull();
    replay.watch("held", 20);
    expect(JSON.parse(replay.frameOf(pub("held", 4), true, 21))).toMatchObject({ seq: 4 });
  });

  test("past the room cap, evicts only rooms no socket here holds, and keeps numbering every held one", () => {
    const held = new Set(["a", "b", "c"]);
    const replay = new RoomReplay({ vouches: true, rooms: 2, subscribed: (roomId) => held.has(roomId) });
    for (const roomId of ["a", "b", "c"]) replay.watch(roomId, 0);
    for (const roomId of ["a", "b", "c"]) replay.frameOf(pub(roomId, 1), true, 1);
    replay.watch("gone", 2);
    replay.left("gone", 3);
    replay.watch("next", 4);
    expect(replay.cursor("gone")).toBeNull();
    for (const roomId of ["a", "b", "c"])
      expect(JSON.parse(replay.frameOf(pub(roomId, 2), true, 5))).toMatchObject({ seq: 2 });
  });

  test("keeps the room it is watching past the cap, since the socket subscribes only after the watch", () => {
    const subscribed = new Set<string>();
    const replay = new RoomReplay({ vouches: true, rooms: 1, subscribed: (roomId) => subscribed.has(roomId) });
    replay.watch("first", 0);
    subscribed.add("first");
    replay.watch("second", 1);
    subscribed.add("second");
    replay.frameOf(pub("first", 1), false, 2);
    expect(replay.cursor("first")).not.toBeNull();
    expect(replay.cursor("second")).not.toBeNull();
  });

  test("over the byte budget, the room that published least recently loses its frames first", () => {
    const frameBytes = Buffer.byteLength(JSON.stringify({ ...pub("old", 1), seq: 1 }));
    const replay = new RoomReplay({ vouches: true, bytes: frameBytes * 3, subscribed: () => true });
    replay.watch("old", 0);
    replay.watch("new", 0);
    const [oldCursor, newCursor] = [replay.cursor("old"), replay.cursor("new")];
    if (!oldCursor || !newCursor) throw new Error("watched rooms have no cursor");
    replay.frameOf(pub("old", 1), true, 1);
    replay.frameOf(pub("old", 2), true, 2);
    replay.frameOf(pub("new", 1), true, 3);
    expect(replay.since("old", oldCursor)).toHaveLength(2);
    replay.frameOf(pub("new", 2), true, 4);
    expect(replay.since("old", oldCursor)).toBeNull();
    expect(replay.since("new", newCursor)).toHaveLength(2);
    expect(JSON.parse(replay.frameOf(pub("old", 3), true, 5))).toMatchObject({ seq: 3 });
  });

  test("over the byte budget on its own, a room keeps its newest frames for a cursor that is one behind", () => {
    const frameBytes = Buffer.byteLength(JSON.stringify({ ...pub("solo", 1), seq: 1 }));
    const replay = new RoomReplay({ vouches: true, bytes: frameBytes * 2, subscribed: () => true });
    replay.watch("solo", 0);
    const cursor = replay.cursor("solo");
    if (!cursor) throw new Error("watched room has no cursor");
    for (const n of [1, 2, 3, 4]) replay.frameOf(pub("solo", n), true, n);
    expect(replay.since("solo", { epoch: cursor.epoch, seq: 3 })?.map((frame) => JSON.parse(frame).seq)).toEqual([4]);
    expect(replay.since("solo", { epoch: cursor.epoch, seq: 2 })).toHaveLength(2);
    expect(replay.since("solo", { epoch: cursor.epoch, seq: 1 })).toBeNull();
  });

  test("counts the frame bytes it keeps across every room, and gives them back with a room it forgets", () => {
    const frameBytes = Buffer.byteLength(JSON.stringify({ ...pub("a", 1), seq: 1 }));
    const replay = new RoomReplay({ vouches: true, subscribed: () => true });
    replay.watch("a", 0);
    replay.watch("b", 0);
    replay.frameOf(pub("a", 1), true, 1);
    replay.frameOf(pub("b", 1), true, 2);
    expect(replay.bytes).toBe(frameBytes * 2);
    replay.forget("a");
    expect(replay.bytes).toBe(frameBytes);
    expect(new RoomReplay({ vouches: false }).bytes).toBe(0);
  });

  test("drops a held room's frames once they are older than retainMs, with no publish to it to notice", () => {
    const replay = new RoomReplay({ vouches: true, retainMs: 1_000, subscribed: () => true });
    replay.watch("quiet", 0);
    replay.watch("busy", 0);
    const cursor = replay.cursor("quiet");
    if (!cursor) throw new Error("watched room has no cursor");
    replay.frameOf(pub("quiet", 1), true, 10);
    replay.frameOf(pub("busy", 1), true, 900);
    expect(replay.since("quiet", cursor)).toHaveLength(1);
    replay.frameOf(pub("busy", 2), true, 1_500);
    expect(replay.since("quiet", cursor)).toBeNull();
    expect(replay.cursor("quiet")).toMatchObject({ seq: 1 });
  });

  test("vouches for no cursor taken before a frame that went out unnumbered", () => {
    const replay = new RoomReplay({ vouches: true });
    replay.watch("room");
    const cursor = replay.cursor("room");
    if (!cursor) throw new Error("watched room has no cursor");
    replay.frameOf(pub("room", 1), true);
    replay.unnumbered("room");
    replay.frameOf(pub("room", 2), true);
    expect(replay.since("room", { epoch: cursor.epoch, seq: 1 })).toBeNull();
    expect(replay.since("room", { epoch: cursor.epoch, seq: 2 })).toEqual([]);
  });

  test("vouches only as a lone process on the in-process adaptor", () => {
    const solid = Object.create(SolidPubSub.prototype) as WebsocketAdaptor;
    const redis = Object.create(WebSocketRedisAdaptor.prototype) as WebsocketAdaptor;
    expect(RoomReplay.vouchesFor(solid, true)).toBe(true);
    expect(RoomReplay.vouchesFor(solid, false)).toBe(false);
    expect(RoomReplay.vouchesFor(redis, true)).toBe(false);
  });
});

describe("RoomReplay over a real socket", () => {
  test("a WsClient that lost its socket gets what was published meanwhile, in order, without a resync", async () => {
    const { WsClient } = await import("akanjs/fetch");
    const replay = new RoomReplay({ vouches: true });
    const sockets = new Set<Bun.ServerWebSocket<unknown>>();
    const server = Bun.serve({
      port: 0,
      fetch: (req, srv) => (srv.upgrade(req) ? undefined : new Response("no")),
      websocket: {
        open: (ws) => void sockets.add(ws),
        close: (ws) => void sockets.delete(ws),
        message: (ws, message) => {
          const { key, data, since } = JSON.parse(String(message)) as {
            key: string;
            data: string[];
            since?: { epoch: string; seq: number };
          };
          if (key === "__heartbeat" || key === "__auth") return;
          const roomId = `${key}-${data[0]}`;
          replay.watch(roomId);
          ws.subscribe(roomId);
          const missed = since ? replay.since(roomId, since) : null;
          for (const frame of missed ?? []) ws.send(frame);
          const cursor = replay.cursor(roomId);
          ws.send(
            JSON.stringify({
              type: "sub",
              roomId,
              requestRoomId: roomId,
              subscribe: true,
              ...(cursor ? { cursor } : {}),
              ...(since ? { replayed: !!missed } : {}),
            }),
          );
        },
      },
    });
    const roomId = "commandOfPc-pc-7";
    const publish = (n: number) =>
      server.publish(roomId, replay.frameOf({ type: "pub", roomId, data: { n } }, server.subscriberCount(roomId) > 0));

    //? Long enough that the publishes below land while the client is away, never after it resubscribed.
    const client = new WsClient(`ws://localhost:${server.port}/`).configure({ reconnect: { min: 300, jitter: 0 } });
    const received: unknown[] = [];
    let resyncs = 0;
    client.subscribe({
      key: "commandOfPc",
      data: ["pc-7"],
      handleEvent: (event) => received.push(event),
      handleResync: () => {
        resyncs += 1;
      },
    });
    client.connect();
    try {
      await until(() => server.subscriberCount(roomId) > 0);
      publish(1);
      publish(2);
      await until(() => received.length === 2);
      for (const ws of sockets) ws.close();
      await until(() => server.subscriberCount(roomId) === 0);
      publish(3);
      publish(4);
      await until(() => received.length === 4);
      publish(5);
      await until(() => received.length === 5);
      expect(received).toEqual([{ n: 1 }, { n: 2 }, { n: 3 }, { n: 4 }, { n: 5 }]);
      expect(resyncs).toBe(0);
    } finally {
      client.destroy();
      server.stop(true);
    }
  });
});
