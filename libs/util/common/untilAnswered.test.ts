import { afterEach, describe, expect, spyOn, test } from "bun:test";
import { HttpClient } from "akanjs/fetch";

import { untilAnswered } from "./untilAnswered";

const quick = { ...untilAnswered, retry: { ...untilAnswered.retry, min: 1, max: 1, jitter: 0, tryTimeout: 20 } };

describe("untilAnswered", () => {
  const network = spyOn(globalThis, "fetch");
  afterEach(() => void network.mockReset());
  const answersAt = (answeredAt: number, answer: () => Response) =>
    network.mockImplementation((async () => {
      if (network.mock.calls.length < answeredAt) throw new TypeError("Failed to fetch");
      return answer();
    }) as unknown as typeof fetch);

  test("outlasts a network that is away for longer than the usual tries", async () => {
    answersAt(30, () => Response.json("here"));
    const client = new HttpClient("https://app.example.com");
    expect(await client.get<string>("/plan", quick)).toBe("here");
    expect(network).toHaveBeenCalledTimes(30);

    network.mockClear();
    await expect(client.get("/plan", { retry: { min: 1, max: 1, jitter: 0 } })).rejects.toBeTruthy();
    expect(network).toHaveBeenCalledTimes(4);
  });

  test("does not wait its hour for one request that hangs", async () => {
    network.mockImplementation((async (_url: string, init?: RequestInit) => {
      if (network.mock.calls.length > 2) return Response.json("here");
      return await new Promise((_resolve, reject) => {
        init?.signal?.addEventListener("abort", () => reject((init.signal as AbortSignal).reason));
      });
    }) as unknown as typeof fetch);
    expect(await new HttpClient("https://app.example.com").get<string>("/plan", quick)).toBe("here");
    expect(network).toHaveBeenCalledTimes(3);
    expect(untilAnswered.retry.tryTimeout).toBeLessThan(untilAnswered.timeout / 100);
  });

  test("takes a refusal for an answer", async () => {
    answersAt(1, () => Response.json({ message: "no" }, { status: 403 }));
    await expect(new HttpClient("https://app.example.com").get("/plan", quick)).rejects.toBeTruthy();
    expect(network).toHaveBeenCalledTimes(1);
  });

  test("waits seconds, not minutes, between two tries", () => {
    const offline = Object.assign(new Error("offline"), { error: "base.error.serverUnreachable" });
    const waits = [1, 5, 500].map((attempt) => HttpClient.retryWait(offline, attempt, untilAnswered.retry));
    for (const wait of waits) expect(wait ?? Number.POSITIVE_INFINITY).toBeLessThanOrEqual(8_000 * 1.5);
  });
});
