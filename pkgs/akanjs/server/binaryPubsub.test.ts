import { describe, expect, test } from "bun:test";
import { websocketBinaryFrameContract } from "akanjs/common";
import { WsClient } from "../fetch/client/wsClient";
import { until } from "../test/until";
import { BinaryPubsub } from "./binaryPubsub";

class FakeServer {
  status = 1;
  readonly published: { roomId: string; bytes: number }[] = [];
  publish(roomId: string, frame: Uint8Array) {
    this.published.push({ roomId, bytes: frame.length });
    return this.status === 1 ? frame.length : this.status;
  }
}

const withServer = () => {
  const server = new FakeServer();
  const pubsub = new BinaryPubsub();
  pubsub.setServers(server as unknown as Bun.Server<never>);
  return { server, pubsub };
};

describe("BinaryPubsub", () => {
  test("publishes straight through while the socket keeps up", () => {
    const { server, pubsub } = withServer();

    pubsub.publish("room", new Uint8Array([1]));
    pubsub.publish("room", new Uint8Array([2]));
    pubsub.flush();

    expect(server.published.length).toBe(2);
    expect(pubsub.coalescedCount).toBe(0);
  });

  test("while a room is behind, holds back all but its newest frame and sends that on drain", () => {
    const { server, pubsub } = withServer();
    server.status = -1;

    pubsub.publish("room", new Uint8Array([1]), { coalesce: true });
    pubsub.publish("room", new Uint8Array([2, 2]), { coalesce: true });
    pubsub.publish("room", new Uint8Array([3, 3, 3]), { coalesce: true });

    expect(server.published).toEqual([{ roomId: "room", bytes: 1 }]);
    expect(pubsub.coalescedCount).toBe(1);

    server.status = 1;
    server.published.length = 0;
    pubsub.flush();
    pubsub.flush();

    expect(server.published).toEqual([{ roomId: "room", bytes: 3 }]);
  });

  test("never sends again a frame Bun queued when it reported backpressure", () => {
    const { server, pubsub } = withServer();
    server.status = -1;

    pubsub.publish("room", new Uint8Array([1]), { coalesce: true });
    server.status = 1;
    server.published.length = 0;
    pubsub.flush();

    expect(server.published).toEqual([]);
    pubsub.publish("room", new Uint8Array([2, 2]), { coalesce: true });
    expect(server.published).toEqual([{ roomId: "room", bytes: 2 }]);
  });

  test("holds back each room separately, so a slow room does not swallow another", () => {
    const { server, pubsub } = withServer();
    server.status = -1;

    pubsub.publish("roomA", new Uint8Array([1]), { coalesce: true });
    pubsub.publish("roomB", new Uint8Array([1]), { coalesce: true });
    pubsub.publish("roomA", new Uint8Array([2, 2]), { coalesce: true });
    pubsub.publish("roomB", new Uint8Array([3, 3, 3]), { coalesce: true });

    expect(pubsub.coalescedCount).toBe(0);

    server.status = 1;
    server.published.length = 0;
    pubsub.flush();

    expect(server.published.toSorted((a, b) => a.roomId.localeCompare(b.roomId))).toEqual([
      { roomId: "roomA", bytes: 2 },
      { roomId: "roomB", bytes: 3 },
    ]);
  });

  test("keeps holding back while the newest frame still meets backpressure", () => {
    const { server, pubsub } = withServer();
    server.status = -1;
    pubsub.publish("room", new Uint8Array([1]), { coalesce: true });
    pubsub.publish("room", new Uint8Array([2, 2]), { coalesce: true });

    pubsub.flush();
    pubsub.publish("room", new Uint8Array([3, 3, 3]), { coalesce: true });

    expect(server.published.map((entry) => entry.bytes)).toEqual([1, 2]);
    expect(pubsub.coalescedCount).toBe(0);
  });

  test("parks nothing for a room with no subscriber, so a dead room cannot grow the map", () => {
    const { server, pubsub } = withServer();
    server.status = 0;

    pubsub.publish("room", new Uint8Array([1]), { coalesce: true });
    server.published.length = 0;
    pubsub.flush();

    expect(server.published).toEqual([]);
  });

  test("drops a parked frame once its room loses every subscriber", () => {
    const { server, pubsub } = withServer();
    server.status = -1;
    pubsub.publish("room", new Uint8Array([1]), { coalesce: true });
    pubsub.publish("room", new Uint8Array([2]), { coalesce: true });

    server.status = 0;
    pubsub.flush();
    server.published.length = 0;
    pubsub.flush();

    expect(server.published).toEqual([]);
  });

  test("queues by default, so only a room whose endpoint declared it may drop frames", () => {
    const { server, pubsub } = withServer();
    server.status = -1;

    pubsub.publish("room", new Uint8Array([1]));
    pubsub.publish("room", new Uint8Array([2]));

    expect(server.published.length).toBe(2);
    expect(pubsub.coalescedCount).toBe(0);

    server.status = 1;
    server.published.length = 0;
    pubsub.flush();

    expect(server.published).toEqual([]);
  });

  test("keeps publishing after one server throws", () => {
    const healthy = new FakeServer();
    const broken = {
      publish: () => {
        throw new Error("closed");
      },
    };
    const pubsub = new BinaryPubsub();
    pubsub.setServers(broken as unknown as Bun.Server<never>, healthy as unknown as Bun.Server<never>);

    pubsub.publish("room", new Uint8Array([1]));

    expect(healthy.published).toEqual([{ roomId: "room", bytes: 1 }]);
  });
});

// Browsers deliver a binary frame as a Blob unless `binaryType` is set; this proves the bytes arrive synchronously.
describe("BinaryPubsub over a real socket", () => {
  test("delivers published bytes to a subscribed WsClient, alongside a JSON frame on the same socket", async () => {
    const pubsub = new BinaryPubsub();
    const server = Bun.serve({
      port: 0,
      fetch: (req, srv) => (srv.upgrade(req) ? undefined : new Response("no")),
      websocket: {
        drain: () => pubsub.flush(),
        open: (ws) => {
          ws.subscribe("stream-ch1");
        },
        message: () => undefined,
      },
    });
    pubsub.setServers(server as unknown as Bun.Server<never>);

    const client = new WsClient(`ws://localhost:${server.port}/`);
    const received: unknown[] = [];
    client.subscribe({ key: "stream", data: ["ch1"], handleEvent: (data) => received.push(data) });
    client.connect();
    await until(() => server.subscriberCount("stream-ch1") === 1);

    pubsub.publish(
      "stream-ch1",
      websocketBinaryFrameContract.encode({ roomId: "stream-ch1", payload: new Uint8Array([2, 148, 1, 2, 63]) }),
    );
    server.publish("stream-ch1", JSON.stringify({ type: "pub", roomId: "stream-ch1", data: { title: "json" } }));
    await until(() => received.length === 2);

    expect(received[0]).toBeInstanceOf(Uint8Array);
    expect([...(received[0] as Uint8Array)]).toEqual([2, 148, 1, 2, 63]);
    expect(received[1]).toEqual({ title: "json" });

    client.destroy();
    server.stop(true);
  });

  test("a subscriber that stops reading gets the frames queued before it fell behind, then the newest once", async () => {
    const pubsub = new BinaryPubsub();
    const server = Bun.serve({
      port: 0,
      fetch: (req, srv) => (srv.upgrade(req) ? undefined : new Response("no")),
      websocket: {
        drain: () => pubsub.flush(),
        open: (ws) => {
          ws.subscribe("room");
        },
        message: () => undefined,
      },
    });
    pubsub.setServers(server as unknown as Bun.Server<never>);
    const client = new WebSocket(`ws://localhost:${server.port}/`);
    client.binaryType = "arraybuffer";
    const received: number[] = [];
    client.addEventListener("message", (event) => received.push(new DataView(event.data as ArrayBuffer).getUint16(0)));
    await new Promise((resolve) => client.addEventListener("open", resolve));
    await Bun.sleep(50);
    (client as unknown as Bun.WebSocket).pause();

    const frameOf = (seq: number) => {
      const frame = new Uint8Array(256 * 1024);
      new DataView(frame.buffer).setUint16(0, seq);
      return frame;
    };
    let published = 0;
    while (pubsub.coalescedCount < 3 && published < 1000) {
      published += 1;
      pubsub.publish("room", frameOf(published), { coalesce: true });
      await Bun.sleep(1);
    }
    (client as unknown as Bun.WebSocket).resume();
    for (let waited = 0; received.at(-1) !== published && waited < 5000; waited += 20) await Bun.sleep(20);

    expect(received.at(-1)).toBe(published);
    expect(received.length).toBeLessThan(published);
    expect(new Set(received).size).toBe(received.length);
    expect(received).toEqual(received.toSorted((a, b) => a - b));

    client.close();
    server.stop(true);
  });
});
