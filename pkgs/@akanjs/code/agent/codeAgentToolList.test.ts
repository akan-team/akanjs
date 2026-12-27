import { expect, test } from "bun:test";
import type { InlineExtension, ToolDefinition } from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";
import type { CodeAgentOptions } from "./CodeAgent";
import { scriptedAgents } from "./codeAgentScript.fixture";

const { calls, makeTempRoot, open, profileOf } = scriptedAgents("akan-code-tools-");
const toolNamed = (name: string): ToolDefinition => ({
  name,
  label: name,
  description: name,
  parameters: Type.Object({}),
  execute: async () => ({ content: [{ type: "text", text: `${name} ran` }], details: undefined }),
});
const hostTools: InlineExtension = { name: "host-tools", factory: (pi) => pi.registerTool(toolNamed("host_tool")) };
const sessionTools = ["session_search", "session_read", "list_peers", "send_peer_message", "ask_user"];

const toolsOf = async (options: Partial<CodeAgentOptions>, sandbox?: "workspace-write") => {
  const root = await makeTempRoot();
  const profile = { ...profileOf("local", root, ["read", "bash", "write"]), ...(sandbox ? { sandbox } : {}) };
  const { agent } = await open(root, profile, options);
  agent.dispose();
  return agent.info.tools;
};

test("a session has the profile's tools, its own, then the ones its host names", async () => {
  expect(await toolsOf({})).toEqual(["read", "bash", "write", ...sessionTools]);
  expect(await toolsOf({ extensions: [hostTools] })).not.toContain("host_tool");
  expect(await toolsOf({ extensions: [hostTools], toolNames: ["host_tool"] })).toEqual([
    "read",
    "bash",
    "write",
    ...sessionTools,
    "host_tool",
  ]);
});

test("under a sandbox bash is a tool of ours in place of the engine's, beside the ones a host hands over", async () => {
  const handed = { customTools: [toolNamed("handed_tool")], toolNames: ["handed_tool"] };
  expect(await toolsOf(handed, "workspace-write")).toEqual(["read", "write", "bash", ...sessionTools, "handed_tool"]);
});

test("a tool a host hands over runs", async () => {
  const root = await makeTempRoot();
  const { agent, all } = await open(root, profileOf("local", root), {
    customTools: [toolNamed("handed_tool")],
    toolNames: ["handed_tool"],
  });
  try {
    calls.push({ name: "handed_tool", args: {} });
    await agent.prompt("go");
    await agent.waitForIdle();
    expect(all("tool_end")).toMatchObject([{ outcome: "ok", output: "handed_tool ran" }]);
  } finally {
    agent.dispose();
  }
}, 20_000);
