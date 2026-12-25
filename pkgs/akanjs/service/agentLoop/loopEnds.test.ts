import { afterEach, describe, expect, test } from "bun:test";
import { AgentAccounts } from "../agentAccounts";
import { AgentMeter } from "../agentMeter";
import { AgentRelayPolicy } from "../agentRelayPolicy";
import type { AgentTool, AgentToolsAdaptor, AgentToolsCaller } from "../predefinedAdaptor/agentTools.adaptor";
import type { AgentWireToolCall, LlmTurnRequest } from "../predefinedAdaptor/llm.adaptor";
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

const endOf = async (port: AgentLoopPort, request: AgentLoopRequest, ms = 1_000) => {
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
