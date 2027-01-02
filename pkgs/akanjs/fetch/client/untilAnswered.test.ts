import "../../test/registerDom";
import { afterEach, beforeEach, describe, expect, jest, spyOn, test } from "bun:test";
import type { SerializedSignal } from "akanjs/signal";

import { FetchClient } from "./fetchClient";

const badge = { type: "query", args: [], returns: { refName: "String" }, timeout: 5_000 };
const signal = { refName: "line", slice: {}, endpoint: { badge, ack: { ...badge, type: "mutation" } } };
const quiet = { untilAnswered: true };

describe("a read a page makes by itself, sent until it is answered", () => {
  const network = spyOn(globalThis, "fetch");
  let client: FetchClient;
  let calls: FetchClient["handler"];
  let random = spyOn(Math, "random");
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
  beforeEach(() => {
    jest.useFakeTimers();
    client = new FetchClient("https://app.example.com", {}, { line: signal as unknown as SerializedSignal });
    calls = client.handler;
  });
  afterEach(async () => {
    //? A read never answered still hears the next test's events.
    client.http.abort();
    await settle();
    jest.useRealTimers();
    network.mockClear();
    random.mockRestore();
  });
  const drawing = (share: number) => {
    random = spyOn(Math, "random").mockImplementation(() => share);
  };
  const isHealth = (url: unknown) => String(url) === "https://app.example.com/_akan/app/health";
  const sentAt = async (ms: number) => {
    const startedAt = Date.now();
    const times: number[] = [];
    const answer = network.getMockImplementation() as unknown as (...args: unknown[]) => Promise<Response>;
    network.mockImplementation((async (...args: unknown[]) => {
      if (!isHealth(args[0])) times.push((Date.now() - startedAt) / 1000);
      return await answer(...args);
    }) as unknown as typeof fetch);
    const ended = (calls.badge(quiet) as Promise<unknown>).then(
      (value) => ({ value }),
      (error: { error?: string }) => ({ error: error.error }),
    );
    await settle();
    await pass(ms);
    return { times, ended: await Promise.race([ended, Promise.resolve("still asking")]) };
  };
  const takes = (ms: number) =>
    network.mockImplementation(
      ((url: string, { signal }: RequestInit) =>
        new Promise<Response>((resolve, reject) => {
          if (isHealth(url)) return resolve(new Response(null));
          const timer = setTimeout(() => resolve(Response.json("rows")), ms);
          signal?.addEventListener("abort", () => {
            clearTimeout(timer);
            reject(signal.reason);
          });
        })) as unknown as typeof fetch,
    );

  test("outlasts a line away for longer than the usual tries and the endpoint's own limit", async () => {
    answersAt(12, () => Response.json("3 new"));
    const read = calls.badge(quiet);
    await pass(900_000);
    expect(await read).toBe("3 new");
    expect(network).toHaveBeenCalledTimes(12);
  });

  test("asks a server it cannot reach ever more rarely, a minute apart in the end", async () => {
    drawing(0);
    answersAt(Number.POSITIVE_INFINITY, () => Response.json("never"));
    const { times, ended } = await sentAt(250_000);
    expect(times).toEqual([0, 1, 3, 7, 15, 31, 63, 103, 143, 183, 223]);
    expect(ended).toBe("still asking");
  });

  test("gives up an app that keeps answering too late after three tries, further apart each time", async () => {
    drawing(0);
    network.mockImplementation((async () =>
      Response.json(
        { error: "base.error.gatewayTimeout", code: "gatewayTimeout", statusCode: 504 },
        { status: 504 },
      )) as unknown as typeof fetch);
    const { times, ended } = await sentAt(600_000);
    expect(times).toEqual([0, 10, 30]);
    expect(ended).toEqual({ error: "base.error.gatewayTimeout" });
  });

  test("waits longer for each try of a slow answer, so one that takes most of a minute arrives", async () => {
    drawing(0);
    takes(50_000);
    const { times, ended } = await sentAt(200_000);
    expect(times).toEqual([0, 25, 75]);
    expect(ended).toEqual({ value: "rows" });

    takes(3_600_000);
    const never = await sentAt(600_000);
    expect(never.times).toEqual([0, 25, 75]);
    expect(never.ended).toEqual({ error: "base.error.gatewayTimeout" });
  });

  test("asks on without end where a line only loses its packets, and gives up a server that answers elsewhere", async () => {
    drawing(0);
    const up = { health: false, reads: false };
    network.mockImplementation(
      ((url: string, { signal }: RequestInit) =>
        new Promise<Response>((resolve, reject) => {
          signal?.addEventListener("abort", () => reject(signal.reason));
          if (isHealth(url) ? up.health : up.reads) resolve(isHealth(url) ? new Response(null) : Response.json("rows"));
        })) as unknown as typeof fetch,
    );
    const lost = await sentAt(400_000);
    expect(lost.ended).toBe("still asking");
    expect(lost.times).toEqual([0, 21, 43, 67, 95, 131, 183, 243, 303, 363]);

    const asked = lost.times.length;
    up.health = true;
    const slow = (calls.badge(quiet) as Promise<unknown>).catch((error: { error?: string }) => error.error);
    await pass(300_000);
    expect(await slow).toBe("base.error.gatewayTimeout");
    expect(lost.times).toHaveLength(asked + 3);
  });

  test("counts an answer that came too late apart from a server out of reach", async () => {
    drawing(0);
    network.mockImplementation((async () => {
      if (network.mock.calls.length % 2) throw new TypeError("Failed to fetch");
      return new Response("too slow", { status: 504 });
    }) as unknown as typeof fetch);
    const { ended } = await sentAt(600_000);
    expect(ended).toEqual({ error: "base.error.gatewayTimeout" });
    expect(network).toHaveBeenCalledTimes(6);
  });

  test("does not come back in step with the other tabs a restarting server told the same wait", async () => {
    const backAt: number[] = [];
    for (const share of [0, 0.5, 1]) {
      drawing(share);
      network.mockClear();
      network.mockImplementation((async () =>
        network.mock.calls.length > 1
          ? Response.json("up")
          : Response.json(
              { error: "Service Unavailable", code: "databaseLocked", statusCode: 503 },
              { status: 503, headers: { "retry-after": "5" } },
            )) as unknown as typeof fetch);
      const { times } = await sentAt(20_000);
      backAt.push(times[1] ?? 0);
      random.mockRestore();
    }
    expect(Math.min(...backAt)).toBeGreaterThanOrEqual(5);
    expect(new Set(backAt).size).toBe(3);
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

  test("looks often again once the line is said to be back, which may be too early", async () => {
    drawing(0);
    answersAt(Number.POSITIVE_INFINITY, () => Response.json("never"));
    await sentAt(100_000);
    network.mockClear();
    window.dispatchEvent(new Event("online"));
    await pass(3_500);
    expect(network).toHaveBeenCalledTimes(3);
  });

  test("keeps the wait a limiting server named", async () => {
    network.mockImplementation((async () =>
      network.mock.calls.length > 1
        ? Response.json("in")
        : new Response("slow down", { status: 429, headers: { "retry-after": "20" } })) as unknown as typeof fetch);
    const read = calls.badge(quiet);
    await settle();
    window.dispatchEvent(new Event("online"));
    await pass(19_500);
    expect(network).toHaveBeenCalledTimes(1);
    await pass(10_500);
    expect(await read).toBe("in");
  });

  test("hands the wait a limiting server named to a caller that waits by itself", async () => {
    answersAt(1, () =>
      Response.json({ error: "base.error.tooManyRequests", statusCode: 429, data: { seconds: 7 } }, { status: 429 }),
    );
    const read = calls.badge({ ...quiet, retry: { whenLimited: false } }) as Promise<unknown>;
    expect(await read.catch((error: unknown) => error)).toMatchObject({
      error: "base.error.tooManyRequests",
      data: { seconds: 7 },
    });
    await pass(20_000);
    expect(network).toHaveBeenCalledTimes(1);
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

  test("is no policy of a write", async () => {
    answersAt(Number.POSITIVE_INFINITY, () => Response.json("never"));
    await expect(calls.ack(quiet)).rejects.toMatchObject({ error: "base.error.serverUnreachable" });
    expect(network).toHaveBeenCalledTimes(1);
  });
});
