import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { installMockHost, type MockHost } from "@akanjs/native/core/testing";
import { background as plugin } from "@akanjs/native/plugins/background";
import { background } from "./background";

const told: unknown[] = [];
let host: MockHost;

beforeEach(() => {
  told.length = 0;
  const run = (args: unknown) => {
    told.push(args);
    return { outcome: "new", ms: 12 };
  };
  host = installMockHost({ platform: "ios", plugins: { background: { methods: { run } } } });
});
afterEach(() => host.uninstall());

describe("background.run", () => {
  test("is one call, wherever it is imported from", async () => {
    for (const { run } of [background, plugin]) {
      await run("schedule", "readAhead");
      await run("push", { data: { kind: "chat" } });
    }
    expect(told.slice(0, 2)).toEqual([
      { kind: "schedule", name: "readAhead" },
      { kind: "push", data: { data: { kind: "chat" } } },
    ]);
    expect(told.slice(2)).toEqual(told.slice(0, 2));
  });

  test("tells a device's bytes as text", async () => {
    const values = [
      { service: "180d", characteristic: "2a37", value: new DataView(new Uint8Array([6]).buffer), at: 1 },
    ];
    await background.run("device", { id: "a", name: null, type: "values", values } as never);
    expect(told).toMatchObject([{ kind: "device", data: { id: "a", values: [{ value: "Bg==" }] } }]);
  });

  test("shows the right call to anybody who makes another", async () => {
    const run = background.run as (...args: unknown[]) => Promise<unknown>;
    for (const args of [["schedule"], ["push", "chat"], ["device", "scale"], []])
      await expect(run(...args)).rejects.toMatchObject({
        code: "INVALID_ARGS",
        message: expect.stringContaining('background.run("schedule", "readAhead")'),
      });
    expect(told).toEqual([]);
  });
});
