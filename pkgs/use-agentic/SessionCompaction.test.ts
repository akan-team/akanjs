import { expect, mock, spyOn, test } from "bun:test";
import { AgenticSurface } from "./AgenticSurface";
import { AgentSession } from "./AgentSession";
import type { AgentRunner, ChatMessage, RunnerRequest } from "./types";

const history: ChatMessage[] = [
  { role: "user", text: "first" },
  { role: "assistant", text: "x".repeat(8_000) },
  { role: "user", text: "second" },
  { role: "assistant", text: "ok" },
];
const lost = "Failed to fetch dynamically imported module: /compaction.js";
let isLost = true;
const load = mock(() => {
  if (isLost) throw new TypeError(lost);
  const message = (text: string) => ({ role: "user", text, summary: true });
  return { Compaction: { instruction: "Summarize.", digest: () => "digest", message } };
});
void mock.module("./wire/Compaction", () => load());
const runner: AgentRunner = {
  async *run() {
    yield { type: "text", delta: "answer" };
    yield { type: "done", stop: "end" };
  },
};
const kept = { load: () => history, save: () => undefined, clear: () => undefined };

const untilAsked = async () => {
  while (!load.mock.calls.length) await Bun.sleep(1);
};

test("what writes a summary is fetched after the first answer, or with a kept conversation, and says nothing", async () => {
  const warned = spyOn(console, "warn").mockImplementation(() => undefined);
  const session = new AgentSession(new AgenticSurface(), runner, { history: { ...kept, load: () => [] } });
  await Bun.sleep(5);
  expect(load).not.toHaveBeenCalled();
  await session.send("one");
  await untilAsked();
  load.mockClear();
  new AgentSession(new AgenticSurface(), runner, { history: kept });
  await untilAsked();
  expect(warned).not.toHaveBeenCalled();
  warned.mockRestore();
});

test("a summary whose code does not come leaves the turn to go out, and the next turn asks for it again", async () => {
  const warned = spyOn(console, "warn").mockImplementation(() => undefined);
  const asked: RunnerRequest[] = [];
  const session = new AgentSession(
    new AgenticSurface(),
    {
      async *run(request) {
        asked.push(request);
        yield { type: "text", delta: request.tools.length ? "answer" : "notes" };
        yield { type: "done", stop: "end" };
      },
    },
    {
      history: kept,
      compact: { at: 1_000, keep: 2 },
    },
  );

  await session.send("one");
  expect(asked).toHaveLength(1);
  expect(session.isCompacting).toBe(false);
  expect(session.messages.at(-1)?.text).toBe("answer");
  expect(warned.mock.calls.flat().join(" ")).toContain(lost);
  await expect(session.compact()).rejects.toThrow(lost);

  isLost = false;
  await session.send("two");
  expect(session.messages[0]).toEqual({ role: "user", text: "notes", summary: true });
  warned.mockRestore();
});

test("Stop while a summary is written is no failure to warn of", async () => {
  const warned = spyOn(console, "warn").mockImplementation(() => undefined);
  const asked = Promise.withResolvers<void>();
  const summarize = (_: string, signal: AbortSignal) =>
    new Promise<string>((_resolve, reject) => {
      asked.resolve();
      signal.addEventListener("abort", () => reject(new Error("The user aborted the turn.")));
    });
  const compact = { at: 1_000, keep: 2, summarize };
  const session = new AgentSession(new AgenticSurface(), runner, { history: kept, compact });
  const turn = session.send("one");
  await asked.promise;
  expect(session.isCompacting).toBe(true);
  session.abort();
  await turn;
  expect(session.isCompacting).toBe(false);
  expect(warned).not.toHaveBeenCalled();
  warned.mockRestore();
});
