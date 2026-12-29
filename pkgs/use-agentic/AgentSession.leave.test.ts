import { afterEach, describe, expect, test } from "bun:test";
import { AgenticSurface } from "./AgenticSurface";
import { AgentSession } from "./AgentSession";
import type { AgentRunner, ChatMessage, RunnerEvent } from "./types";

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const saying = (...words: string[]): AgentRunner => ({
  async *run(): AsyncGenerator<RunnerEvent> {
    for (const delta of words) yield { type: "text", delta };
    yield { type: "done", stop: "end" };
  },
});
const memory = () => {
  const state: { stored: ChatMessage[] | null; saves: number } = { stored: null, saves: 0 };
  const history = {
    load: () => state.stored,
    save: (messages: readonly ChatMessage[]) => {
      state.stored = [...messages];
      state.saves += 1;
    },
    clear: () => {
      state.stored = null;
    },
  };
  return { history, state, texts: () => state.stored?.map((message) => message.text) ?? [] };
};
const showAs = (visibilityState: "visible" | "hidden") => {
  Object.defineProperty(document, "visibilityState", { value: visibilityState, configurable: true });
  document.dispatchEvent(new Event("visibilitychange"));
};
const sessionOf = (runner: AgentRunner, history: ReturnType<typeof memory>["history"]) =>
  new AgentSession(new AgenticSurface(), runner, { history });

afterEach(() => {
  Reflect.deleteProperty(document, "visibilityState");
});

describe("AgentSession when the page is left", () => {
  test("an answer that has just ended is written without waiting for the page to go quiet", async () => {
    const { history, state, texts } = memory();
    await sessionOf(saying("answer"), history).send("question");
    await sleep(20);
    expect(texts()).toEqual(["question", "answer"]);
    await sleep(350);
    expect(state.saves).toBe(1);
  });

  test("leaving in the middle of an answer keeps what had arrived", async () => {
    const { history, texts } = memory();
    const hasLeft = Promise.withResolvers<void>();
    const runner: AgentRunner = {
      async *run(): AsyncGenerator<RunnerEvent> {
        for (const delta of ["one ", "two ", "three "]) yield { type: "text", delta };
        await hasLeft.promise;
        yield { type: "text", delta: "four" };
        yield { type: "done", stop: "end" };
      },
    };
    const session = sessionOf(runner, history);
    const turn = session.send("question");
    while (session.messages.at(-1)?.text !== "one two three ") await sleep(0);
    expect(texts()).toEqual([]);
    window.dispatchEvent(new Event("pagehide"));
    await Promise.resolve();
    expect(texts()).toEqual(["question", "one two three "]);
    hasLeft.resolve();
    await turn;
  });

  test("a hidden page writes, and one coming back does not", async () => {
    const { history, state, texts } = memory();
    const session = sessionOf(saying(), history);
    session.note("noted");
    showAs("visible");
    await Promise.resolve();
    expect(state.saves).toBe(0);
    showAs("hidden");
    await Promise.resolve();
    expect(texts()).toEqual(["noted"]);
    await sleep(350);
    expect(state.saves).toBe(1);
  });

  test("a history detached with a change still waiting keeps that change", async () => {
    const { history, texts } = memory();
    const session = sessionOf(saying(), history);
    session.note("last words");
    session.setHistory(null);
    window.dispatchEvent(new Event("pagehide"));
    await Promise.resolve();
    expect(texts()).toEqual(["last words"]);
  });

  test("a transcript that was reset is not written by leaving", async () => {
    const { history, state } = memory();
    const session = sessionOf(saying(), history);
    session.note("someone else's");
    await session.reset({ keepHistory: true });
    window.dispatchEvent(new Event("pagehide"));
    await sleep(350);
    expect(state.saves).toBe(0);
  });

  test("the host's own signal writes too, and is listened to only while something waits", async () => {
    const live = new Set<() => void>();
    const { history, state, texts } = memory();
    const session = new AgentSession(new AgenticSurface(), saying(), {
      history,
      onLeave: (write) => {
        live.add(write);
        return () => void live.delete(write);
      },
    });
    session.note("one");
    session.note("two");
    expect(live.size).toBe(1);
    for (const write of [...live]) write();
    await Promise.resolve();
    expect(texts()).toEqual(["one", "two"]);
    expect(live.size).toBe(0);
    session.note("three");
    await sleep(350);
    expect([live.size, state.saves]).toEqual([0, 2]);
  });
});
