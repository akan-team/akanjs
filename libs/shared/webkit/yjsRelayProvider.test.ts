import { afterEach, describe, expect, jest, test } from "bun:test";
import { until } from "akanjs/test";
import * as Y from "yjs";

import { YjsRelayProvider } from "./yjsRelayProvider";
import { type YjsRelayEvents, YjsRelayRoom, type YjsRelayTransport } from "./yjsRelayRoom";

interface Seat {
  onFrame: (frame: Uint8Array) => void;
  events: YjsRelayEvents;
  isUp: boolean;
}

const openServer = () => {
  const stored = new Y.Doc();
  const seats = new Set<Seat>();
  let joinNum = 0;
  let isRefusing = false;
  const editorOf = () => {
    const seat: Partial<Seat> = { isUp: true };
    const transport: YjsRelayTransport = {
      join: async () => {
        joinNum++;
        if (isRefusing) throw new Error("unreachable");
        const isEmpty = !Y.encodeStateVector(stored).some(Boolean);
        return { state: isEmpty ? "" : Buffer.from(Y.encodeStateAsUpdate(stored)).toString("base64"), seed: false };
      },
      push: (_id, frame) => {
        if (!seat.isUp) return;
        if (frame[0] === 0) Y.applyUpdate(stored, frame.subarray(1));
        for (const other of seats) if (other.isUp) other.onFrame(frame);
      },
      subscribe: (_id, onFrame, events) => {
        Object.assign(seat, { onFrame, events });
        seats.add(seat as Seat);
        return () => void seats.delete(seat as Seat);
      },
    };
    const doc = new Y.Doc();
    const room = new YjsRelayRoom("page", transport);
    const open = async () => {
      const { state } = await room.join();
      const provider = new YjsRelayProvider(doc, "page", transport, room, state);
      provider.connect();
      providers.push(provider);
      return provider;
    };
    return { seat: seat as Seat, doc, open, text: () => doc.getText("root").toString() };
  };
  return {
    editorOf,
    text: () => stored.getText("root").toString(),
    joinNum: () => joinNum,
    refuse: (isOn: boolean) => {
      isRefusing = isOn;
    },
  };
};
const providers: YjsRelayProvider[] = [];

describe("YjsRelayProvider", () => {
  afterEach(() => {
    for (const provider of providers.splice(0)) provider.disconnect();
    jest.useRealTimers();
  });

  test("gains what was typed while its socket was away, and hands over what it typed meanwhile", async () => {
    const server = openServer();
    const [away, author] = [server.editorOf(), server.editorOf()];
    await Promise.all([away.open(), author.open()]);
    author.doc.getText("root").insert(0, "alpha");
    await until(() => away.text() === "alpha");

    away.seat.isUp = false;
    author.doc.getText("root").insert(5, " beta");
    away.doc.getMap("meta").set("title", "typed offline");
    await until(() => server.text() === "alpha beta");
    await Bun.sleep(300);
    expect(away.text()).toBe("alpha");
    expect(author.doc.getMap("meta").get("title")).toBeUndefined();

    away.seat.isUp = true;
    away.seat.events.onResync();
    await until(() => away.text() === "alpha beta");
    await until(() => author.doc.getMap("meta").get("title") === "typed offline");
  });

  test("gains what was typed between its join and the moment a slow socket took the room", async () => {
    const server = openServer();
    const [late, author] = [server.editorOf(), server.editorOf()];
    late.seat.isUp = false;
    await Promise.all([late.open(), author.open()]);
    author.doc.getText("root").insert(0, "alpha");
    await until(() => server.text() === "alpha");
    expect(late.text()).toBe("");
    late.seat.isUp = true;
    late.seat.events.onJoined();
    await until(() => late.text() === "alpha");
  });

  test("asks the server once more only after a gap, and says nothing when it only read", async () => {
    const server = openServer();
    const [reader, author] = [server.editorOf(), server.editorOf()];
    const opening = reader.open();
    reader.seat.events.onJoined();
    await opening;
    expect(server.joinNum()).toBe(1);
    await author.open();
    const frames: number[] = [];
    const { onFrame } = author.seat;
    author.seat.onFrame = (frame) => {
      frames.push(frame[0] ?? -1);
      onFrame(frame);
    };
    reader.seat.events.onResync();
    await until(() => server.joinNum() === 3);
    await Bun.sleep(50);
    expect(frames).not.toContain(0);
  });

  test("a join that finds no server is asked again on a later heartbeat", async () => {
    jest.useFakeTimers();
    const passUntil = async (done: () => boolean) => {
      for (let waited = 0; !done() && waited < 12_000; waited += 100) await jest.advanceTimersByTimeAsync(100);
      expect(done()).toBe(true);
    };
    const server = openServer();
    const [away, author] = [server.editorOf(), server.editorOf()];
    await Promise.all([away.open(), author.open()]);
    away.seat.isUp = false;
    author.doc.getText("root").insert(0, "alpha");
    await passUntil(() => server.text() === "alpha");
    server.refuse(true);
    away.seat.isUp = true;
    away.seat.events.onResync();
    await passUntil(() => server.joinNum() === 3);
    server.refuse(false);
    await passUntil(() => away.text() === "alpha");
  });
});
