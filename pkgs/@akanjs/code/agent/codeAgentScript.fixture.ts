import { afterAll, beforeAll } from "bun:test";
import path from "node:path";
import { isolateEnv, tempDirs } from "@akanjs/devkit/test/testHelpers";
import { type CodeAgentBuiltinTool, type CodeAgentEvent, codeAgentPresets, type CodeAgentProfile } from "../wire";
import { akanCodeDefaultModel } from "./akanCodeModel";
import { CodeAgent, type CodeAgentOptions } from "./CodeAgent";

type ScriptedCall = { name: string; args: object };

const chunk = (delta: object, finish: string | null = null) =>
  `data: ${JSON.stringify({
    id: "c1",
    object: "chat.completion.chunk",
    created: 0,
    model: akanCodeDefaultModel.id,
    choices: [{ index: 0, delta, finish_reason: finish }],
  })}\n\n`;

/** A model that makes the calls it is told to, one a reply, and says "ok" once they are used up. */
export const scriptedAgents = (prefix: string) => {
  isolateEnv();
  const makeTempRoot = tempDirs(prefix);
  const calls: ScriptedCall[] = [];
  let made = 0;
  let llm: ReturnType<typeof Bun.serve> | null = null;
  const reply = () => {
    const call = calls.shift();
    if (!call) return `${chunk({ role: "assistant", content: "ok" })}${chunk({}, "stop")}`;
    made += 1;
    const named = { name: call.name, arguments: JSON.stringify(call.args) };
    const tool = { index: 0, id: `call_${made}`, type: "function", function: named };
    return `${chunk({ role: "assistant", tool_calls: [tool] })}${chunk({}, "tool_calls")}`;
  };
  beforeAll(() => {
    llm = Bun.serve({
      port: 0,
      fetch: () => new Response(`${reply()}data: [DONE]\n\n`, { headers: { "content-type": "text/event-stream" } }),
    });
  });
  afterAll(() => llm?.stop(true));

  const open = async (root: string, profile: CodeAgentProfile, options: Partial<CodeAgentOptions> = {}) => {
    process.env.AKAN_CODE_HOME = path.join(root, "home");
    process.env.AKAN_CODE_PROXY_URL = `http://127.0.0.1:${llm?.port}/llm/{provider}/v1`;
    process.env.AKAN_CODE_PROXY_TOKEN = "test-token";
    const agent = await CodeAgent.create({ workspace: { workspaceRoot: root }, profile, ...options });
    const events: CodeAgentEvent[] = [];
    agent.on((event) => events.push(event));
    const all = <Type extends CodeAgentEvent["type"]>(type: Type) =>
      events.filter((event): event is Extract<CodeAgentEvent, { type: Type }> => event.type === type);
    const first = async <Type extends CodeAgentEvent["type"]>(type: Type) => {
      for (;;) {
        const [event] = all(type);
        if (event) return event;
        await Bun.sleep(5);
      }
    };
    return { agent, events, all, first };
  };

  const profileOf = (
    preset: keyof typeof codeAgentPresets,
    root: string,
    builtin: CodeAgentBuiltinTool[] = [],
  ): CodeAgentProfile => ({
    ...codeAgentPresets[preset](root),
    tools: { builtin, akan: false, mcp: "off", subagent: false, web: { fetch: false, search: false } },
    context: { projectFiles: false, skills: false },
  });

  return { calls, makeTempRoot, open, profileOf };
};
