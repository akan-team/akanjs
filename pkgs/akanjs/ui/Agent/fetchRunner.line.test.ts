import { beforeAll, expect, test } from "bun:test";
import { registerClientRuntime, Translator } from "akanjs/client";
import type { RunnerEvent } from "use-agentic";
import { passUntil, useFakeClock } from "../../test/fakeClock.fixture";
import { setTestEnv } from "../testHelpers.fixture";
import { fetchRunner } from "./fetchRunner";
import { TurnCode } from "./TurnCode";

setTestEnv("lostlinetest");
useFakeClock();

const words = "서버에 연결할 수 없습니다.";
const failing = (error: Error) => (async () => Promise.reject(error)) as unknown as typeof fetch;

const run = async (signal: AbortSignal, fetcher = failing(new TypeError("Load failed"))) => {
  const events: RunnerEvent[] = [];
  const request = { messages: [{ role: "user" as const, text: "hello" }], tools: [], context: [], signal };
  for await (const event of fetchRunner({ fetcher }).run(request)) events.push(event);
  return events;
};

beforeAll(async () => {
  registerClientRuntime({ fetch: { runAgentTurn: () => undefined } });
  Translator.seed("ko", { base: { error: { serverUnreachable: { t: words } } } });
  Translator.setActiveLocale("ko");
  await TurnCode.preload();
});

test("a lost line is told in the page's words, but not at once: a page that is being left would keep it", async () => {
  const from = performance.now();
  expect(await passUntil(run(new AbortController().signal))).toEqual([
    { type: "error", message: words, code: "base.error.serverUnreachable" },
  ]);
  expect(performance.now() - from).toBe(200);
});

test("a fetcher of the app's own refuses in its own words", async () => {
  const refused = run(new AbortController().signal, failing(new Error("No seat is left.")));
  await expect(passUntil(refused)).rejects.toThrow("No seat is left.");
});

test("a turn stopped before that is told nothing", async () => {
  const stop = new AbortController();
  setTimeout(() => stop.abort(), 50);
  await expect(passUntil(run(stop.signal))).rejects.toThrow("aborted");
});
