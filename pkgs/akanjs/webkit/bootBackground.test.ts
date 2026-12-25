import { afterEach, beforeEach, describe, expect, mock, test } from "bun:test";
import type { BackgroundTask } from "@akanjs/native/plugins/background";
import type { BackgroundHandlers } from "../client/background";

const tasks: BackgroundTask[] = [];
const done: { id: string; outcome: string }[] = [];
const auth: unknown[] = [];
const reported: unknown[] = [];
let readToken = async () => "token";
const realReportError = globalThis.reportError;

beforeEach(() => {
  mock.module("@akanjs/native/plugins/background", () => ({
    background: {
      task: async () => ({ task: tasks.shift() }),
      done: async (args: { id: string; outcome: string }) => void done.push(args),
    },
  }));
  mock.module("../client/cookie", () => ({
    getStoredAuthToken: async () => await readToken(),
    initAuth: (option: unknown) => auth.push(option),
  }));
  globalThis.reportError = (error) => void reported.push(error);
});

afterEach(() => {
  for (const list of [tasks, done, auth, reported]) list.length = 0;
  globalThis.reportError = realReportError;
  readToken = async () => "token";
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
    expect(auth).toEqual([{ jwt: "token" }]);
    expect(seen).toEqual(["a", 1, "b", 1, "c", 1]);
    expect(done).toEqual([
      { id: "a", outcome: "new" },
      { id: "b", outcome: "none" },
      { id: "c", outcome: "failed" },
      { id: "d", outcome: "failed" },
    ]);
    expect(reported).toEqual([new Error("offline")]);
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

  test("works signed out when the key chain cannot be read", async () => {
    tasks.push(push("a"));
    readToken = async () => {
      throw new Error("locked");
    };
    await boot({ push: () => undefined });
    expect(auth).toEqual([{}]);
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
