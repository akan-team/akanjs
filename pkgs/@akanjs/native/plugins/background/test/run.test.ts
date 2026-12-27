import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { installMockHost, type MockHost } from "../../../packages/core/src/testing.ts";
import { background } from "../src/index.ts";

const ran = { outcome: "new", ms: 12 } as const;
const told: unknown[] = [];
let host: MockHost;

beforeEach(() => {
  told.length = 0;
  const run = (args: unknown) => {
    told.push(args);
    return ran;
  };
  host = installMockHost({ platform: "android", plugins: { background: { methods: { run } } } });
});
afterEach(() => host.uninstall());

describe("background.run", () => {
  test("takes a kind and a name or an event, as the call of akanjs/client does", async () => {
    expect(await background.run("schedule", "readAhead")).toEqual(ran);
    await background.run("push", { data: { kind: "chat" } });
    await background.run("transfer");
    expect(told).toEqual([
      { kind: "schedule", name: "readAhead" },
      { kind: "push", data: { data: { kind: "chat" } } },
      { kind: "transfer" },
    ]);
  });

  test("goes on taking one object", async () => {
    expect(await background.run({ kind: "schedule", name: "readAhead" })).toEqual(ran);
    await background.run({ kind: "push", data: { data: { kind: "chat" } } });
    expect(told).toEqual([
      { kind: "schedule", name: "readAhead" },
      { kind: "push", data: { data: { kind: "chat" } } },
    ]);
  });

  test("ends either with a signal", async () => {
    const { signal } = new AbortController();
    const over = AbortSignal.abort();
    expect(await background.run("schedule", "readAhead", { signal })).toEqual(ran);
    await expect(background.run("schedule", "readAhead", { signal: over })).rejects.toMatchObject({
      code: "CANCELLED",
    });
    await expect(background.run({ kind: "transfer" }, { signal: over })).rejects.toMatchObject({ code: "CANCELLED" });
  });

  test("shows the right call to anybody who makes another, and asks the host nothing", async () => {
    const run = background.run as (...args: unknown[]) => Promise<unknown>;
    const wrong = [
      [],
      [null],
      ["schedule"],
      [{ kind: "schedule" }],
      ["schedule", { name: "readAhead" }],
      ["push", "chat"],
    ];
    for (const args of [...wrong, ["push", 3], [{ name: "readAhead" }], [""]])
      await expect(run(...args)).rejects.toMatchObject({
        code: "INVALID_ARGS",
        message: expect.stringContaining('background.run("schedule", "readAhead")'),
      });
    expect(told).toEqual([]);
  });
});
