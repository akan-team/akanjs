import { describe, expect, test } from "bun:test";
import { TunnelWebsocketStream } from "./TunnelWebsocketStream";
import { type TunnelDataFromAgent, tunnelWireContract, tunnelWsPayload } from "./tunnelWire";

const closePayload = (body: string) =>
  tunnelWireContract.encodeWsPayload(tunnelWsPayload.close, new TextEncoder().encode(body));

describe("TunnelWebsocketStream", () => {
  test("a caller that leaves without a sendable close code still closes the origin's socket", async () => {
    const closed = new Map<string, PromiseWithResolvers<[number, string]>>();
    const origin = Bun.serve({
      port: 0,
      fetch: (req, server) =>
        server.upgrade(req, { data: new URL(req.url).pathname }) ? undefined : new Response(null, { status: 400 }),
      websocket: {
        data: "" as string,
        message: () => undefined,
        close: (ws, code, reason) => closed.get(ws.data)?.resolve([code, reason]),
      },
    });
    const closedWith = async (path: string, body: string) => {
      const closing = Promise.withResolvers<[number, string]>();
      closed.set(path, closing);
      const opened = Promise.withResolvers<void>();
      const stream = new TunnelWebsocketStream(
        { type: "open", streamId: path, kind: "websocket", hostname: "tunnel.test", path },
        {
          sendFrame: (frame: TunnelDataFromAgent) => {
            if (frame.type === "head") opened.resolve();
          },
          sendPayload: () => Promise.resolve(),
          closeSocket: () => undefined,
        },
        origin.url.origin,
      );
      void stream.run();
      await opened.promise;
      stream.push(closePayload(body));
      return await closing.promise;
    };
    try {
      expect(await closedWith("/gone", JSON.stringify({ code: 1006, reason: "" }))).toEqual([1001, ""]);
      expect(await closedWith("/app", JSON.stringify({ code: 4001, reason: "bye" }))).toEqual([4001, "bye"]);
      expect(await closedWith("/none", JSON.stringify({ code: 1005, reason: "" }))).toEqual([1005, ""]);
      expect(await closedWith("/empty", "")).toEqual([1005, ""]);
    } finally {
      await origin.stop(true);
    }
  });
});
