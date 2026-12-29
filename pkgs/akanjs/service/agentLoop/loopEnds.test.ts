import { afterEach, describe, expect, test } from "bun:test";
import { AgentService } from "../agent.service";
import { AgentAccounts } from "../agentAccounts";
import { AgentMeter } from "../agentMeter";
import { AgentRelayPolicy } from "../agentRelayPolicy";
import type { AgentTool, AgentToolsAdaptor, AgentToolsCaller } from "../predefinedAdaptor/agentTools.adaptor";
import { AnthropicLlm } from "../predefinedAdaptor/anthropicLlm";
import type { AgentWireMessage, AgentWireToolCall, LlmTurnRequest } from "../predefinedAdaptor/llm.adaptor";
import { OpenaiDialect } from "../predefinedAdaptor/openaiDialect";
import { AgentLoop, type AgentLoopAnswer, type AgentLoopPort } from "./agentLoop";
import type { AgentLoopEvent, AgentLoopRequest } from "./agentLoopTypes";

afterEach(() => {
  AgentMeter.use({ usage: null, quota: null, serial: true });
  AgentRelayPolicy.use(null);
  AgentAccounts.use(null);
});

type Scripted =
  | AgentLoopAnswer
  | ((request: LlmTurnRequest, options: Parameters<AgentLoopPort["runTurn"]>[1]) => Promise<AgentLoopAnswer>);

const usage = { inputTokens: 100, outputTokens: 20, cachedTokens: 0 };
const catalogue: AgentTool[] = [
  { name: "readPage", parameters: {}, readOnly: true },
  { name: "renameTitle", parameters: {}, readOnly: false },
];
const saying = (text: string): AgentLoopAnswer => ({ text, toolCalls: [], stop: "end", usage });

const harness = (answers: Scripted[], tools: Partial<AgentToolsAdaptor> = {}) => {
  const requests: LlmTurnRequest[] = [];
  const callers: (AgentToolsCaller | undefined)[] = [];
  const port: AgentLoopPort = {
    tools: {
      listAs: async (_account, caller) => {
        callers.push(caller);
        return catalogue;
      },
      callAs: async (_account: unknown, { id, name }: AgentWireToolCall, caller) => {
        callers.push(caller);
        return { id, name, result: "ok" };
      },
      ...tools,
    },
    runTurn: async (request, options) => {
      requests.push(request);
      const next = answers.shift();
      if (!next) throw new Error("the script ran out");
      return typeof next === "function" ? await next(request, options) : next;
    },
  };
  return { port, requests, callers };
};

const ask = (extra: Partial<AgentLoopRequest> = {}): AgentLoopRequest =>
  ({
    account: { id: "ann" },
    allow: catalogue.map((tool) => tool.name),
    messages: [{ role: "user", text: "go" }],
    ...extra,
  }) as AgentLoopRequest;

const never = <T>() => new Promise<T>(() => undefined);

const endOf = async (port: AgentLoopPort, request: AgentLoopRequest, ms = 10_000) => {
  const run = async () => {
    let last: AgentLoopEvent | undefined;
    for await (const event of new AgentLoop(port, request).run()) last = event;
    return last?.type === "done" ? last.stop : last?.type;
  };
  return await Promise.race([run(), Bun.sleep(ms).then(() => "still running")]);
};

const stopsBothWays = async (portOf: () => AgentLoopPort, extra: Partial<AgentLoopRequest> = {}) => {
  expect(await endOf(portOf(), ask({ ...extra, budget: { wallMs: 10 } }))).toBe("budget");
  const stop = new AbortController();
  setTimeout(() => stop.abort(), 10);
  expect(await endOf(portOf(), ask({ ...extra, signal: stop.signal }))).toBe("aborted");
};

describe("AgentLoop waits", () => {
  test("the wall clock and a caller's abort end a run that waits behind another turn of the same person", async () => {
    AgentMeter.use({ quota: () => true });
    const ahead = Promise.withResolvers<void>();
    const first = endOf(harness([async () => await ahead.promise.then(() => saying("long"))]).port, ask());
    await Bun.sleep(1);
    const waiting = harness([]);
    await stopsBothWays(() => waiting.port);
    expect(waiting.requests).toHaveLength(0);
    ahead.resolve();
    expect(await first).toBe("end");
    expect(await endOf(harness([saying("next")]).port, ask())).toBe("end");
  });

  test("they end a run whose quota hook, request policy, account resolver or tool listing never answers", async () => {
    AgentMeter.use({ quota: () => never<boolean>() });
    await stopsBothWays(() => harness([]).port);
    AgentMeter.use({ quota: null });

    AgentRelayPolicy.use(() => never<LlmTurnRequest>());
    await stopsBothWays(() => harness([]).port);
    AgentRelayPolicy.use(null);

    AgentAccounts.use(() => never<unknown>());
    await stopsBothWays(() => harness([]).port, { account: undefined, principal: "p1" });

    await stopsBothWays(() => harness([], { listAs: () => never<AgentTool[]>() }).port);
  });
});

describe("AgentLoop answers that say nothing", () => {
  test("a run whose last answer has neither text nor a call says so on its done event, and stores nothing", async () => {
    for (const text of ["", " \n"]) {
      const stored: AgentWireMessage[] = [];
      const events: AgentLoopEvent[] = [];
      const { port, requests } = harness([saying(text), saying("Here.")]);
      const messages: AgentWireMessage[] = [{ role: "user", text: "go" }];
      const request = ask({ messages, onMessage: (message) => void stored.push(message) });
      for await (const event of new AgentLoop(port, request).run()) events.push(event);
      expect(events.at(-1)).toEqual({ type: "done", stop: "end", rounds: 1, noAnswer: true });
      expect(stored).toEqual([]);

      for await (const event of new AgentLoop(port, request).run()) events.push(event);
      expect(events.at(-1)).toEqual({ type: "done", stop: "end", rounds: 1 });
      expect(requests[1]).toEqual(requests[0] as LlmTurnRequest);
    }
  });
});

describe("AgentLoop answers that were cut", () => {
  const go: AgentWireMessage = { role: "user", text: "go" };
  const streaming =
    (deltas: string[], ends?: (signal: AbortSignal) => Promise<unknown>): Scripted =>
    async (_request, { onDelta, signal }) => {
      for (const delta of deltas) onDelta?.(delta);
      await (ends?.(signal) ??
        new Promise((_resolve, reject) => signal.addEventListener("abort", () => reject(signal.reason as Error))));
      return saying(deltas.join(""));
    };
  const broken = () => Promise.reject(new Error("socket closed"));
  const storing = async (port: AgentLoopPort, extra: Partial<AgentLoopRequest> = {}) => {
    const stored: AgentWireMessage[] = [];
    const storedAt: number[] = [];
    const events: AgentLoopEvent[] = [];
    const onMessage = (message: AgentWireMessage) => {
      stored.push(message);
      storedAt.push(events.length);
    };
    for await (const event of new AgentLoop(port, ask({ onMessage, ...extra })).run()) events.push(event);
    return { stored, storedAt, events };
  };

  test("what a stopped, timed out or broken off answer had streamed is stored, marked, before the last event", async () => {
    const stop = new AbortController();
    setTimeout(() => stop.abort(), 5);
    const ends = [
      { last: { type: "done", stop: "aborted" }, extra: { signal: stop.signal }, answer: streaming(["The ", "dose"]) },
      { last: { type: "done", stop: "budget" }, extra: { budget: { wallMs: 5 } }, answer: streaming(["The ", "dose"]) },
      { last: { type: "error", message: "socket closed" }, extra: {}, answer: streaming(["The ", "dose"], broken) },
    ];
    for (const { last, extra, answer } of ends) {
      const { stored, storedAt, events } = await storing(harness([answer]).port, extra);
      expect(stored).toEqual([{ role: "assistant", text: "The dose", cut: true }]);
      expect(events.at(-1)).toMatchObject(last);
      expect(storedAt).toEqual([events.length - 1]);
    }
  });

  test("it keeps the run's taint, and nothing is stored where nothing was said", async () => {
    const reading: AgentLoopAnswer = {
      text: "",
      toolCalls: [{ id: "c1", name: "readPage", args: {} }],
      stop: "toolUse",
    };
    const read = await storing(harness([reading, streaming(["It says"], broken)]).port);
    expect(read.stored.at(-1)).toEqual({ role: "assistant", text: "It says", cut: true, tainted: true });
    expect((await storing(harness([streaming([], broken)]).port)).stored).toEqual([]);
    expect((await storing(harness([streaming([" \n"], broken)]).port)).stored).toEqual([]);
  });

  test("a consumer that leaves in the middle of an answer keeps what it was handed", async () => {
    const stored: AgentWireMessage[] = [];
    const request = ask({ onMessage: (message) => void stored.push(message) });
    for await (const event of new AgentLoop(harness([streaming(["The ", "dose"])]).port, request).run())
      if (event.type === "text") break;
    expect(stored).toEqual([{ role: "assistant", text: "The ", cut: true }]);
  });

  test("a store that fails there does not hide why the answer broke off", async () => {
    const onMessage = () => Promise.reject(new Error("the store is down"));
    const { events } = await storing(harness([streaming(["The "], broken)]).port, { onMessage });
    expect(events.at(-1)).toMatchObject({ type: "error", message: "socket closed" });
  });

  test("a run repeated on the stored messages asks for that answer again, with the request it had", async () => {
    const first = harness([streaming(["The dose"], broken)]);
    const { stored } = await storing(first.port);
    const again = harness([saying("The dose is 5 mg.")]);
    const repeated = await storing(again.port, { messages: [go, ...stored] });
    expect(repeated.events.at(-1)).toMatchObject({ type: "done", stop: "end" });
    expect(again.requests).toEqual(first.requests);

    const next = harness([saying("Yes.")]);
    await storing(next.port, { messages: [go, ...stored, ...repeated.stored, { role: "user", text: "sure?" }] });
    expect(next.requests[0]?.messages.map(({ role, text }) => [role, text])).toEqual([
      ["user", "go"],
      ["assistant", "The dose is 5 mg."],
      ["user", "sure?"],
    ]);
  });

  test("the next ask tells the model where it was cut, in a request whose roles take turns on both dialects", async () => {
    const next = harness([saying("Yes.")]);
    const cut: AgentWireMessage = { role: "assistant", text: "The dose is ", cut: true };
    await storing(next.port, { messages: [go, cut, { role: "user", text: "go on" }] });
    const request = AgentService.explained(next.requests[0] as LlmTurnRequest);
    const told = "The dose is \n\n[This answer was cut off here, before it was finished.]";
    expect(request.messages[1]).toEqual({ role: "assistant", text: told });
    expect(OpenaiDialect.requestBody("m1", request).messages.map(({ role }) => role)).toEqual([
      "system",
      "user",
      "assistant",
      "user",
    ]);
    const turns = AnthropicLlm.providerMessages(request.messages);
    expect(turns.map(({ role }) => role)).toEqual(["user", "assistant", "user"]);
    expect(JSON.stringify(turns[1])).toContain("cut off here");
  });
});
