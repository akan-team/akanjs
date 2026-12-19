import { describe, expect, test } from "bun:test";
import { WsPipe, type WsPipeData } from "./wsPipe";

describe("WsPipe", () => {
  test("a client that stops reading holds its replica back instead of being closed at the gateway's limit", async () => {
    const replica = Bun.serve({
      port: 0,
      fetch: (req, server) => (server.upgrade(req) ? undefined : new Response("no")),
      websocket: {
        open: (ws) => {
          ws.subscribe("room");
        },
        message: () => undefined,
      },
    });
    const gatewayCloses: number[] = [];
    const gateway = Bun.serve<WsPipeData>({
      port: 0,
      fetch: (req, server) => {
        const upstream = new WebSocket(`ws://localhost:${replica.port}/`);
        return server.upgrade(req, { data: { upstream, pending: [], pendingBytes: 0 } })
          ? undefined
          : new Response("no");
      },
      websocket: {
        backpressureLimit: 1024 * 1024,
        closeOnBackpressureLimit: true,
        open: (ws) => WsPipe.open(ws),
        message: (ws, message) => WsPipe.message(ws, message),
        drain: (ws) => WsPipe.drain(ws),
        close: (ws, code, reason) => {
          gatewayCloses.push(code);
          WsPipe.close(ws, code, reason);
        },
      },
    });
    const client = new WebSocket(`ws://localhost:${gateway.port}/`);
    client.binaryType = "arraybuffer";
    const received: number[] = [];
    client.addEventListener("message", (event) => received.push(new DataView(event.data as ArrayBuffer).getUint16(0)));
    await new Promise((resolve) => client.addEventListener("open", resolve));
    for (let waited = 0; !replica.subscriberCount("room") && waited < 2000; waited += 10) await Bun.sleep(10);
    (client as unknown as Bun.WebSocket).pause();

    let published = 0;
    let replicaHeldBack = false;
    while (!replicaHeldBack && published < 1000) {
      const frame = new Uint8Array(64 * 1024);
      published += 1;
      new DataView(frame.buffer).setUint16(0, published);
      replicaHeldBack = replica.publish("room", frame) === -1;
      await Bun.sleep(1);
    }
    (client as unknown as Bun.WebSocket).resume();
    for (let waited = 0; received.length < published && waited < 5000; waited += 20) await Bun.sleep(20);

    expect(replicaHeldBack).toBe(true);
    expect(gatewayCloses).toEqual([]);
    expect(received).toEqual(Array.from({ length: published }, (_, idx) => idx + 1));

    client.close();
    gateway.stop(true);
    replica.stop(true);
  });
});
