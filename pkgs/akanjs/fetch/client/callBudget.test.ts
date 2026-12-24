import { afterEach, beforeEach, describe, expect, jest, spyOn, test } from "bun:test";
import type { SerializedSignal } from "akanjs/signal";

import { requestStorage } from "../requestStorage";
import { FetchClient } from "./fetchClient";

const badge = { type: "query", args: [], returns: { refName: "String" } };
const signal = { refName: "line", slice: {}, endpoint: { badge } } as unknown as SerializedSignal;
const unreachable = { error: "base.error.serverUnreachable" };

describe("untilAnswered outside a page", () => {
  const network = spyOn(globalThis, "fetch");
  let client: FetchClient;
  const triesOf = async (option: object) => {
    network.mockClear();
    const ended = (client.handler.badge(option) as Promise<unknown>).catch((error: unknown) => error);
    for (let gone = 0; gone < 60_000; gone += 500) {
      for (let turn = 0; turn < 30; turn++) await Promise.resolve();
      jest.advanceTimersByTime(500);
    }
    expect(await ended).toMatchObject(unreachable);
    return network.mock.calls.length;
  };
  beforeEach(() => {
    jest.useFakeTimers();
    network.mockImplementation((async () => {
      throw new TypeError("Failed to fetch");
    }) as unknown as typeof fetch);
    client = new FetchClient("https://app.example.com", {}, { line: signal });
  });
  afterEach(() => void jest.useRealTimers());

  test("ends within the call's own time after six tries, where an ordinary read has one", async () => {
    expect(typeof window).toBe("undefined");
    expect(await triesOf({})).toBe(1);
    expect(await triesOf({ untilAnswered: true })).toBe(6);
    expect(await triesOf({ untilAnswered: true, timeout: 1_000 })).toBeLessThan(6);
  });

  test("takes the tries its caller or its client names", async () => {
    expect(await triesOf({ untilAnswered: true, retry: { attempts: 2 } })).toBe(2);
    expect(await triesOf({ untilAnswered: true, retry: false })).toBe(1);
    client.http.setRetry({ attempts: 3 });
    expect(await triesOf({ untilAnswered: true })).toBe(3);
  });

  test("asks once in a render, whose visitor waits", async () => {
    const request = new Request("https://app.example.com/");
    expect(await requestStorage?.run(request, () => triesOf({ untilAnswered: true }))).toBe(1);
  });
});
