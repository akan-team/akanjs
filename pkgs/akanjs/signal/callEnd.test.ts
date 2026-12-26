import { afterAll, beforeAll, expect, test } from "bun:test";
import { getApiPrefix } from "akanjs/base";
import { Public } from "akanjs/signal";
import { CallEnd } from "../service/callEnd";
import { until } from "../test/until";
import { wireServerOf } from "./wireServer.fixture";

interface Heard {
  begun: boolean;
  signal?: AbortSignal;
  endedAfterMs?: number;
}
const heard: Record<string, Heard> = {};

/** Notes when the call it works for has ended, and works on past that. */
const work = async (name: string, ms: number) => {
  const since = performance.now();
  const call: Heard = { begun: true, signal: CallEnd.signal() };
  heard[name] = call;
  call.signal?.addEventListener("abort", () => {
    call.endedAfterMs = performance.now() - since;
  });
  await Bun.sleep(ms);
  return name;
};

const { server, open } = wireServerOf("testCallEnd", {
  endpoints: ({ query, mutation }) => ({
    bounded: query(String, { guards: [Public], timeout: 50 }).exec(async () => await work("bounded", 300)),
    prompt: query(String, { guards: [Public], timeout: 5_000 }).exec(async () => await work("prompt", 1)),
    left: query(String, { guards: [Public] }).exec(async () => await work("left", 600)),
    leftBounded: query(String, { guards: [Public], timeout: 5_000 }).exec(async () => await work("leftBounded", 600)),
    leftWriting: mutation(String, { guards: [Public] })
      .body("text", String)
      .exec(async () => await work("leftWriting", 600)),
  }),
});

beforeAll(async () => await server.init());
afterAll(async () => await server.terminate());

test("a call ends for its work at the deadline, while the work goes on", async () => {
  await expect(open().bounded?.()).rejects.toThrow("base.error.gatewayTimeout");
  await until(() => heard.bounded?.endedAfterMs !== undefined, 1_000, 5);
  expect(heard.bounded?.endedAfterMs).toBeLessThan(250);
});

test("a call ends for its work when the caller leaves, with a deadline and without", async () => {
  for (const name of ["left", "leftBounded"]) {
    const leaving = new AbortController();
    const asked = open()[name]?.({ signal: leaving.signal });
    await until(() => !!heard[name]?.begun, 1_000, 5);
    leaving.abort();
    await asked?.catch(() => undefined);
    await until(() => heard[name]?.endedAfterMs !== undefined, 1_000, 5);
    expect(heard[name]?.endedAfterMs).toBeLessThan(500);
  }
});

test("a call with a body ends for its work when the caller leaves", async () => {
  const leaving = new AbortController();
  const asked = fetch(`http://127.0.0.1:${process.env.PORT}${getApiPrefix()}/leftWriting`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ text: "a text" }),
    signal: leaving.signal,
  }).catch(() => undefined);
  await until(() => !!heard.leftWriting?.begun, 1_000, 5);
  leaving.abort();
  await asked;
  await until(() => heard.leftWriting?.endedAfterMs !== undefined, 1_000, 5);
  expect(heard.leftWriting?.endedAfterMs).toBeLessThan(500);
});

test("a call that was answered in time has not ended early, and outside a call there is no end", async () => {
  expect(await open().prompt?.()).toBe("prompt");
  await Bun.sleep(50);
  expect(heard.prompt?.signal?.aborted).toBe(false);
  expect(CallEnd.signal()).toBeUndefined();
});
