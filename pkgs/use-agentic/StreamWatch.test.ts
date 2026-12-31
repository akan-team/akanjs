import { afterEach, beforeEach, describe, expect, jest, setSystemTime, test } from "bun:test";
import { httpRunner } from "./httpRunner";
import type { RunnerEvent } from "./types";

const comment = ":\r\n";
const hello = 'data: {"type":"text","delta":"x"}\n\n';
const ended = 'data: {"type":"done","stop":"end"}\n\n';
const lost = { type: "error", message: "The turn stream went silent.", code: "connectionLost" };

/** A turn whose stream the test writes, and what has come of it. */
const turn = async () => {
  let line: ReadableStreamDefaultController<Uint8Array> | undefined;
  let isReleased = false;
  const stream = new ReadableStream<Uint8Array>({
    start: (controller) => {
      line = controller;
    },
    cancel: () => {
      isReleased = true;
    },
  });
  const fetcher = (async () =>
    new Response(stream, { headers: { "content-type": "text/event-stream" } })) as unknown as typeof fetch;
  const events: RunnerEvent[] = [];
  const { signal } = new AbortController();
  const read = async () => {
    for await (const event of httpRunner({ url: "/x", fetcher }).run({ messages: [], tools: [], context: [], signal }))
      events.push(event);
  };
  void read();
  const pass = (seconds: number) => jest.advanceTimersByTimeAsync(seconds * 1_000);
  await pass(0);
  const send = async (text: string) => {
    line?.enqueue(new TextEncoder().encode(text));
    await pass(0);
  };
  return { events, pass, send, isReleased: () => isReleased };
};

describe("a turn's stream that goes silent without closing", () => {
  beforeEach(() => void jest.useFakeTimers());
  afterEach(() => void jest.useRealTimers());

  test("is a lost line after three of its own comments were missed, and is let go", async () => {
    const { events, pass, send, isReleased } = await turn();
    await send(hello);
    await pass(15);
    await send(comment);
    await pass(15);
    await send(comment);
    await pass(44);
    expect(events).toHaveLength(1);
    await pass(2);
    expect(events).toEqual([{ type: "text", delta: "x" }, lost] as RunnerEvent[]);
    expect(isReleased()).toBe(true);
  });

  test("lasts as long as its comments come, however long the model thinks", async () => {
    const { events, pass, send } = await turn();
    for (let minute = 0; minute < 40; minute += 1) {
      await pass(15);
      await send(comment);
    }
    await send(ended);
    expect(events).toEqual([{ type: "done", stop: "end" }]);
  });

  test("is waited for when it sends no comment, or one as it opens and none after", async () => {
    for (const opening of [hello, `: connected\n\n${hello}`]) {
      const { events, pass, send } = await turn();
      await send(opening);
      await pass(600);
      await send(ended);
      expect(events).toEqual([
        { type: "text", delta: "x" },
        { type: "done", stop: "end" },
      ]);
    }
  });

  test("is held to its own pace where that is slower than ours", async () => {
    const { events, pass, send } = await turn();
    await pass(40);
    await send(comment);
    await pass(119);
    expect(events).toEqual([]);
    await pass(2);
    expect(events).toEqual([lost] as RunnerEvent[]);
  });

  test("a colon that a chunk happens to start with is no comment", async () => {
    const { events, pass, send } = await turn();
    await pass(15);
    await send("data");
    await send(`:${hello.slice(5)}`);
    await pass(600);
    await send(ended);
    expect(events).toHaveLength(2);
  });

  test("a page that wakes just after its timer was due hears first what the line had sent", async () => {
    const { events, pass, send } = await turn();
    await pass(15);
    await send(comment);
    setSystemTime(Date.now() + 2_000);
    await pass(45);
    await send(comment + hello);
    await pass(30);
    await send(ended);
    expect(events).toEqual([
      { type: "text", delta: "x" },
      { type: "done", stop: "end" },
    ]);
  });

  test("is waited for where something on the way lets its comments through only with an answer", async () => {
    const { events, pass, send } = await turn();
    await pass(16);
    await send(comment + hello);
    await pass(100);
    await send(comment.repeat(6) + hello + ended);
    expect(events).toHaveLength(3);
    expect(events.at(-1)).toEqual({ type: "done", stop: "end" });
  });

  test("a page that slept waits once more, as what the line sent may come after its timer", async () => {
    const { events, pass, send } = await turn();
    await pass(15);
    await send(comment);
    setSystemTime(Date.now() + 3_600_000);
    await pass(46);
    expect(events).toEqual([]);
    await send(hello);
    expect(events).toHaveLength(1);
    await pass(46);
    expect(events.at(-1)).toEqual(lost as RunnerEvent);
  });
});
