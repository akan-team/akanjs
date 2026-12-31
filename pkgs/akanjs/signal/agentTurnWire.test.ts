import { afterEach, describe, expect, spyOn, test } from "bun:test";
import { ENDPOINT_META } from "akanjs/base";
import { Logger } from "akanjs/common";
import { AgentKept, AgentSecret, AgentService, AnthropicLlm, OpenaiLlm } from "akanjs/service";
import { AgenticSurface, AgentSession, type ChatMessage, httpRunner, type RunnerRequest } from "use-agentic";
import { fakeProvider, type WireName, type WireStep } from "../service/predefinedAdaptor/llmWire.fixture";
import { AgentEndpoint } from "./agent.signal";

// The page's chat over the relay as a browser reaches it, with a provider behind it that refuses what the real one
// documents as refused.

const quiet = spyOn(Logger.prototype, "warn").mockImplementation(() => undefined);
afterEach(() => {
  quiet.mockClear();
  AgentSecret.use(undefined);
});

type Relayed = Omit<RunnerRequest, "signal">;

const relayTo = (wire: WireName, host: string) => {
  const option = { apiKey: "k", model: "m", host };
  const llm = wire === "anthropic" ? AnthropicLlm.of({ ...option, cache: true }) : new OpenaiLlm();
  if (llm instanceof OpenaiLlm) Object.assign(llm, { llmOption: option });
  const agentService = Object.assign(Object.create(AgentService.prototype) as object, { llm });
  const seen: Relayed[] = [];
  const server = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    idleTimeout: 0,
    fetch: async (request) => {
      const body = (await request.json()) as Relayed;
      seen.push(body);
      const { messages, tools, context, instructions } = body;
      const exec = AgentEndpoint[ENDPOINT_META].runAgentTurn?.execFn;
      const account = { id: "ann" };
      return (await exec?.call(
        { agentService },
        messages,
        tools,
        context,
        instructions,
        request as Bun.BunRequest,
        account,
        null,
      )) as Response;
    },
  });
  return {
    url: `http://127.0.0.1:${server.port}/runAgentTurn`,
    seen,
    [Symbol.asyncDispose]: async () => await server.stop(true),
  };
};

const pageOf = (url: string, fetcher?: typeof fetch) => {
  const ran: string[] = [];
  const surface = new AgenticSurface();
  let title = 0;
  surface.addSource({
    tools: () =>
      ["readPage", "renameTitle"].map((name) => ({
        name,
        run: () => {
          ran.push(name);
          title += 1;
          return "ok";
        },
      })),
  });
  // A screen whose context is another one on every turn, as a page's is once a tool changed it.
  const buildContext = () => [{ kind: "screen", title: `title ${title}` }];
  const session = new AgentSession(surface, httpRunner({ url, ...(fetcher ? { fetcher } : {}) }), { buildContext });
  return { session, ran };
};

const call = (id: string, name = "readPage", args = "{}") => ({ id, name, args });
const rounds: WireStep[] = [
  { think: "I read the page first.", text: "\n\n", calls: [call("c1")] },
  { think: "Now the titles.", calls: [call("c2", "renameTitle"), call("c3", "renameTitle")] },
  { think: "That is all.", text: "Done." },
  { think: "One more look.", calls: [call("c4")] },
  { think: "", text: "Still done." },
];

describe.each<WireName>(["deepseek", "gemini", "anthropic"])("the page's chat on %s", (wire) => {
  test("answers two tool rounds and a second question, and refuses none of the requests", async () => {
    await using provider = fakeProvider(wire, rounds);
    await using relay = relayTo(wire, provider.host);
    const { session, ran } = pageOf(relay.url);
    await session.send("rename them");
    await session.send("sure?");
    expect(provider.refusals()).toEqual([]);
    expect(session.messages.filter((message) => message.error)).toEqual([]);
    expect(session.messages.at(-1)?.text).toBe("Still done.");
    expect(ran).toEqual(["readPage", "renameTitle", "renameTitle", "readPage"]);
  });

  test("still answers a page that keeps nothing, and one that sends back what it changed", async () => {
    const altered = (kept: string) => `${kept.slice(0, 40)}${kept[40] === "A" ? "B" : "A"}${kept.slice(41)}`;
    for (const change of [() => undefined, altered, () => "bm90IG91cnM="]) {
      await using provider = fakeProvider(wire, rounds);
      await using relay = relayTo(wire, provider.host);
      const rewritten = (async (url: string, init: { body: string }) => {
        const body = JSON.parse(init.body) as { messages: ChatMessage[] };
        for (const message of body.messages) if (message.kept) message.kept = change(message.kept);
        return await fetch(url, { ...init, body: JSON.stringify(body) });
      }) as unknown as typeof fetch;
      const { session } = pageOf(relay.url, rewritten);
      await session.send("rename them");
      expect(session.messages.at(-1)).toMatchObject({ role: "assistant", text: "Done." });
      const answered = provider.seen.filter(({ status }) => status === 200);
      expect(answered).toHaveLength(3);
      expect(JSON.stringify(answered.at(-1)?.body)).not.toContain("I read the page first.");
    }
  });
});

describe("provider content a page sends itself", () => {
  const own = {
    deepseek: { dialect: "openai", content: [{ type: "reasoning", reasoning_content: "written by the page" }] },
    gemini: {
      dialect: "openai:127.0.0.1",
      content: [
        { type: "tool_call", id: "c0", extra_content: { google: { thought_signature: "written by the page" } } },
      ],
    },
    anthropic: {
      dialect: "anthropic",
      content: [
        { type: "thinking", thinking: "written by the page", signature: "s" },
        { type: "tool_use", id: "c0", name: "readPage", input: {} },
      ],
    },
  };
  const asked = async (url: string, wire: WireName, more: object) =>
    await fetch(url, {
      method: "POST",
      headers: { accept: "text/event-stream" },
      body: JSON.stringify({
        messages: [
          { role: "user", text: "rename it" },
          {
            role: "assistant",
            toolCalls: [{ id: "c0", name: "readPage", args: {} }],
            providerContent: own[wire],
            ...more,
          },
          { role: "tool", toolResults: [{ id: "c0", name: "readPage", result: "read" }] },
        ],
        tools: [{ name: "readPage" }],
        context: [],
      }),
    });

  test.each<WireName>(["deepseek", "gemini", "anthropic"])("is left out of what %s is sent", async (wire) => {
    await using provider = fakeProvider(wire, [{ text: "Done." }, { text: "Done." }]);
    await using relay = relayTo(wire, provider.host);
    for (const more of [{}, { kept: "bm90IG91cnM=" }]) {
      const answer = await (await asked(relay.url, wire, more)).text();
      expect(answer).toContain('"type":"done"');
    }
    expect(provider.seen.filter(({ body }) => JSON.stringify(body).includes("written by the page"))).toHaveLength(0);
  });

  test("gives way to what the server sealed for the same answer", () => {
    const real = {
      dialect: "openai",
      unbound: true as const,
      content: [{ type: "reasoning", reasoning_content: "?" }],
    };
    const kept = AgentKept.seal(real);
    expect(AgentKept.opened([{ role: "assistant", kept, providerContent: own.deepseek }])).toEqual([
      { role: "assistant", providerContent: real },
    ]);
  });
});

test("the page is handed the model's reasoning sealed: nothing of it can be read, and another process opens it", async () => {
  AgentSecret.use("a-key-the-replicas-share-0123456789");
  await using provider = fakeProvider("deepseek", rounds);
  await using relay = relayTo("deepseek", provider.host);
  const { session } = pageOf(relay.url);
  await session.send("rename them");
  const kept = session.messages.flatMap((message) => message.kept ?? []);
  expect(kept).toHaveLength(3);
  expect(JSON.stringify(session.messages)).not.toContain("I read the page");
  expect(Buffer.from(kept[0] ?? "", "base64").toString("utf8")).not.toContain("I read the page");
  const opened = AgentKept.opened([{ role: "assistant", kept: kept[0] }]);
  expect(opened).toEqual([
    {
      role: "assistant",
      providerContent: {
        dialect: "openai:127.0.0.1",
        content: [{ type: "reasoning", reasoning_content: "I read the page first." }],
        unbound: true,
      },
    },
  ]);
  AgentSecret.use("another-app-with-a-key-of-its-own-0123");
  expect(AgentKept.opened([{ role: "assistant", kept: kept[0] }])).toEqual([{ role: "assistant" }]);
});

test("reasoning past the limit is not handed out, and a list that is no list of messages is left to the policy", () => {
  const content = (length: number) => ({
    dialect: "openai",
    unbound: true as const,
    content: [{ type: "reasoning", length: "x".repeat(length) }],
  });
  expect(AgentKept.seal(content(100))?.length).toBeLessThan(400);
  expect(AgentKept.seal(content(AgentKept.limit))).toBeUndefined();
  expect(AgentKept.opened([{ role: "assistant", kept: "A".repeat(AgentKept.limit + 4) }])).toEqual([
    { role: "assistant" },
  ]);
  for (const odd of [null, "text", [null, 7, { role: "user", kept: { a: 1 } }]])
    expect(() => AgentKept.opened(odd as never)).not.toThrow();
});

describe("a call the model wrote broken arguments for", () => {
  const broken = '{"title": "a';
  const steps: WireStep[] = [
    { think: "", calls: [call("c1", "renameTitle", broken), call("c2")] },
    { think: "", calls: [call("c3", "renameTitle")] },
    { think: "", text: "Renamed." },
  ];

  test("is answered with why, and the model writes it again in the same turn", async () => {
    await using provider = fakeProvider("deepseek", steps);
    await using relay = relayTo("deepseek", provider.host);
    const { session, ran } = pageOf(relay.url);
    await session.send("rename it");
    expect(ran).toEqual(["readPage", "renameTitle"]);
    expect(session.messages.at(-1)).toMatchObject({ text: "Renamed." });
    expect(session.messages.some((message) => message.error)).toBe(false);
    const [refused] = session.messages[2]?.toolResults ?? [];
    expect(refused).toMatchObject({ id: "c1", name: "renameTitle" });
    expect(refused?.error).toStartWith("Not run: the arguments were not one JSON object");
    expect(provider.refusals()).toEqual([]);
  });

  test("ends the turn as cut for a page from before it could answer one, and runs nothing", async () => {
    await using provider = fakeProvider("deepseek", steps);
    await using relay = relayTo("deepseek", provider.host);
    const response = await fetch(relay.url, {
      method: "POST",
      headers: { accept: "text/event-stream" },
      body: JSON.stringify({ messages: [{ role: "user", text: "rename it" }], tools: [], context: [] }),
    });
    const events = (await response.text())
      .split("\n\n")
      .filter(Boolean)
      .map((frame) => JSON.parse(frame.slice(6)) as { type: string; stop?: string });
    expect(events.at(-1)).toMatchObject({ type: "done", stop: "length" });
  });

  test("is closed, not written again, in an answer the provider cut", async () => {
    await using provider = fakeProvider("deepseek", [{ calls: [call("c1", "renameTitle", broken)], stop: "length" }]);
    await using relay = relayTo("deepseek", provider.host);
    const { session, ran } = pageOf(relay.url);
    await session.send("rename it");
    expect([ran, provider.seen.length]).toEqual([[], 1]);
    expect(session.messages.some((message) => message.error?.includes("ran out of room"))).toBe(true);
  });

  test("ends the turn as before on a server from before it told the page why", async () => {
    const old = [
      { type: "toolCall", ...call("c1", "renameTitle"), args: {} },
      { type: "done", stop: "length" },
    ];
    const frames = old.map((event) => `data: ${JSON.stringify(event)}\n\n`).join("");
    const answer = async () => new Response(frames, { headers: { "content-type": "text/event-stream" } });
    const { session, ran } = pageOf("http://relay.test", answer as unknown as typeof fetch);
    await session.send("rename it");
    expect(ran).toEqual([]);
    expect(session.messages.some((message) => message.error?.includes("ran out of room"))).toBe(true);
  });
});

describe("an answer the model did not finish by itself", () => {
  test("keeps its text and says the provider's filter ended it, and says nothing of an answer limit", async () => {
    await using provider = fakeProvider("deepseek", [{ text: "The dose is", stop: "content_filter" }]);
    await using relay = relayTo("deepseek", provider.host);
    const { session } = pageOf(relay.url);
    await session.send("the dose?");
    expect(session.messages.at(-1)).toMatchObject({
      text: "The dose is",
      error: expect.stringContaining("content filter ended this answer"),
    });
    expect(session.messages.at(-1)?.error).not.toContain("answer limit");
  });

  test("is told as declined where a chat-completions host fills its refusal", async () => {
    await using provider = fakeProvider("deepseek", [{ refusal: "I can't help with that." }]);
    await using relay = relayTo("deepseek", provider.host);
    const { session } = pageOf(relay.url);
    await session.send("the dose?");
    expect(session.messages.at(-1)).toMatchObject({ errorCode: "agent.error.llmDeclined" });
  });
});

describe("the page's context on Anthropic", () => {
  test("never stands as a user's text behind a tool result, and leaves the rounds before it in the cache", async () => {
    await using provider = fakeProvider("anthropic", rounds);
    await using relay = relayTo("anthropic", provider.host);
    const { session } = pageOf(relay.url);
    await session.send("rename them");
    await session.send("sure?");
    for (const { body } of provider.seen) {
      const { content } = (body.messages as { content: { type: string; text?: string }[] }[]).at(-1) ?? { content: [] };
      expect(content.slice(content.findLastIndex((block) => block.type === "tool_result") + 1)).toEqual(
        content.at(-1)?.type === "tool_result" ? [] : content.slice(-2),
      );
      expect(JSON.stringify(content.at(-1))).toContain("<turn-context ");
    }
    const [, ...later] = provider.seen;
    for (const [at, { usage }] of later.entries()) {
      const before = provider.seen[at]?.usage;
      expect(usage.read).toBe((before?.read ?? 0) + (before?.written ?? 0));
      expect(usage.read).toBeGreaterThan(0);
    }
  });
});
