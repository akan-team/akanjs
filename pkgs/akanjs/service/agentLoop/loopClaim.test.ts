import { describe, expect, test } from "bun:test";
import type { AgentTool, AgentToolsAdaptor } from "../predefinedAdaptor/agentTools.adaptor";
import type { AgentWireMessage, AgentWireToolCall, LlmTurnRequest } from "../predefinedAdaptor/llm.adaptor";
import { AgentLoop, type AgentLoopAnswer, type AgentLoopPort } from "./agentLoop";
import type { AgentLoopEvent, AgentLoopRemote, AgentLoopRequest } from "./agentLoopTypes";

const usage = { inputTokens: 100, outputTokens: 20, cachedTokens: 0 };
const catalogue: AgentTool[] = [
  { name: "readPage", parameters: {}, readOnly: true },
  { name: "payInvoice", parameters: {}, readOnly: false },
];
const callOf = (id: string, name: string, args: Record<string, unknown> = {}): AgentWireToolCall => ({
  id,
  name,
  args,
});
const calling = (...toolCalls: AgentWireToolCall[]): AgentLoopAnswer => ({
  text: "",
  toolCalls,
  stop: "toolUse",
  usage,
});
const saying = (text: string): AgentLoopAnswer => ({ text, toolCalls: [], stop: "end", usage });

const harness = (answers: AgentLoopAnswer[]) => {
  const requests: LlmTurnRequest[] = [];
  const ran: string[] = [];
  const tools: AgentToolsAdaptor = {
    listAs: async () => catalogue,
    callAs: async (_account, { id, name }) => {
      ran.push(id);
      await Bun.sleep(2);
      return { id, name, result: "ok" };
    },
  };
  const runTurn: AgentLoopPort["runTurn"] = async (request) => {
    requests.push(request);
    return answers.shift() ?? saying("the script ran out");
  };
  return { port: { tools, runTurn }, requests, ran };
};

const running = async (port: AgentLoopPort, extra: Partial<AgentLoopRequest> = {}) => {
  const stored: AgentWireMessage[] = [];
  const events: AgentLoopEvent[] = [];
  const request = {
    account: { id: "ann" },
    allow: catalogue.map((tool) => tool.name),
    messages: [{ role: "user", text: "go" }],
    untrusted: () => false,
    onMessage: (message: AgentWireMessage) => void stored.push(message),
    ...extra,
  } as AgentLoopRequest;
  for await (const event of new AgentLoop(port, request).run()) events.push(event);
  return { stored, events, last: events.at(-1) };
};

/** What an app's table of one unique row per call id answers. */
const table = () => {
  const rows = new Set<string>();
  return async ({ id }: AgentWireToolCall) => {
    await Bun.sleep(1);
    if (rows.has(id)) return false;
    rows.add(id);
    return true;
  };
};

const parked: AgentWireMessage[] = [
  { role: "user", text: "pay it" },
  { role: "assistant", toolCalls: [callOf("c1", "payInvoice"), callOf("c2", "payInvoice")] },
];

describe("AgentLoop claim", () => {
  test("an approval answered twice at once runs its calls once, and the run that came second stops there", async () => {
    const { port, ran, requests } = harness([saying("Paid.")]);
    const claim = table();
    const resume = () => running(port, { messages: parked, approve: () => "allow", claim });
    const both = await Promise.all([resume(), resume()]);
    expect(ran).toEqual(["c1", "c2"]);
    expect(requests).toHaveLength(1);
    const first = both.find(({ last }) => last?.type === "done" && last.stop === "end");
    const second = both.find((run) => run !== first);
    expect(first?.stored.map(({ role }) => role)).toEqual(["tool", "tool", "assistant"]);
    expect(second?.stored).toEqual([]);
    expect(second?.events.slice(-2)).toEqual([
      { type: "awaiting", call: callOf("c1", "payInvoice"), claimed: true },
      { type: "done", stop: "awaiting", rounds: 0 },
    ]);
  });

  test("without it both runs run them, as the loop knows of no other run", async () => {
    const { port, ran } = harness([]);
    const resume = () => running(port, { messages: parked, approve: () => "allow" });
    await Promise.all([resume(), resume()]);
    expect(ran.toSorted()).toEqual(["c1", "c1", "c2", "c2"]);
  });

  test("it is asked right before each call runs, with its tool, and never for one the run does not run", async () => {
    const batch = calling(
      callOf("c1", "readPage"),
      callOf("denied", "payInvoice"),
      callOf("made-up", "sendMail"),
      callOf("kit", "openToolkit", { name: "money" }),
      callOf("c2", "payInvoice"),
      callOf("held", "payInvoice"),
    );
    const { port, ran } = harness([batch]);
    const asked: unknown[] = [];
    const { last } = await running(port, {
      toolkits: { money: { description: "Pay.", tools: [] } },
      approve: ({ id }) => (id === "held" ? "defer" : id === "denied" ? { deny: "no" } : "allow"),
      claim: ({ id }, { tool }) => {
        asked.push([id, tool.name, [...ran]]);
        return true;
      },
    });
    expect(asked).toEqual([
      ["c1", "readPage", []],
      ["c2", "payInvoice", ["c1"]],
    ]);
    expect(ran).toEqual(["c1", "c2"]);
    expect(last).toMatchObject({ type: "done", stop: "awaiting" });
  });

  test("a claim that answers anything but true runs nothing, one that throws ends the run, and one stuck is left", async () => {
    const none = harness([calling(callOf("c1", "payInvoice"))]);
    const unsaid = await running(none.port, { claim: () => undefined as unknown as boolean });
    expect(unsaid.last).toMatchObject({ type: "done", stop: "awaiting" });

    const failing = harness([calling(callOf("c1", "payInvoice"))]);
    const failed = await running(failing.port, { claim: () => Promise.reject(new Error("the table is down")) });
    expect(failed.last).toMatchObject({ type: "error", message: "the table is down" });
    expect(failed.stored.map(({ role }) => role)).toEqual(["assistant"]);

    const stuck = harness([calling(callOf("c1", "payInvoice"))]);
    const left = running(stuck.port, { claim: () => new Promise<boolean>(() => undefined), budget: { wallMs: 5 } });
    expect((await Promise.race([left, Bun.sleep(500)]))?.last).toMatchObject({ type: "done", stop: "budget" });
    expect([...none.ran, ...failing.ran, ...stuck.ran]).toEqual([]);
  });

  test("a call into a remote is claimed too", async () => {
    const called: string[] = [];
    const shop: AgentLoopRemote = {
      name: "shop",
      description: "A shop.",
      list: async () => [{ name: "refund", parameters: {}, readOnly: false }],
      call: async (tool) => {
        called.push(tool);
        return { result: "ok" };
      },
    };
    const open = calling(callOf("o1", "openToolkit", { name: "shop" }));
    const { port } = harness([open, calling(callOf("r1", "shop.refund"))]);
    const { events } = await running(port, { remotes: [shop], approve: () => "allow", claim: ({ id }) => id !== "r1" });
    expect(called).toEqual([]);
    expect(events.at(-2)).toMatchObject({ type: "awaiting", call: { id: "r1" }, claimed: true });
  });

  test("a call id the model used before is made its own, so a claim by id never refuses a call nobody ran", async () => {
    const script = () => [
      calling(callOf("call_0", "readPage"), callOf("call_0", "payInvoice")),
      calling(callOf("call_0", "payInvoice")),
      saying("Done."),
    ];
    const claimed = harness(script());
    const { stored, last } = await running(claimed.port, { claim: table() });
    expect(last).toMatchObject({ type: "done", stop: "end" });
    expect(claimed.ran[0]).toBe("call_0");
    expect(new Set(claimed.ran).size).toBe(3);
    const calls = stored.flatMap(({ toolCalls = [] }) => toolCalls.map(({ id }) => id));
    const results = stored.flatMap(({ toolResults = [] }) => toolResults.map(({ id }) => id));
    expect(calls).toEqual(claimed.ran);
    expect(results).toEqual(claimed.ran);

    const plain = harness(script());
    await running(plain.port);
    expect(plain.ran).toEqual(["call_0", "call_0", "call_0"]);
  });
});
