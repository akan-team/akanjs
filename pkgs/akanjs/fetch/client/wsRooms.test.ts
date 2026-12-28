import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { dayjs } from "akanjs/base";
import { websocketBinaryFrameContract } from "akanjs/common";
import { websocketRoomContract } from "../../common/websocketContract";
import { WsClient } from "./wsClient";

interface SentFrame {
  key: string;
  data: unknown[];
  subscribe?: boolean;
  token?: number;
  since?: object;
}

class FakeSocket {
  static readonly OPEN = 1;
  static readonly CLOSED = 3;
  static opened: FakeSocket[] = [];
  readyState = 0;
  readonly sent: SentFrame[] = [];
  onopen: ((event: object) => void) | null = null;
  onmessage: ((event: { data: unknown }) => void) | null = null;
  onclose: ((event: { code: number; reason: string }) => void) | null = null;
  constructor(readonly url: string) {
    FakeSocket.opened.push(this);
  }
  open() {
    this.readyState = FakeSocket.OPEN;
    this.onopen?.({});
  }
  send(frame: string) {
    this.sent.push(JSON.parse(frame) as SentFrame);
  }
  close() {
    this.readyState = FakeSocket.CLOSED;
    this.onclose?.({ code: 1006, reason: "" });
  }
  receive(frame: object) {
    this.onmessage?.({ data: JSON.stringify(frame) });
  }
  subscribes() {
    return this.sent.filter(({ subscribe }) => subscribe);
  }
}

const { idOf, jsonTokenOf, liveOf, roomOf, tokenOf } = websocketRoomContract;
const socketOf = () => FakeSocket.opened.at(-1) as FakeSocket;

/** What a server up to 4.0.0 answers: no token, and a label made from the arguments it parsed. */
const ackOfOld = ({ key }: SentFrame, parsed: unknown[], roomId: string) => ({
  type: "sub",
  roomId,
  requestRoomId: idOf(key, parsed),
  subscribe: true,
});
const ackOf = ({ key, data, token }: SentFrame, roomId: string) => ({
  type: "sub",
  roomId,
  requestRoomId: idOf(key, data),
  subscribe: true,
  token,
});

describe("rooms told apart by their arguments", () => {
  const { WebSocket: RealWebSocket } = globalThis;
  let client: WsClient;
  let revoked: string[];
  let errors: unknown[];

  const watch = (key: string, data: unknown[], roomId?: string) => {
    const seen: unknown[] = [];
    const refused: unknown[] = [];
    const room = {
      key,
      data,
      ...(roomId ? { roomId } : {}),
      handleEvent: (event: unknown) => seen.push(event),
      handleRefused: (error: unknown) => refused.push(error),
    };
    client.subscribe(room);
    return { seen, refused, leave: () => client.unsubscribe(room) };
  };
  const any = (key: string, value: unknown) => roomOf(key, [jsonTokenOf(value)]);

  beforeEach(() => {
    globalThis.WebSocket = FakeSocket as unknown as typeof WebSocket;
    FakeSocket.opened = [];
    [revoked, errors] = [[], []];
    client = new WsClient("ws://example/ws").configure({
      reconnect: { min: 1, jitter: 0 },
      onRevoked: (roomId) => revoked.push(roomId),
      onError: (error) => errors.push(error),
    });
    client.logger.warn = (() => undefined) as typeof client.logger.warn;
    client.connect();
    socketOf().open();
  });
  afterEach(() => {
    client.destroy();
    globalThis.WebSocket = RealWebSocket;
  });

  const reconnect = async () => {
    const before = FakeSocket.opened.length;
    socketOf().close();
    while (FakeSocket.opened.length === before) await Bun.sleep(1);
    socketOf().open();
    return socketOf();
  };

  test("a server up to 4.0.0, which echoes no token, is understood by the room it joined", () => {
    const day = new Date("2026-12-25T00:00:00.000Z");
    const [red, blue] = [{ team: "red" }, { team: "blue" }];
    const seen = [
      watch("roomAt", [day]),
      watch("roomOf", [red], any("roomOf", red)),
      watch("roomOf", [blue], any("roomOf", blue)),
      watch("roomArgLiveOnDay", [day]),
    ].map((room) => room.seen);
    const roomIds = [
      roomOf("roomAt", [tokenOf(dayjs(day))]),
      any("roomOf", red),
      any("roomOf", blue),
      liveOf(roomOf("roomArgLiveOnDay", [tokenOf(dayjs(day))]), "digest"),
    ];
    const parsed = [[dayjs(day)], [red], [blue], [dayjs(day)]];
    const ws = socketOf();
    for (const [idx, frame] of ws.subscribes().entries())
      ws.receive(ackOfOld(frame, parsed[idx] ?? [], roomIds[idx] ?? ""));
    for (const roomId of roomIds) ws.receive({ type: "pub", roomId, data: roomId });
    expect(seen).toEqual(roomIds.map((roomId) => [roomId]));
  });

  test("a server up to 4.0.0 that filled an argument in is understood by the label, while one room alone has it", () => {
    const serverRoomOf = (label: string) => roomOf("roomSpan", [tokenOf({ label, note: "none" })]);
    const alone = watch("roomSpan", [{ label: "a" }]);
    const ws = socketOf();
    ws.receive(ackOfOld(ws.subscribes()[0] as SentFrame, [{}], serverRoomOf("a")));
    const [first, second] = [watch("roomSpan", [{ label: "b" }]), watch("roomSpan", [{ label: "c" }])];
    for (const [idx, label] of ["b", "c"].entries())
      ws.receive(ackOfOld(ws.subscribes()[idx + 1] as SentFrame, [{}], serverRoomOf(label)));
    for (const label of ["a", "b", "c"]) ws.receive({ type: "pub", roomId: serverRoomOf(label), data: label });
    expect([alone.seen, first.seen, second.seen]).toEqual([["a"], [], []]);
  });

  test("two argument lists the server parses into one room are both told, and the last to leave leaves it", () => {
    const [blank, filled] = [watch("roomSpan", [{ label: "a" }]), watch("roomSpan", [{ label: "a", note: "none" }])];
    const ws = socketOf();
    const roomId = roomOf("roomSpan", [tokenOf({ label: "a", note: "none" })]);
    for (const frame of ws.subscribes()) ws.receive(ackOf(frame, roomId));
    ws.receive({ type: "pub", roomId, data: 1, seq: 1 });
    expect([blank.seen, filled.seen]).toEqual([[1], [1]]);

    blank.leave();
    expect(ws.sent.filter(({ subscribe }) => subscribe === false)).toEqual([]);
    ws.receive({ type: "pub", roomId, data: 2, seq: 2 });
    expect([blank.seen, filled.seen]).toEqual([[1], [1, 2]]);
    filled.leave();
    expect(ws.sent.filter(({ subscribe }) => subscribe === false)).toHaveLength(1);
  });

  test("a subscribe answered with no room is sent again while it stands, and no more than five times", () => {
    const room = watch("roomOf", [{ team: "red" }]);
    const ws = socketOf();
    const refuseLast = () => ws.receive({ ...ackOf(ws.subscribes().at(-1) as SentFrame, "roomOf"), subscribe: false });
    const [first] = ws.subscribes() as [SentFrame];
    refuseLast();
    expect(ws.subscribes()).toHaveLength(2);
    ws.receive({ ...ackOf(first, "roomOf"), subscribe: false });
    expect(ws.subscribes()).toHaveLength(2);
    for (let idx = 0; idx < 10; idx += 1) refuseLast();
    expect(ws.subscribes()).toHaveLength(6);

    ws.receive(ackOf(ws.subscribes().at(-1) as SentFrame, "roomOf-red"));
    ws.receive({ type: "pub", roomId: "roomOf-red", data: "event" });
    expect(room.seen).toEqual(["event"]);
    room.leave();
    refuseLast();
    expect(ws.subscribes()).toHaveLength(6);
  });

  test("a refusal for a limit ends the room it answers, not the other one under the label", () => {
    const [red, blue] = [watch("roomOf", [{ team: "red" }]), watch("roomOf", [{ team: "blue" }])];
    const ws = socketOf();
    const { key, data, token } = ws.subscribes()[1] as SentFrame;
    ws.receive({
      error: "base.error.liveRoomLimit",
      code: "liveRoomLimit",
      statusCode: 429,
      data: { limit: 1, per: "socket" },
      key,
      requestRoomId: idOf(key, data),
      token,
    });
    expect([red.refused.length, blue.refused.length]).toEqual([0, 1]);
  });

  test("a room taken back by its id goes alone, and by a label two rooms have not joined under yet neither goes", async () => {
    const [red, blue] = [watch("roomOf", [{ team: "red" }]), watch("roomOf", [{ team: "blue" }])];
    const label = "roomOf-[object Object]";
    socketOf().receive({ type: "auth", revokedRooms: [label] });
    expect(revoked).toEqual([label]);

    const ws = await reconnect();
    expect(ws.subscribes().map(({ data }) => data)).toEqual([[{ team: "red" }], [{ team: "blue" }]]);
    const [redId, blueId] = ["red", "blue"].map((team) => any("roomOf", { team })) as [string, string];
    ws.receive(ackOf(ws.subscribes()[0] as SentFrame, redId));
    ws.receive({ type: "auth", revokedRooms: [label] });
    ws.receive({ type: "pub", roomId: blueId, data: "for blue" });
    ws.receive({ type: "pub", roomId: redId, data: "for red" });
    expect([red.seen, blue.seen]).toEqual([["for red"], []]);

    ws.receive({ type: "auth", revokedRooms: [redId] });
    ws.receive({ type: "pub", roomId: redId, data: "for red" });
    expect(red.seen).toEqual(["for red"]);
    expect((await reconnect()).subscribes()).toEqual([]);
  });

  test("a room joined on a server up to 4.0.0 goes on over a reconnect to a newer one, replayed frames ahead of the ack", async () => {
    const [red, blue] = [
      watch("roomOf", [{ team: "red" }], any("roomOf", { team: "red" })),
      watch("roomOf", [{ team: "blue" }], any("roomOf", { team: "blue" })),
    ];
    const roomIds = ["red", "blue"].map((team) => liveOf(any("roomOf", { team }), "digest"));
    const old = socketOf();
    old.subscribes().forEach((frame, idx) => {
      old.receive({ ...ackOfOld(frame, frame.data, roomIds[idx] ?? ""), cursor: { epoch: `e${idx}`, seq: 4 } });
    });
    const next = await reconnect();
    expect(next.subscribes().map(({ since }) => since)).toEqual([
      { epoch: "e0", seq: 4 },
      { epoch: "e1", seq: 4 },
    ]);
    next.subscribes().forEach((frame, idx) => {
      next.receive({ type: "pub", roomId: roomIds[idx], data: `missed ${idx}`, seq: 5 });
      next.receive({ ...ackOf(frame, roomIds[idx] ?? ""), cursor: { epoch: `e${idx}`, seq: 5 }, replayed: true });
    });
    expect([red.seen, blue.seen]).toEqual([["missed 0"], ["missed 1"]]);
  });

  describe("a live room asked for again, whose rows are others for the token that came since", () => {
    const [left, own] = ["left", "own"].map((digest) => liveOf("listOf-a", digest)) as [string, string];
    const cursorOf = (roomId: string, seq: number) => ({ cursor: { epoch: `numbering of ${roomId}`, seq } });
    const publish = (roomId: string, seq: number) =>
      socketOf().receive({ type: "pub", roomId, data: `${roomId.split("::")[1]} ${seq}`, seq });
    const askTwice = () => {
      const list = watch("listOf", ["a"]);
      client.setJwt("renewed");
      return { list, asked: socketOf().subscribes() as [SentFrame, SentFrame] };
    };

    test("takes no events of the room it left, and none of its own is taken for one it had", () => {
      const { list, asked } = askTwice();
      const ws = socketOf();
      ws.receive({ ...ackOf(asked[0], left), ...cursorOf(left, 7) });
      publish(left, 8);
      ws.receive({ ...ackOf(asked[1], own), ...cursorOf(own, 0) });
      list.seen.length = 0;
      publish(left, 9);
      publish(own, 1);
      ws.receive({ ...ackOf(asked[0], left), ...cursorOf(left, 9) });
      publish(left, 10);
      publish(own, 2);
      expect(list.seen).toEqual(["own 1", "own 2"]);

      ws.receive({ type: "auth", revokedRooms: [left] });
      publish(own, 3);
      expect(list.seen).toEqual(["own 1", "own 2", "own 3"]);
    });

    test.each([
      ["in turn", [0, 1]],
      ["out of turn", [1, 0]],
    ])("misses none of its own from a server up to 4.0.0, whose answers name no subscribe and come %s", (_, order) => {
      const { list, asked } = askTwice();
      for (const idx of order) {
        const roomId = [left, own][idx] as string;
        socketOf().receive({ ...ackOfOld(asked[idx] as SentFrame, ["a"], roomId), ...cursorOf(roomId, idx ? 0 : 7) });
        publish(left, 8 + order.indexOf(idx));
      }
      for (const seq of [1, 2]) publish(own, seq);
      expect(list.seen.filter((event) => `${event}`.startsWith("own"))).toEqual(["own 1", "own 2"]);
    });
  });

  test("two argument lists the server parses into one room are each asked for again, and told once of each event", () => {
    const lists = [watch("roomSpan", [{ label: "a" }]), watch("roomSpan", [{ label: "a", note: "none" }])];
    const ws = socketOf();
    const roomId = roomOf("roomSpan", [tokenOf({ label: "a", note: "none" })]);
    client.setJwt("renewed");
    const asked = ws.subscribes();
    expect(asked.map(({ data }) => data)).toEqual([0, 1, 0, 1].map((idx) => asked[idx]?.data));
    for (const frame of asked) ws.receive({ ...ackOf(frame, roomId), cursor: { epoch: "e", seq: 0 } });
    for (const seq of [1, 2, 2]) ws.receive({ type: "pub", roomId, data: seq, seq });
    expect(lists.map(({ seen }) => seen)).toEqual([
      [1, 2],
      [1, 2],
    ]);
    expect(client.awaitsRooms).toBe(false);
  });

  test("a binary frame, which carries nothing but the server's room id, reaches the room of its arguments", () => {
    const days = [new Date("2026-12-25T00:00:00.000Z"), new Date("2027-01-01T00:00:00.000Z")];
    const rooms = days.map((day) => watch("roomBytes", [day]));
    const roomIds = days.map((day) => roomOf("roomBytes", [tokenOf(dayjs(day))]));
    const ws = socketOf();
    for (const [idx, frame] of ws.subscribes().entries()) ws.receive(ackOf(frame, roomIds[idx] ?? ""));
    for (const [idx, roomId] of roomIds.entries()) {
      const frame = websocketBinaryFrameContract.encode({ roomId, payload: new Uint8Array([idx]) });
      ws.onmessage?.({ data: frame.slice().buffer });
    }
    expect(rooms.map(({ seen }) => seen)).toEqual([[new Uint8Array([0])], [new Uint8Array([1])]]);
  });
});
