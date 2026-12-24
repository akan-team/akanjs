import "../../test/registerDom";
import { afterEach, beforeEach, describe, expect, jest, spyOn, test } from "bun:test";
import type { SerializedSignal } from "akanjs/signal";

import { FetchClient } from "./fetchClient";

const badge = { type: "query", args: [], returns: { refName: "String" }, timeout: 5_000 };
const signal = { refName: "line", slice: {}, endpoint: { badge, ack: { ...badge, type: "mutation" } } };
const quiet = { untilAnswered: true };

describe("a read a page makes by itself, sent until it is answered", () => {
  const network = spyOn(globalThis, "fetch");
  const client = new FetchClient("https://app.example.com", {}, { line: signal as unknown as SerializedSignal });
  const calls = client.handler;
  const settle = async () => {
    for (let turn = 0; turn < 30; turn++) await Promise.resolve();
  };
  const pass = async (ms: number) => {
    for (let gone = 0; gone < ms; gone += 500) {
      jest.advanceTimersByTime(500);
      await settle();
    }
  };
  const answersAt = (answeredAt: number, answer: () => Response) =>
    network.mockImplementation((async () => {
      if (network.mock.calls.length < answeredAt) throw new TypeError("Failed to fetch");
      return answer();
    }) as unknown as typeof fetch);
  beforeEach(() => void jest.useFakeTimers());
  afterEach(() => {
    jest.useRealTimers();
    network.mockClear();
  });

  test("outlasts a line away for longer than the usual tries and the endpoint's own limit", async () => {
    answersAt(30, () => Response.json("3 new"));
    const read = calls.badge(quiet);
    await pass(240_000);
    expect(await read).toBe("3 new");
    expect(network).toHaveBeenCalledTimes(30);
  });

  test("asks at once when the line is back or the tab is shown again", async () => {
    for (const comeBack of [
      () => window.dispatchEvent(new Event("online")),
      () => document.dispatchEvent(new Event("visibilitychange")),
    ]) {
      network.mockClear();
      answersAt(2, () => Response.json("back"));
      const read = calls.badge(quiet);
      await settle();
      expect(network).toHaveBeenCalledTimes(1);
      comeBack();
      expect(await read).toBe("back");
    }
  });

  test("keeps the wait a limiting server named", async () => {
    network.mockImplementation((async () =>
      network.mock.calls.length > 1
        ? Response.json("in")
        : new Response("slow down", { status: 429, headers: { "retry-after": "20" } })) as unknown as typeof fetch);
    const read = calls.badge(quiet);
    await settle();
    window.dispatchEvent(new Event("online"));
    await pass(15_000);
    expect(network).toHaveBeenCalledTimes(1);
    await pass(10_000);
    expect(await read).toBe("in");
  });

  test("takes a refusal for an answer, and ends with its signal", async () => {
    answersAt(1, () => Response.json({ error: "line.error.notMember", statusCode: 403 }, { status: 403 }));
    await expect(calls.badge(quiet)).rejects.toMatchObject({ error: "line.error.notMember" });
    expect(network).toHaveBeenCalledTimes(1);

    answersAt(Number.POSITIVE_INFINITY, () => Response.json("never"));
    const left = new AbortController();
    const read = calls.badge({ ...quiet, signal: left.signal });
    await settle();
    left.abort(new Error("left"));
    await expect(read).rejects.toThrow("left");
    network.mockClear();
    await pass(60_000);
    expect(network).not.toHaveBeenCalled();
  });

  test("is no policy of a write, nor of a server that renders", async () => {
    answersAt(Number.POSITIVE_INFINITY, () => Response.json("never"));
    await expect(calls.ack(quiet)).rejects.toMatchObject({ error: "base.error.serverUnreachable" });
    expect(network).toHaveBeenCalledTimes(1);

    const { window: page } = globalThis;
    Reflect.deleteProperty(globalThis, "window");
    try {
      await expect(calls.badge(quiet)).rejects.toMatchObject({ error: "base.error.serverUnreachable" });
    } finally {
      Object.assign(globalThis, { window: page });
    }
    expect(network).toHaveBeenCalledTimes(2);
  });
});
