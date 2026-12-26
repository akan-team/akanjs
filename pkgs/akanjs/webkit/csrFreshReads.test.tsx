import "../test/registerDom";
import { afterEach, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import type { SerializedSignal } from "akanjs/signal";
import { act } from "react";
import { type CsrFrame, csrFrameOf } from "./csrFrame.fixture";

let { client, drawnWithin, elapse, mountFrame } = {} as CsrFrame;
let FetchClient: typeof import("akanjs/fetch").FetchClient;
const loadFrame = csrFrameOf((frame) => {
  ({ client, drawnWithin, elapse, mountFrame } = frame);
});
beforeAll(async () => {
  await loadFrame();
  ({ FetchClient } = await import("akanjs/fetch"));
});

const returns = { refName: "String" };
const signal: SerializedSignal = {
  endpoint: {
    getRoom: { type: "query", path: "/room", args: [], returns },
    getNews: { type: "query", path: "/news", args: [], returns },
  },
} as never;

const originalFetch = globalThis.fetch;
let sent: { path: string; answer: (value: unknown, status?: number) => void }[] = [];
beforeEach(() => {
  sent = [];
  globalThis.fetch = ((url: string) =>
    new Promise((resolve) => {
      sent.push({
        path: new URL(url).pathname,
        answer: (value, status = 200) => resolve(Response.json(value, { status })),
      });
    })) as typeof globalThis.fetch;
});
afterEach(() => {
  globalThis.fetch = originalFetch;
});

const answer = async (path: string, value: unknown, status?: number) => {
  const at = sent.findLastIndex((request) => request.path.endsWith(path));
  await act(async () => sent[at]?.answer(value, status));
  await elapse(50);
};
const asked = (path: string) => sent.filter((request) => request.path.endsWith(path)).length;

/** A page over two reads, each asked as often as a component of the page would. */
const openRoom = async () => {
  const { handler } = new FetchClient("https://api.example", {}, { service: signal });
  const ask = (key: string) => handler[key]() as Promise<string>;
  const frame = mountFrame("/en/room", [
    {
      segment: "room",
      draw: async () => {
        const [room, news] = await Promise.all([ask("getRoom"), ask("getNews"), ask("getNews")]);
        return <main>{`${room} ${news}`}</main>;
      },
    },
  ]);
  await drawnWithin(100);
  return frame;
};

describe("a read asked for anew while the one before it hangs", () => {
  test("the retry of a page that failed sends its own, and draws with its answer", async () => {
    const frame = await openRoom();
    expect([asked("/room"), asked("/news")]).toEqual([1, 1]);
    await answer("/room", { message: "nope" }, 400);
    const retry = frame.container.querySelector<HTMLButtonElement>('[role="alert"] button');
    expect(retry).not.toBeNull();

    await act(async () => retry?.click());
    await elapse(50);
    expect([asked("/room"), asked("/news")]).toEqual([2, 2]);
    await answer("/room", "room");
    await answer("/news", "news");
    expect(frame.text()).toBe("room news");
  });

  test("a refresh sends its own, and the reads of one refresh share theirs", async () => {
    const frame = await openRoom();
    await answer("/room", "room");
    await act(async () => void client.router.refresh());
    await elapse(50);
    expect([asked("/room"), asked("/news")]).toEqual([2, 2]);
    await answer("/room", "room");
    await answer("/news", "news");
    expect(frame.text()).toBe("room news");
  });
});
