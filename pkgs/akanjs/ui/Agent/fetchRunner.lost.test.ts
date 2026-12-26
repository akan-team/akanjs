import { expect, mock, spyOn, test } from "bun:test";
import { Translator } from "akanjs/client";
import type { RunnerEvent, RunnerRequest } from "use-agentic";
import { setTestEnv } from "../testHelpers.fixture";
import { fetchRunner } from "./fetchRunner";
import { TurnCode } from "./TurnCode";

setTestEnv("lostturntest");

const unreachable = "Cannot reach the server.";
const lost = () =>
  new TypeError("Failed to fetch dynamically imported module: http://localhost/_akan/client/chunks/turn.js");
const answers: (() => unknown)[] = [];
const load = mock(() => answers.shift()?.() as never);
void mock.module("./appTurn", () => load());

const run = async (signal = new AbortController().signal) => {
  const request: RunnerRequest = { messages: [{ role: "user", text: "hello" }], tools: [], context: [], signal };
  const events: RunnerEvent[] = [];
  for await (const event of fetchRunner().run(request)) events.push(event);
  return events;
};

test("a turn whose code does not come says so or stops with the turn, and the next one asks for it again", async () => {
  const tell = spyOn(TurnCode, "tell").mockImplementation(() => undefined);
  Translator.seed("en", { base: { error: { serverUnreachable: { t: unreachable } } } });
  Translator.setActiveLocale("en");
  answers.push(
    () => {
      throw lost();
    },
    () => Bun.sleep(300).then(() => ({ appTurn: async function* () {} })),
  );

  expect(await run()).toEqual([{ type: "error", message: unreachable, code: "base.error.serverUnreachable" }]);
  expect(tell).toHaveBeenCalledTimes(1);

  const stop = new AbortController();
  const slow = run(stop.signal);
  stop.abort();
  await expect(slow).rejects.toThrow("aborted");
  expect(load).toHaveBeenCalledTimes(2);
  tell.mockRestore();
});
