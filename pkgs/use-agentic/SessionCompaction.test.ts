import { expect, mock, spyOn, test } from "bun:test";
import { AgenticSurface } from "./AgenticSurface";
import { AgentSession } from "./AgentSession";
import type { ChatMessage, RunnerRequest } from "./types";

const history: ChatMessage[] = [
  { role: "user", text: "first" },
  { role: "assistant", text: "x".repeat(8_000) },
  { role: "user", text: "second" },
  { role: "assistant", text: "ok" },
];
const lost = "Failed to fetch dynamically imported module: /compaction.js";
let isLost = true;
void mock.module("./wire/Compaction", () => {
  if (isLost) throw new TypeError(lost);
  const message = (text: string) => ({ role: "user", text, summary: true });
  return { Compaction: { instruction: "Summarize.", digest: () => "digest", message } };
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
      history: { load: () => history, save: () => undefined, clear: () => undefined },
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
