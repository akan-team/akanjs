import { describe, expect, test } from "bun:test";
import { pass, useFakeClock } from "../test/fakeClock.fixture";
import { EventStream } from "./eventStream";
import { sleep } from "./sleep";

useFakeClock();

const day = 24 * 60 * 60 * 1000;

describe("a wait longer than the 24.8 days a timer holds", () => {
  test("sleep lasts as long as it was asked to", async () => {
    let isOver = false;
    const slept = sleep(30 * day).then((result) => {
      isOver = true;
      return result;
    });
    await pass(30 * day - 1);
    expect(isOver).toBe(false);
    await pass(1);
    expect(await slept).toBe(true);
  });

  test("a keep-alive turned off with `Infinity` sends nothing", async () => {
    const stream = new EventStream(() => undefined, { keepAliveMs: Number.POSITIVE_INFINITY });
    const reader = stream.response().body?.getReader();
    let chunks = 0;
    void reader?.read().then(() => (chunks += 1));
    await pass(60_000);
    expect(chunks).toBe(0);
    await reader?.cancel();
  });
});
