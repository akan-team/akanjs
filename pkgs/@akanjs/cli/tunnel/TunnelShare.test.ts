import { afterEach, describe, expect, spyOn, test } from "bun:test";
import { CloudApi, GlobalConfig } from "@akanjs/devkit/cloud";
import type { App } from "@akanjs/devkit/command";
import { createFakeExecutor } from "@akanjs/devkit/test/testHelpers";
import { Logger } from "akanjs/common";
import { tunnelCloseCode, tunnelWireContract } from "akanjs/server/tunnel";
import { TunnelRunner } from "./tunnel.runner";

const restores: (() => void)[] = [];
afterEach(() => {
  for (const restore of restores.splice(0)) restore();
});

const url = "https://shop.tunnel.example";

const shareThrough = (end: (ws: Bun.ServerWebSocket<unknown>) => void) => {
  const gateway = Bun.serve({
    port: 0,
    fetch: (request, server) => (server.upgrade(request) ? undefined : new Response("no", { status: 400 })),
    websocket: {
      message: (ws, message) => {
        if (tunnelWireContract.parseFrame(String(message))?.type !== "hello") return;
        const ready = { type: "ready", version: tunnelWireContract.version, sessionId: "s", hostnames: ["shop"] };
        ws.send(JSON.stringify({ ...ready, urls: [url], idle: 0, maxSockets: 1, heartbeatMs: 60_000 }));
        setTimeout(() => end(ws), 50);
      },
    },
  });
  const revoked: string[] = [];
  const api = {
    requestTunnel: async () => ({
      ...{ gatewayUrl: `ws://localhost:${gateway.port}`, token: "t", hostname: "shop", url, code: "code-1" },
    }),
    revokeTunnel: async (code: string) => void revoked.push(code),
  } as unknown as CloudApi;
  const mocks = [
    spyOn(CloudApi, "fromHost").mockResolvedValue(api),
    spyOn(GlobalConfig, "hostFor").mockResolvedValue("https://cloud.example"),
    spyOn(Logger, "rawLog").mockImplementation(() => undefined),
    spyOn(process, "on").mockImplementation(() => process),
  ];
  restores.push(() => void gateway.stop(true), ...mocks.map((mock) => () => mock.mockRestore()));
  const app = createFakeExecutor("shop", { getDevPort: async () => 9 }) as unknown as App;
  return { revoked, sharing: new TunnelRunner().share(app, { workspace: app.workspace }) };
};

describe("akan tunnel", () => {
  test.each([
    ["taken over", (ws: Bun.ServerWebSocket<unknown>) => ws.close(tunnelCloseCode.superseded, "taken over")],
    ["expired", (ws: Bun.ServerWebSocket<unknown>) => ws.send(JSON.stringify({ type: "bye", reason: "expired" }))],
  ] as const)("ends with the reason when the gateway ends its share: %s", async (reason, end) => {
    const { sharing, revoked } = shareThrough(end);

    const error = await sharing.then(
      () => null,
      (thrown: { message: string; exitCode: number }) => thrown,
    );

    expect(error?.exitCode).toBe(1);
    expect(error?.message).toContain(reason);
    expect(error?.message).toContain(`${url} no longer reaches shop`);
    expect(revoked).toEqual([]);
  });
});
