import { afterEach, describe, expect, spyOn, test } from "bun:test";
import { Logger } from "akanjs/common";
import { AgentService } from "../agent.service";
import { AgentLoop } from "../agentLoop/agentLoop";
import type { AgentLoopEvent, AgentLoopRequest } from "../agentLoop/agentLoopTypes";
import { AgentMeter, type AgentUsageReport } from "../agentMeter";
import type { AgentTool, AgentToolsAdaptor } from "./agentTools.adaptor";
import { AnthropicLlm, type AnthropicLlmOption } from "./anthropicLlm";
import type { AgentWireMessage, LlmAdaptor, LlmOption, LlmTurnRequest } from "./llm.adaptor";
import { LlmCall } from "./llmCall";
import { fakeProvider, type WireName, type WireStep } from "./llmWire.fixture";
import { OpenaiLlm, type OpenaiLlmOption } from "./openaiLlm";

// Each built-in adaptor driven, whole runs at a time, against a provider that refuses what the real one documents as
// refused. A new rule of a provider's goes into the fixture, with its address and date, and every run here meets it.

const quiet = spyOn(Logger.prototype, "warn").mockImplementation(() => undefined);
const quietError = spyOn(Logger.prototype, "error").mockImplementation(() => undefined);
afterEach(() => {
  AgentMeter.use({ usage: null });
  quiet.mockClear();
  quietError.mockClear();
});

const catalogue: AgentTool[] = [
  { name: "readPage", parameters: { type: "object", properties: {} }, readOnly: true },
  { name: "renameTitle", parameters: { type: "object", properties: {} }, readOnly: false },
];

const openaiOf = (llmOption: OpenaiLlmOption) => Object.assign(new OpenaiLlm(), { llmOption });
const llmOf = (wire: WireName, host: string, option: Pick<LlmOption, "timeoutMs" | "retries"> = {}) => {
  const own = { apiKey: "k", model: "m", host, ...option };
  return wire === "anthropic" ? AnthropicLlm.of({ ...own, cache: true }) : openaiOf(own);
};

const runOf = async (llm: LlmAdaptor, request: Partial<AgentLoopRequest> & { messages: AgentWireMessage[] }) => {
  const tools: AgentToolsAdaptor = {
    listAs: async () => catalogue,
    callAs: async (_account, call) => ({ id: call.id, name: call.name, result: "x".repeat(400) }),
  };
  const runTurn = AgentService.prototype.runTurn.bind({ llm } as unknown as AgentService);
  const stored: AgentWireMessage[] = [];
  const events: AgentLoopEvent[] = [];
  const whole = {
    account: { id: "ann" },
    allow: catalogue.map(({ name }) => name),
    untrusted: () => false,
    ...request,
    onMessage: (message: AgentWireMessage) => void stored.push(message),
  } as AgentLoopRequest;
  for await (const event of new AgentLoop({ tools, runTurn }, whole).run()) events.push(event);
  const text = events.flatMap((event) => (event.type === "text" ? [event.delta] : [])).join("");
  // As an app stores them: through JSON, and handed to the next run.
  return { events, text, last: events.at(-1), stored: JSON.parse(JSON.stringify(stored)) as AgentWireMessage[] };
};

const user = (text: string): AgentWireMessage => ({ role: "user", text });
const call = (id: string, name = "readPage") => ({ id, name, args: "{}" });
const twoRounds: WireStep[] = [
  { think: "I read the page first.", text: "\n\n", calls: [call("c1")] },
  { think: "Now both titles.", text: "Renaming.", calls: [call("c2", "renameTitle"), call("c3", "renameTitle")] },
  { think: "That is all.", text: "Done." },
  { think: "One more look.", calls: [call("c4")] },
  { text: "Still done." },
];

describe.each<WireName>(["deepseek", "gemini", "anthropic"])("the wire of %s", (wire) => {
  test("answers two tool rounds and a second question, and refuses none of the requests", async () => {
    await using provider = fakeProvider(wire, twoRounds);
    const llm = llmOf(wire, provider.host);
    const first = await runOf(llm, { messages: [user("rename them")] });
    expect(first.last).toEqual({ type: "done", stop: "end", rounds: 3 });
    const again = await runOf(llm, { messages: [user("rename them"), ...first.stored, user("sure?")] });
    expect([provider.refusals(), again.last, again.text]).toEqual([
      [],
      { type: "done", stop: "end", rounds: 2 },
      "Still done.",
    ]);
    expect(provider.seen).toHaveLength(5);
    const asked = JSON.stringify(provider.seen.at(-1)?.body);
    for (const stored of wire === "gemini"
      ? ["signed-c1", "signed-c2"]
      : ["I read the page first.", "Now both titles."])
      expect(asked).toContain(stored);
  });

  test("answers a history whose reasoning was never kept, or is another provider's", async () => {
    for (const kept of [
      undefined,
      { dialect: "openai:other.test", content: [{ type: "reasoning", reasoning_content: "?" }] },
    ]) {
      await using provider = fakeProvider(wire, [{ think: "Hm.", text: "Done." }]);
      const history: AgentWireMessage[] = [
        user("rename it"),
        { role: "assistant", toolCalls: [{ id: "c1", name: "readPage", args: {} }], providerContent: kept },
        { role: "tool", toolResults: [{ id: "c1", name: "readPage", result: "read" }] },
      ];
      const { last, text } = await runOf(llmOf(wire, provider.host), { messages: history });
      expect([last?.type, text]).toEqual(["done", "Done."]);
      expect(provider.seen.map(({ status }) => status)).toEqual(wire === "anthropic" ? [200] : [400, 200]);
    }
  });

  test("learns from one refusal, so a conversation that lost its reasoning is not refused on every later request", async () => {
    await using provider = fakeProvider(wire, [{ text: "Yes." }, { text: "Yes." }, { think: "New.", text: "Hello." }]);
    const llm = llmOf(wire, provider.host);
    const history = [user("hi"), { role: "assistant" as const, text: "Hello." }, user("still there?")];
    await runOf(llm, { messages: history });
    await runOf(llm, { messages: history });
    await runOf(llm, { messages: [user("a new conversation")] });
    expect(provider.refusals()).toHaveLength(wire === "deepseek" ? 1 : 0);
    if (wire === "deepseek") expect(provider.seen.at(-1)?.body.thinking).toBeUndefined();
  });
});

test("a chat-completions model that refuses the reasoning it wrote is asked without it, from then on", async () => {
  const sent: { messages: Record<string, unknown>[] }[] = [];
  await using server = Bun.serve({
    port: 0,
    fetch: async (request) => {
      const body = (await request.json()) as { messages: Record<string, unknown>[] };
      sent.push(body);
      if (body.messages.some((message) => "reasoning_content" in message))
        return Response.json(
          { error: { message: "messages.1: property 'reasoning_content' is unsupported" } },
          { status: 400 },
        );
      return Response.json({ choices: [{ message: { content: "ok" }, finish_reason: "stop" }] });
    },
  });
  const host = `http://127.0.0.1:${server.port}`;
  const providerContent = {
    dialect: "openai:127.0.0.1",
    content: [{ type: "reasoning", reasoning_content: "I think." }],
  };
  const request: LlmTurnRequest = {
    messages: [user("hi"), { role: "assistant", text: "Hello.", providerContent }, user("again")],
    tools: [],
    context: [],
  };
  const llm = llmOf("deepseek", host);
  expect((await llm.chat(request))?.text).toBe("ok");
  expect((await llm.chat(request))?.text).toBe("ok");
  expect(sent.map((body) => [body.messages[2]?.reasoning_content, "thinking" in body])).toEqual([
    ["I think.", false],
    [undefined, false],
    [undefined, false],
  ]);
});

describe("what a refusal taught of the reasoning kept with a conversation", () => {
  const signed = (id: string) => ({
    type: "tool_call",
    id,
    extra_content: { google: { thought_signature: `signed-${id}` } },
  });
  const round = (id: string, ...content: object[]): AgentWireMessage[] => [
    {
      role: "assistant",
      toolCalls: [{ id, name: "readPage", args: {} }],
      providerContent: { dialect: "openai", content },
    },
    { role: "tool", toolResults: [{ id, name: "readPage", result: "read" }] },
  ];
  // Takes no `reasoning_content`, as a host that never sends any, and asks the calls of the open turn to be signed.
  const signedHost = () => {
    const seen: { status: number; signatures: string[] }[] = [];
    const server = Bun.serve({
      port: 0,
      fetch: async (request) => {
        const { messages } = (await request.json()) as {
          messages: { role: string; tool_calls?: { extra_content?: { google: { thought_signature: string } } }[] }[];
        };
        const signatures = messages.flatMap((message) =>
          (message.tool_calls ?? []).map((made) => made.extra_content?.google.thought_signature ?? "none"),
        );
        const open = messages.slice(messages.findLastIndex(({ role }) => role === "user") + 1);
        const refusal = messages.some((message) => "reasoning_content" in message)
          ? 'Unknown name "reasoning_content": Cannot find field.'
          : open.some(({ tool_calls: made }) => made && !made[0]?.extra_content)
            ? "Function call is missing a thought_signature in functionCall parts."
            : null;
        seen.push({ status: refusal ? 400 : 200, signatures });
        if (refusal) return Response.json({ error: { message: refusal } }, { status: 400 });
        return Response.json({ choices: [{ message: { content: "ok" }, finish_reason: "stop" }] });
      },
    });
    return {
      host: `http://127.0.0.1:${server.port}`,
      taken: () => seen.splice(0),
      [Symbol.asyncDispose]: async () => await server.stop(true),
    };
  };
  const reasoning = { type: "reasoning", reasoning_content: "another host's" };

  test("holds for that conversation, and each other one is sent as it was before", async () => {
    await using provider = signedHost();
    const llm = llmOf("gemini", provider.host);
    const ask = async (messages: AgentWireMessage[]) => {
      expect((await llm.chat({ messages, tools: [], context: [] }))?.text).toBe("ok");
      return provider.taken();
    };
    const one = [user("find it"), ...round("c1", signed("c1"))];
    const other: AgentWireMessage[] = [
      user("hi"),
      { role: "assistant", text: "Hello.", providerContent: { dialect: "openai", content: [reasoning] } },
      user("again"),
    ];
    expect(await ask(one)).toEqual([{ status: 200, signatures: ["signed-c1"] }]);
    expect((await ask(other)).map(({ status }) => status)).toEqual([400, 200]);
    expect((await ask(other)).map(({ status }) => status)).toEqual([200]);
    expect(await ask(one)).toEqual([{ status: 200, signatures: ["signed-c1"] }]);
    expect(await ask([...one, { role: "assistant", text: "Found." }, user("sure?")])).toEqual([
      { status: 200, signatures: ["signed-c1"] },
    ]);
  });

  test("gives way in that conversation too, once the host asks for what was left out", async () => {
    await using provider = signedHost();
    const llm = llmOf("gemini", provider.host);
    const history: AgentWireMessage[] = [
      user("hi"),
      { role: "assistant", text: "Hello.", providerContent: { dialect: "openai", content: [reasoning] } },
      user("find it"),
    ];
    await llm.chat({ messages: history, tools: [], context: [] });
    for (const messages of [
      [...history, ...round("c1", signed("c1"))],
      [user("find it"), ...round("c2", reasoning, signed("c2"))],
    ])
      expect((await llm.chat({ messages, tools: [], context: [] }))?.text).toBe("ok");
  });

  test("is known again as the conversation goes on, and asked anew of one that lost its reasoning elsewhere", async () => {
    await using provider = fakeProvider("deepseek", [{ text: "Yes." }, { text: "Yes." }, { text: "Yes." }]);
    const llm = llmOf("deepseek", provider.host);
    const history = [user("hi"), { role: "assistant" as const, text: "Hello." }, user("still there?")];
    const first = await runOf(llm, { messages: history });
    await runOf(llm, { messages: [...history, ...first.stored, user("sure?")] });
    expect(provider.refusals()).toHaveLength(1);
    await runOf(llm, { messages: [user("hey"), { role: "assistant", text: "Hey." }, user("there?")] });
    expect(provider.refusals()).toHaveLength(2);
  });
});

test("the last word on a chat-completions body is the option's own", async () => {
  await using provider = fakeProvider("deepseek", twoRounds);
  const body: OpenaiLlmOption["body"] = (built) => ({ ...built, thinking: { type: "disabled" } });
  const llm = openaiOf({ apiKey: "k", model: "m", host: provider.host, body });
  const { last, stored } = await runOf(llm, { messages: [user("rename them")] });
  expect(last?.type).toBe("done");
  expect(provider.seen.map((seen) => seen.body.thinking)).toEqual(provider.seen.map(() => ({ type: "disabled" })));
  expect(stored.some((message) => message.providerContent)).toBe(false);
});

describe("a slow provider", () => {
  test.each<WireName>(["deepseek", "anthropic"])(
    "of %s is waited for while it writes, however long the whole takes",
    async (wire) => {
      await using provider = fakeProvider(wire, [{ text: "slowly but surely", everyMs: 80 }]);
      const { timeout } = AbortSignal;
      // Stands in for the two minutes a whole answer used to have.
      const whole = spyOn(AbortSignal, "timeout").mockImplementation(() => timeout.call(AbortSignal, 1_000));
      const started = performance.now();
      const llm = llmOf(wire, provider.host, { timeoutMs: 1_000 });
      const { text } = await runOf(llm, { messages: [user("go")] }).finally(() => whole.mockRestore());
      expect(text).toBe("slowly but surely");
      expect(performance.now() - started).toBeGreaterThan(1_200);
    },
  );

  test("that falls silent is given up after `timeoutMs`, and what it wrote is metered", async () => {
    const reports: AgentUsageReport[] = [];
    AgentMeter.use({ usage: (report) => void reports.push(report) });
    const askOf = async (wire: WireName) => {
      await using provider = fakeProvider(wire, [{ text: "slowly", everyMs: 5_000 }]);
      const { last } = await runOf(llmOf(wire, provider.host, { timeoutMs: 1_000 }), { messages: [user("go")] });
      expect(last).toMatchObject({ type: "error", message: "The model provider sent nothing for 1 s." });
      expect(provider.seen).toHaveLength(1);
    };
    await Promise.all([askOf("deepseek"), askOf("anthropic")]);
    await Bun.sleep(1);
    expect(reports.map(({ outcome, estimated }) => [outcome, estimated])).toEqual([
      ["failed", true],
      ["failed", true],
    ]);
  });
});

describe("a busy provider", () => {
  const busy = (status: number, headers: Record<string, string> = { "retry-after": "0" }): WireStep => ({
    refuse: { status, message: "busy", headers },
  });

  test.each<WireName>(["deepseek", "anthropic"])(
    "of %s is asked again, twice at most, and the run goes on",
    async (wire) => {
      for (const status of [408, 409, 429, 500, 503, 529]) {
        await using provider = fakeProvider(wire, [
          { think: "", calls: [call("c1", "renameTitle")] },
          busy(status),
          busy(status),
          { think: "", text: "Done." },
        ]);
        const { last } = await runOf(llmOf(wire, provider.host), { messages: [user("go")] });
        expect([status, last]).toEqual([status, { type: "done", stop: "end", rounds: 2 }]);
      }
      await using down = fakeProvider(wire, [busy(529), busy(529), busy(529), { text: "too late" }]);
      const { last } = await runOf(llmOf(wire, down.host), { messages: [user("go")] });
      expect(last).toMatchObject({ type: "error", error: { data: { status: "529", retryAfter: 0 } } });
      expect(down.seen).toHaveLength(3);
    },
  );

  test.each<WireName>(["deepseek", "anthropic"])("of %s is asked as often as `retries` says", async (wire) => {
    for (const [retries, asked] of [
      [0, 1],
      [1, 2],
      [3, 4],
    ] as const) {
      const steps = Array.from({ length: 5 }, () => busy(429, { "retry-after": retries ? "0" : "20" }));
      await using provider = fakeProvider(wire, steps);
      const { last } = await runOf(llmOf(wire, provider.host, { retries }), { messages: [user("go")] });
      expect(provider.seen).toHaveLength(asked);
      expect(last).toMatchObject({
        type: "error",
        error: { data: { status: "429", retryAfter: retries ? 0 : 20 } },
      });
    }
  });

  test("is not asked again where it says so, where a gateway gave up on it, or where its wait is too long", async () => {
    const refusals: [status: number, headers: Record<string, string>, retryAfter: number | undefined][] = [
      [529, { "x-should-retry": "false" }, undefined],
      [504, {}, undefined],
      [524, {}, undefined],
      [400, {}, undefined],
      [429, { "retry-after": "61" }, 61],
    ];
    for (const [status, headers, retryAfter] of refusals) {
      await using provider = fakeProvider("deepseek", [busy(status, headers), { text: "unasked" }]);
      const { last } = await runOf(llmOf("deepseek", provider.host), { messages: [user("go")] });
      expect(provider.seen).toHaveLength(1);
      expect(last).toMatchObject({ type: "error", error: { data: { status: String(status) } } });
      expect((last as { error: { data: { retryAfter?: number } } }).error.data.retryAfter).toBe(retryAfter);
    }
  });

  test("is not asked again once a word of its answer was shown", async () => {
    for (const wire of ["deepseek", "anthropic"] as const) {
      await using provider = fakeProvider(wire, [{ text: "Half an ans", fails: true }, { text: "again" }]);
      const { text, last } = await runOf(llmOf(wire, provider.host), { messages: [user("go")] });
      expect([provider.seen.length, text, last?.type]).toEqual([1, "Half an ans", "error"]);
    }
  });

  test("is not asked again over a connection lost after the request left, which it may be charging for", async () => {
    let asked = 0;
    const socket = Bun.listen({
      hostname: "127.0.0.1",
      port: 0,
      socket: {
        data: (peer) => {
          asked += 1;
          peer.end();
        },
      },
    });
    const { last } = await runOf(llmOf("deepseek", `http://127.0.0.1:${socket.port}`), { messages: [user("go")] });
    socket.stop(true);
    expect([last?.type, asked]).toEqual(["error", 1]);
  });

  test("that cannot be reached at all is tried again", async () => {
    const unused = Bun.listen({ hostname: "127.0.0.1", port: 0, socket: { data: () => undefined } });
    const { port } = unused;
    unused.stop(true);
    const llm = llmOf("deepseek", `http://127.0.0.1:${port}`);
    const { last } = await runOf(llm, { messages: [user("go")] });
    expect(last?.type).toBe("error");
    expect(quiet.mock.calls.filter(([line]) => String(line).includes("asking again")).length).toBe(LlmCall.retries);
  });

  test("is waited for no longer than the run is: its stop, its time budget, and nobody left to read", async () => {
    const wait = busy(429, { "retry-after": "20" });
    for (const end of ["stop", "wallMs"] as const) {
      await using provider = fakeProvider("anthropic", [wait, { text: "too late" }]);
      const stop = new AbortController();
      const started = performance.now();
      if (end === "stop") setTimeout(() => stop.abort(), 100);
      const { last } = await runOf(llmOf("anthropic", provider.host), {
        messages: [user("go")],
        ...(end === "stop" ? { signal: stop.signal } : { budget: { wallMs: 100 } }),
      });
      expect(last).toMatchObject({ type: "done", stop: end === "stop" ? "aborted" : "budget" });
      expect(performance.now() - started).toBeLessThan(5_000);
      expect(provider.seen).toHaveLength(1);
    }
    await using provider = fakeProvider("anthropic", [busy(429, { "retry-after": "1" }), { text: "unread" }]);
    const reader = new AbortController();
    const plain = AgentService.prototype.runTurn.call(
      { llm: llmOf("anthropic", provider.host) } as unknown as AgentService,
      { messages: [user("go")], tools: [], context: [] },
      { signal: reader.signal },
    );
    setTimeout(() => reader.abort(), 50);
    await expect(plain).rejects.toThrow();
    await Bun.sleep(1_200);
    expect(provider.seen).toHaveLength(1);
  });
});

describe("an answer cut short", () => {
  const ended = async (wire: WireName, step: WireStep) => {
    await using provider = fakeProvider(wire, [step]);
    return await runOf(llmOf(wire, provider.host), { messages: [user("the dose?")] });
  };

  test("by its ceiling, a filter, a full context or its host is not a finished one, and its text is kept", async () => {
    const cuts: [WireName, string][] = [
      ["deepseek", "length"],
      ["deepseek", "content_filter"],
      ["deepseek", "insufficient_system_resource"],
      ["deepseek", "aborted"],
      ["deepseek", "abort"],
      ["deepseek", "repetition"],
      ["deepseek", "model_length"],
      ["deepseek", "max_tokens"],
      ["deepseek", "MAX_TOKENS"],
      ["deepseek", "SAFETY"],
      ["deepseek", "MALFORMED_FUNCTION_CALL"],
      ["deepseek", "function_call_filter: MALFORMED_FUNCTION_CALL"],
      ["deepseek", "guardrail_intervened"],
      ["deepseek", "sensitive"],
      ["deepseek", "network_error"],
      ["deepseek", "model_context_window_exceeded"],
      ["anthropic", "max_tokens"],
      ["anthropic", "model_context_window_exceeded"],
      ["anthropic", "pause_turn"],
      ["anthropic", "a_reason_of_next_year"],
    ];
    for (const [wire, stop] of cuts) {
      const { last, stored } = await ended(wire, { text: "The dose is", stop });
      expect([stop, last, stored.map(({ text }) => text)]).toEqual([
        stop,
        { type: "done", stop: "length", rounds: 1 },
        ["The dose is"],
      ]);
    }
    for (const [wire, stop] of [
      ["deepseek", "stop"],
      ["deepseek", "end_turn"],
      ["deepseek", "eos"],
      ["deepseek", "eos_token"],
      ["anthropic", "end_turn"],
      ["anthropic", "stop_sequence"],
    ] as const)
      expect((await ended(wire, { text: "5 ml.", stop })).last).toMatchObject({ stop: "end" });
    expect(quiet.mock.calls.filter(([line]) => String(line).includes("(eos"))).toEqual([]);
  });

  test("is not what a word of a chat-completions host's own says: its answer is whole and its calls run", async () => {
    for (const stop of ["complete", "normal", "STOP"])
      expect((await ended("deepseek", { text: "5 ml.", stop })).last).toMatchObject({ stop: "end" });
    await using provider = fakeProvider("deepseek", [
      { calls: [call("c1")], stop: "tool" },
      { text: "Read.", stop: "eos" },
    ]);
    const { last } = await runOf(llmOf("deepseek", provider.host), { messages: [user("read it")] });
    expect(last).toEqual({ type: "done", stop: "end", rounds: 2 });
    const broken = { calls: [{ ...call("c1"), args: '{"title": "a' }], stop: "complete" };
    expect((await ended("deepseek", broken)).last).toMatchObject({ stop: "length" });
  });

  test("is not what a model that declined gives: the run ends with the decline, on either wire", async () => {
    const shown = [{ role: "assistant", text: "First,", cut: true }];
    const declining: [WireName, WireStep, unknown[]][] = [
      ["deepseek", { refusal: "I can't help with that." }, []],
      ["deepseek", { text: "First,", refusal: "I can't help with that." }, shown],
      ["deepseek", { text: "First,", stop: "refusal" }, shown],
      ["anthropic", { text: "First,", stop: "refusal" }, shown],
    ];
    for (const [wire, step, kept] of declining) {
      const { last, stored } = await ended(wire, step);
      expect(last).toMatchObject({ type: "error", message: "agent.error.llmDeclined" });
      expect(stored).toEqual(kept as never);
    }
  });

  test("by a full context before a word was written is an overflow, which a run compacts and asks again", async () => {
    const full: WireStep = { think: "So much to", stop: "model_context_window_exceeded" };
    expect((await ended("anthropic", full)).last).toMatchObject({
      type: "error",
      message: "agent.error.contextOverflow",
    });
    const history = [user("first"), { role: "assistant" as const, text: "Yes." }, user("the dose?")];
    const compact = { at: 1_000_000, keep: 1 };
    const steps = [full, { text: "They asked for a dose." }, { text: "5 ml." }];
    await using provider = fakeProvider("anthropic", steps);
    const { events, text } = await runOf(llmOf("anthropic", provider.host), { messages: history, compact });
    expect(events.flatMap(({ type }) => (type === "usage" || type === "text" ? [] : [type]))).toEqual([
      "compacted",
      "done",
    ]);
    expect(text).toBe("5 ml.");
  });
});

describe("Claude's prompt cache", () => {
  const cost = (seen: { usage: { read: number; written: number; fresh: number } }[]) =>
    seen.map(({ usage }) => usage.read * 0.05 + usage.written * 1.25 + usage.fresh);
  const manyCalls = (at: number): WireStep => ({
    think: "Reading.",
    calls: Array.from({ length: 12 }, (_, idx) => call(`c${at}-${idx}`)),
  });

  test("is read by each round of a run for all the round before sent, however many calls that one made", async () => {
    await using provider = fakeProvider("anthropic", [manyCalls(1), manyCalls(2), manyCalls(3), { text: "Done." }]);
    await runOf(llmOf("anthropic", provider.host), { messages: [user("read it all")] });
    const sent = provider.seen.map(({ usage }) => usage.read + usage.written + usage.fresh);
    expect(provider.refusals()).toEqual([]);
    for (const [at, { usage }] of provider.seen.entries()) {
      expect(usage.read).toBe(at ? (sent[at - 1] ?? 0) : 0);
      expect(usage.fresh).toBe(0);
    }
    const uncached = sent.reduce((sum, size) => sum + size, 0);
    expect(cost(provider.seen).reduce((sum, size) => sum + size, 0)).toBeLessThan(uncached * 0.7);
  });

  test("is asked for on Anthropic's own host alone, and not beside a body of the app's own or by a summary", async () => {
    const marksOf = async (option: AnthropicLlmOption, tools: LlmTurnRequest["tools"] = [{ name: "readPage" }]) => {
      let sent = "";
      const asked = spyOn(globalThis, "fetch").mockImplementation((async (_url: string, init: { body: string }) => {
        sent = init.body;
        return Response.json({ content: [{ type: "text", text: "ok" }], stop_reason: "end_turn" });
      }) as unknown as typeof fetch);
      const llm = AnthropicLlm.of({ apiKey: "k", model: "m", ...option });
      await llm.chat({ messages: [user("hi")], tools, context: [] }).finally(() => asked.mockRestore());
      return sent.split("cache_control").length - 1;
    };
    const body: AnthropicLlmOption["body"] = (built) => built;
    expect(await marksOf({})).toBe(2);
    expect(await marksOf({ host: "https://api.anthropic.com/v1" })).toBe(2);
    expect(await marksOf({ cache: false })).toBe(0);
    expect(await marksOf({ host: "https://gateway.test/v1" })).toBe(0);
    expect(await marksOf({ host: "https://gateway.test/v1", cache: true })).toBe(2);
    expect(await marksOf({ body })).toBe(0);
    expect(await marksOf({ body, cache: true })).toBe(2);
    expect(await marksOf({}, [])).toBe(0);
  });
});
