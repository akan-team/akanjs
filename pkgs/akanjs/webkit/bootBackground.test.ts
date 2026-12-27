import { afterEach, beforeEach, describe, expect, mock, test } from "bun:test";
import type { BackgroundTask } from "@akanjs/native/plugins/background";
import { resetEnvCache } from "akanjs/base";
import type { BackgroundHandlers } from "../client/background";
import { registerClientRuntime } from "../client/clientRuntime";
import { getAccount, getAuthToken } from "../client/cookie";
import { configureTestEnv } from "../test/testBaseEnv";

configureTestEnv("board");

const tokenOf = (appName: string) =>
  `header.${Buffer.from(JSON.stringify({ appName, environment: "testing", self: { id: "ann" } })).toString("base64url")}.signature`;
const token = tokenOf("board");

const tasks: BackgroundTask[] = [];
const done: { id: string; outcome: string }[] = [];
const auth: unknown[] = [];
const stored: string[] = [];
const reported: unknown[] = [];
let readToken = async () => token;
const client = { fetch: { setJwt: (jwt: string) => auth.push(jwt) } } as never;
const runtime = (globalThis as unknown as Record<symbol, { runtime: unknown; scope: unknown }>)[
  Symbol.for("akanjs.client.runtime")
];
const forgetClient = () => Object.assign(runtime ?? {}, { runtime: null, scope: null, waitingJwt: undefined });
const { reportError: realReportError, window: realWindow } = globalThis;
const openIn = (window: unknown) => {
  Object.defineProperty(globalThis, "window", { value: window, configurable: true });
  resetEnvCache();
};

beforeEach(() => {
  mock.module("@akanjs/native/plugins/background", () => ({
    background: {
      task: async () => ({ task: tasks.shift() }),
      done: async (args: { id: string; outcome: string }) => void done.push(args),
    },
  }));
  mock.module("../client/storage", () => ({
    secretStorage: {
      getItem: async () => await readToken(),
      setItem: async (key: string) => void stored.push(key),
      removeItem: async (key: string) => void stored.push(key),
    },
  }));
  registerClientRuntime(client);
  globalThis.reportError = (error) => void reported.push(error);
});

afterEach(() => {
  for (const list of [tasks, done, auth, stored, reported]) list.length = 0;
  forgetClient();
  globalThis.reportError = realReportError;
  openIn(realWindow);
  readToken = async () => token;
});

const boot = async (handlers: BackgroundHandlers) => (await import("./bootBackground")).bootBackground(handlers);
const push = (id: string, limit = 25_000): BackgroundTask => ({ id, kind: "push", data: { data: { id } }, limit });

describe("bootBackground", () => {
  test("signs in, then gives each event to its handler and says what came of it", async () => {
    tasks.push(push("a"), push("b"), push("c"), { ...push("d"), kind: "transfer" });
    const seen: unknown[] = [];
    await boot({
      push: async ({ data }) => {
        seen.push(data.id, auth.length);
        if (data.id === "c") throw new Error("offline");
        return data.id === "a";
      },
    });
    expect(auth).toEqual([token]);
    expect(stored).toEqual([]);
    expect(seen).toEqual(["a", 1, "b", 1, "c", 1]);
    expect(done).toEqual([
      { id: "a", outcome: "new" },
      { id: "b", outcome: "none" },
      { id: "c", outcome: "failed" },
      { id: "d", outcome: "failed" },
    ]);
    expect(reported).toEqual([new Error("offline")]);
  });

  test("a device's values come to its handler as bytes, as they do to a page", async () => {
    const [service, characteristic] = ["180d", "2a37"].map((name) => `0000${name}-0000-1000-8000-00805f9b34fb`);
    const values = [{ service, characteristic, value: "AEg=", at: 1 }];
    const data = { id: "strap", name: null, connected: true, values, lost: 0 };
    tasks.push({ id: "a", kind: "device", data, limit: 25_000 });
    const seen: unknown[] = [];
    await boot({
      device: ({ connected, values: [first] }) =>
        void seen.push(connected, first?.service, first?.characteristic, first?.value.getUint8(1)),
    });
    expect(seen).toEqual([true, "180d", "2a37", 72]);
    expect(done).toEqual([{ id: "a", outcome: "new" }]);
  });

  test("runs a schedule by its name", async () => {
    const hourly: BackgroundTask = { id: "a", kind: "schedule", name: "news", data: {}, limit: 25_000 };
    tasks.push(hourly, { ...hourly, id: "b", name: "gone" });
    const seen: boolean[] = [];
    await boot({ schedule: { news: { every: "1h", run: ({ signal }) => void seen.push(signal.aborted) } } });
    expect(seen).toEqual([false]);
    expect(done).toEqual([
      { id: "a", outcome: "new" },
      { id: "b", outcome: "failed" },
    ]);
  });

  test("signed in, runs handlers that bring no client and tells them who it is", async () => {
    forgetClient();
    openIn({ location: new URL("http://localhost/") });
    tasks.push(push("a"));
    const seen: unknown[] = [];
    await boot({ push: () => void seen.push(getAuthToken(), getAccount<{ self: unknown }>().self) });
    expect(seen).toEqual([token, { id: "ann" }]);
    expect(done).toEqual([{ id: "a", outcome: "new" }]);
    expect(auth).toEqual([]);
  });

  test("signs in the client a handler imports by itself", async () => {
    forgetClient();
    tasks.push(push("a"));
    await boot({
      push: () => {
        registerClientRuntime(client);
        expect(auth).toEqual([token]);
      },
    });
    expect(done).toEqual([{ id: "a", outcome: "new" }]);
  });

  test("handles what comes after a sign-in on the screen as that person", async () => {
    readToken = async () => "";
    tasks.push(push("a"), push("b"));
    const seen: unknown[] = [];
    await boot({
      push: () => {
        seen.push([...auth]);
        readToken = async () => token;
      },
    });
    expect(seen).toEqual([[], [token]]);
  });

  test("leaves out the token of another app", async () => {
    readToken = async () => tokenOf("neighbour");
    tasks.push(push("a"));
    await boot({ push: () => undefined });
    expect([auth, done]).toEqual([[], [{ id: "a", outcome: "new" }]]);
  });

  test("works signed out when the key chain cannot be read", async () => {
    tasks.push(push("a"));
    readToken = async () => {
      throw new Error("locked");
    };
    await boot({ push: () => undefined });
    expect(auth).toEqual([]);
    expect(done).toEqual([{ id: "a", outcome: "new" }]);
    expect(reported).toEqual([new Error("locked")]);
  });

  test("aborts before the shell takes the page away", async () => {
    tasks.push(push("a", 5_010));
    let isAborted = false;
    await boot({
      push: async (_, { signal }) => {
        await new Promise((resolve) => signal.addEventListener("abort", resolve, { once: true }));
        isAborted = signal.aborted;
      },
    });
    expect(isAborted).toBe(true);
    expect(done).toEqual([{ id: "a", outcome: "new" }]);
  });
});
