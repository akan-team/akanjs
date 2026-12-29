import { afterAll, beforeAll, expect, test } from "bun:test";
import { getApiPrefix } from "akanjs/base";
import { Public } from "akanjs/signal";
import { CallEnd } from "../service/callEnd";
import { until } from "../test/until";
import { wireServerOf } from "./wireServer.fixture";

interface Heard {
  signal?: AbortSignal;
  isWorking: boolean;
  /** Whether the work still went on as the call it is for ended. */
  endedAtWork?: boolean;
}
const heard: Record<string, Heard> = {};
const isOver = Promise.withResolvers<void>();

const work = async (name: string) => {
  const call: Heard = { isWorking: true, signal: CallEnd.signal() };
  heard[name] = call;
  call.signal?.addEventListener("abort", () => {
    call.endedAtWork = call.isWorking;
  });
  await isOver.promise;
  call.isWorking = false;
  return name;
};

const { server, open } = wireServerOf("testCallEnd", {
  endpoints: ({ query, mutation }) => ({
    bounded: query(String, { guards: [Public], timeout: 50 }).exec(async () => await work("bounded")),
    prompt: query(String, { guards: [Public], timeout: 60_000 }).exec(() => {
      heard.prompt = { isWorking: false, signal: CallEnd.signal() };
      return "prompt";
    }),
    left: query(String, { guards: [Public] }).exec(async () => await work("left")),
    leftBounded: query(String, { guards: [Public], timeout: 60_000 }).exec(async () => await work("leftBounded")),
    leftWriting: mutation(String, { guards: [Public] })
      .body("text", String)
      .exec(async () => await work("leftWriting")),
  }),
});

beforeAll(async () => await server.init());
afterAll(async () => {
  isOver.resolve();
  await server.terminate();
});

test("a call ends for its work at the deadline, while the work goes on", async () => {
  //? Not by the client: it leaves at the same deadline by itself, which ends the call too.
  const answer = await fetch(`http://127.0.0.1:${process.env.PORT}${getApiPrefix()}/bounded`);
  expect(answer.status).toBe(504);
  await until(() => heard.bounded?.endedAtWork, 5_000, 5);
  expect(heard.bounded?.signal?.reason).toMatchObject({ message: "base.error.gatewayTimeout" });
});

test("a call ends for its work when the caller leaves, with a deadline and without", async () => {
  for (const name of ["left", "leftBounded"]) {
    const leaving = new AbortController();
    const asked = open()[name]?.({ signal: leaving.signal });
    await until(() => heard[name], 5_000, 5);
    leaving.abort();
    await asked?.catch(() => undefined);
    await until(() => heard[name]?.endedAtWork, 5_000, 5);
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
  await until(() => heard.leftWriting, 5_000, 5);
  leaving.abort();
  await asked;
  await until(() => heard.leftWriting?.endedAtWork, 5_000, 5);
});

test("a call that was answered in time has not ended early, and outside a call there is no end", async () => {
  expect(await open().prompt?.()).toBe("prompt");
  await Bun.sleep(50);
  expect(heard.prompt?.signal?.aborted).toBe(false);
  expect(CallEnd.signal()).toBeUndefined();
});
