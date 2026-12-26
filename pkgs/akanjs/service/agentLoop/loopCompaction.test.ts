import { describe, expect, test } from "bun:test";
import { Err } from "akanjs/dictionary";
import type { AgentTool } from "../predefinedAdaptor/agentTools.adaptor";
import type { AgentWireMessage, LlmTurnRequest } from "../predefinedAdaptor/llm.adaptor";
import { AgentLoop, type AgentLoopAnswer, type AgentLoopPort } from "./agentLoop";
import type { AgentLoopEvent, AgentLoopRequest } from "./agentLoopTypes";
import { LoopCompaction } from "./loopCompaction";

const readOrder: AgentTool = { name: "readOrder", parameters: {}, readOnly: true };
const usage = { inputTokens: 100, outputTokens: 20, cachedTokens: 0 };
const isSummary = (request: LlmTurnRequest) => request.instructions === LoopCompaction.instruction;
const sizeOf = ({ messages }: LlmTurnRequest) => JSON.stringify(messages).length;

/** An 18,000 character answer whose one fact sits past its opening. */
const orderOf = (id: number) => {
  const fact = `order ${id} ships on day ${id * 7}.`;
  return `${"header ".repeat(400)}${fact}${" filler".repeat(3_000)}`.slice(0, 18_000);
};

const runOf = async (
  turn: (request: LlmTurnRequest) => AgentLoopAnswer,
  request: Pick<AgentLoopRequest, "compact" | "maxRounds"> & Partial<Pick<AgentLoopRequest, "messages">>,
) => {
  const requests: LlmTurnRequest[] = [];
  const port: AgentLoopPort = {
    tools: {
      listAs: async () => [readOrder],
      callAs: async (_account, { id, name, args }) => ({ id, name, result: orderOf(Number(args.id)) }),
    },
    runTurn: async (asked) => {
      requests.push(asked);
      return turn(asked);
    },
  };
  const events: AgentLoopEvent[] = [];
  const asked: AgentLoopRequest = {
    account: { id: "ann" },
    allow: ["readOrder"],
    messages: [{ role: "user", text: "When does each order ship?" }],
    ...request,
  };
  for await (const event of new AgentLoop(port, asked).run()) events.push(event);
  return { requests, events };
};

describe("AgentLoop summary of a long run", () => {
  test("is written from a quarter of `at`, shared over the results, each cut one said to be cut", async () => {
    let read = 0;
    const { requests, events } = await runOf(
      (request) => {
        if (isSummary(request)) return { text: "## Request\nShip dates.", toolCalls: [], stop: "end", usage };
        if (read === 24) return { text: "Done.", toolCalls: [], stop: "end", usage };
        read += 1;
        const call = { id: `c${read}`, name: "readOrder", args: { id: read } };
        return { text: "", toolCalls: [call], stop: "toolUse", usage };
      },
      { compact: { at: 90_000 }, maxRounds: 40 },
    );
    const at = requests.findIndex(isSummary);
    const digest = requests[at]?.messages[0]?.text ?? "";
    const summarized = digest.match(/\[result readOrder: /g)?.length ?? 0;
    expect(requests.filter(isSummary)).toHaveLength(1);
    expect(sizeOf(requests[at - 1] as LlmTurnRequest)).toBeGreaterThan(300_000);
    expect(digest.length).toBeGreaterThan(88_000);
    expect(digest.length).toBeLessThanOrEqual(90_000);
    expect(summarized).toBeGreaterThan(10);
    for (let id = 1; id <= summarized; id += 1) expect(digest).toContain(`order ${id} ships on day ${id * 7}.`);
    expect(digest.match(/\(cut, 18002 characters in all\)/g)).toHaveLength(summarized);
    expect(sizeOf(requests[at + 1] as LlmTurnRequest)).toBeLessThan(80_000);
    expect(events.at(-1)).toMatchObject({ type: "done", stop: "end" });
  });

  test("stays a quarter of a request the model refused, however large `at` is", async () => {
    const messages: AgentWireMessage[] = Array.from({ length: 12 }, (_, id): AgentWireMessage[] => [
      { role: "assistant", toolCalls: [{ id: `c${id}`, name: "readOrder", args: { id } }] },
      { role: "tool", toolResults: [{ id: `c${id}`, name: "readOrder", result: orderOf(id) }] },
    ]).flat();
    const { requests, events } = await runOf(
      (request) => {
        if (sizeOf(request) > 200_000) throw new Err("agent.error.contextOverflow");
        return { text: "Fine.", toolCalls: [], stop: "end", usage };
      },
      {
        messages: [{ role: "user", text: "go" }, ...messages, { role: "user", text: "and now?" }],
        compact: { at: 5_000_000 },
      },
    );
    const [refused, summary] = requests as [LlmTurnRequest, LlmTurnRequest];
    expect(isSummary(summary)).toBe(true);
    expect(sizeOf(summary) / sizeOf(refused)).toBeGreaterThan(0.2);
    expect(sizeOf(summary) / sizeOf(refused)).toBeLessThan(0.27);
    expect(events.at(-1)).toMatchObject({ type: "done", stop: "end" });
  });

  test("asks for the same headings each time, and keeps a short run's summary as short as it was", () => {
    const headings = ["Request", "Constraints", "Facts", "Done", "Errors", "Remaining"];
    for (const heading of headings) expect(LoopCompaction.instruction).toContain(`\n## ${heading}\n`);
    const messages: AgentWireMessage[] = [
      { role: "tool", toolResults: [{ id: "c", name: "readOrder", result: orderOf(1) }] },
    ];
    expect(LoopCompaction.digest(messages, 700).length).toBeLessThan(500);
  });
});
