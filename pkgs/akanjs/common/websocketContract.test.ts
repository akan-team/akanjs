import { describe, expect, test } from "bun:test";
import { dayjs } from "akanjs/base";
import {
  canonicalJson,
  websocketBinaryFrameContract,
  websocketBinaryMessageContract,
  websocketRoomContract,
} from "./websocketContract";

describe("websocketBinaryFrameContract", () => {
  test("round-trips a room and its payload", () => {
    const payload = new Uint8Array([2, 148, 1, 2, 63]);
    const frame = websocketBinaryFrameContract.encode({ roomId: "streamReceived-ch1", payload });
    const decoded = websocketBinaryFrameContract.decode(frame);

    expect(decoded?.roomId).toBe("streamReceived-ch1");
    expect([...(decoded?.payload ?? [])]).toEqual([2, 148, 1, 2, 63]);
  });

  test("measures the room in bytes rather than characters", () => {
    const decoded = websocketBinaryFrameContract.decode(
      websocketBinaryFrameContract.encode({ roomId: "드론-①", payload: new Uint8Array([7]) }),
    );

    expect(decoded?.roomId).toBe("드론-①");
    expect([...(decoded?.payload ?? [])]).toEqual([7]);
  });

  test("carries an empty payload, which a zero-length publish is", () => {
    const decoded = websocketBinaryFrameContract.decode(
      websocketBinaryFrameContract.encode({ roomId: "room", payload: new Uint8Array(0) }),
    );

    expect(decoded?.roomId).toBe("room");
    expect(decoded?.payload.length).toBe(0);
  });

  test("decodes an ArrayBuffer, which is what a browser socket delivers", () => {
    const frame = websocketBinaryFrameContract.encode({ roomId: "room", payload: new Uint8Array([1, 2]) });
    const buffer = frame.buffer.slice(frame.byteOffset, frame.byteOffset + frame.byteLength) as ArrayBuffer;

    expect(websocketBinaryFrameContract.decode(buffer)?.roomId).toBe("room");
  });

  test("returns null for bytes that are not a frame, rather than a room named from noise", () => {
    expect(websocketBinaryFrameContract.decode(new Uint8Array([1, 2, 3, 4, 5]))).toBeNull();
    expect(websocketBinaryFrameContract.decode(new Uint8Array([0xab, 0x02, 0, 1, 65]))).toBeNull();
    expect(websocketBinaryFrameContract.decode(new Uint8Array([0xab]))).toBeNull();
  });

  test("returns null when the room is truncated mid-frame", () => {
    expect(websocketBinaryFrameContract.decode(new Uint8Array([0xab, 0x01, 0x00, 0x08, 65, 66]))).toBeNull();
  });

  test("refuses a room too long for its length header", () => {
    expect(() =>
      websocketBinaryFrameContract.encode({ roomId: "x".repeat(70_000), payload: new Uint8Array(1) }),
    ).toThrow("too long to frame");
  });
});

describe("websocketRoomContract", () => {
  const { roomOf, tokenOf, jsonTokenOf, idOf, liveOf, baseOf } = websocketRoomContract;

  test("keeps argument lists apart that the joined label spells alike", () => {
    expect(idOf("chat", ["a-b", "c"])).toBe(idOf("chat", ["a", "b-c"]));
    expect(roomOf("chat", ["a-b", "c"].map(tokenOf))).not.toBe(roomOf("chat", ["a", "b-c"].map(tokenOf)));
    expect(roomOf("chat", ["%2D"].map(tokenOf))).not.toBe(roomOf("chat", ["-"].map(tokenOf)));
    expect(roomOf("chat", ["~"].map(tokenOf))).not.toBe(roomOf("chat", [null].map(tokenOf)));
  });

  test("spells an id-like argument as the label does, so most rooms need no alias", () => {
    expect(roomOf("roomFeed", ["507f1f77bcf86cd799439011"].map(tokenOf))).toBe("roomFeed-507f1f77bcf86cd799439011");
    expect(roomOf("tick", [])).toBe("tick");
  });

  test("reads the room's arguments back out of a live room's id, whatever colons an argument holds", () => {
    const roomId = roomOf("logsLiveOf", ["a::b", "2026-01-01T00:00:00.000Z"].map(tokenOf));
    expect(baseOf(liveOf(roomId, "digest"))).toBe(roomId);
    expect(baseOf(roomId)).toBe(roomId);
  });

  test("gives objects with different fields different tokens, and equal ones the same", () => {
    expect(tokenOf({ area: "north" })).not.toBe(tokenOf({ area: "south" }));
    expect(tokenOf({ a: 1, b: 2 })).toBe(tokenOf({ b: 2, a: 1 }));
    expect(tokenOf(dayjs("2026-01-01T00:00:00.000Z"))).toBe(tokenOf(new Date("2026-01-01T00:00:00.000Z")));
  });

  test("tells a string from a number only where the argument is untyped", () => {
    expect(jsonTokenOf("1")).not.toBe(jsonTokenOf(1));
    expect(tokenOf("1")).toBe(tokenOf(1));
  });

  test("spells equal values alike whatever their key order or container", () => {
    expect(canonicalJson({ b: [1, { d: 1, c: 2 }], a: undefined })).toBe('{"b":[1,{"c":2,"d":1}]}');
    expect(canonicalJson(new Map([["k", 1]]))).not.toBe(canonicalJson({}));
    const cyclic: Record<string, unknown> = {};
    cyclic.self = cyclic;
    expect(() => canonicalJson(cyclic)).toThrow();
  });
});

describe("websocketBinaryMessageContract", () => {
  const frameOf = (header: unknown, tail: number[] = []) => {
    const json = new TextEncoder().encode(JSON.stringify(header));
    const frame = new Uint8Array(6 + json.length + tail.length);
    frame.set([0xab, 0x02]);
    new DataView(frame.buffer).setUint32(2, json.length);
    frame.set(json, 6);
    frame.set(tail, 6 + json.length);
    return frame;
  };

  test("round-trips the key, the JSON args and each byte arg in its place", () => {
    const frame = websocketBinaryMessageContract.encode({
      key: "sendChunk",
      data: [new Uint8Array([1, 2]), "a.bin", 3, new Uint8Array(0), null],
    });
    const decoded = websocketBinaryMessageContract.decode(frame ?? new Uint8Array(0));

    expect(decoded?.key).toBe("sendChunk");
    expect(decoded?.data.slice(1)).toEqual(["a.bin", 3, new Uint8Array(0), null]);
    expect([...((decoded?.data[0] ?? []) as Uint8Array)]).toEqual([1, 2]);
  });

  test("frames nothing for a message without bytes, which stays JSON", () => {
    expect(websocketBinaryMessageContract.encode({ key: "sendText", data: ["hello"] })).toBeNull();
  });

  test("tells a message frame from a room frame, either way", () => {
    const room = websocketBinaryFrameContract.encode({ roomId: "room", payload: new Uint8Array([1]) });
    const message = websocketBinaryMessageContract.encode({ key: "send", data: [new Uint8Array([1])] });

    expect(websocketBinaryMessageContract.decode(room)).toBeNull();
    expect(websocketBinaryFrameContract.decode(message ?? new Uint8Array(0))).toBeNull();
  });

  test("returns null for a frame whose header or bytes do not add up", () => {
    const decode = (frame: Uint8Array) => websocketBinaryMessageContract.decode(frame);

    expect(decode(frameOf({ key: "send", data: [null], bytes: [[0, 2]] }, [1, 2]))).not.toBeNull();
    expect(decode(frameOf({ key: "send", data: [null], bytes: [[0, 2]] }, [1]))).toBeNull();
    expect(decode(frameOf({ key: "send", data: [null], bytes: [[0, 1]] }, [1, 2]))).toBeNull();
    expect(decode(frameOf({ key: "send", data: [null], bytes: [[1, 1]] }, [1]))).toBeNull();
    expect(decode(frameOf({ key: "send", data: [null], bytes: [[0, -1]] }))).toBeNull();
    expect(decode(frameOf({ key: "send", data: [null], bytes: [["0", 1]] }, [1]))).toBeNull();
    expect(decode(frameOf({ data: [null], bytes: [] }))).toBeNull();
    expect(decode(frameOf({ key: "send", data: {}, bytes: [] }))).toBeNull();
    expect(decode(frameOf(null))).toBeNull();
    const truncated = frameOf({ key: "send", data: [], bytes: [] });
    expect(decode(truncated.subarray(0, truncated.length - 1))).toBeNull();
    const notJson = frameOf({ key: "send", data: [], bytes: [] });
    notJson[6] = 0x7b + 1;
    expect(decode(notJson)).toBeNull();
  });
});
