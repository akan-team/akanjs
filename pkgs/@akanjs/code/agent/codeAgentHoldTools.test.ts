import { afterAll, beforeAll, expect, test } from "bun:test";
import { existsSync } from "node:fs";
import path from "node:path";
import { isolateEnv, tempDirs } from "@akanjs/devkit/test/testHelpers";
import { type CodeAgentEvent, codeAgentPresets } from "../wire";
import { akanCodeDefaultModel } from "./akanCodeModel";
import { CodeAgent } from "./CodeAgent";

isolateEnv();
const makeTempRoot = tempDirs("akan-code-hold-");

const chunk = (delta: object, finish: string | null = null) =>
  `data: ${JSON.stringify({
    id: "c1",
    object: "chat.completion.chunk",
    created: 0,
    model: akanCodeDefaultModel.id,
    choices: [{ index: 0, delta, finish_reason: finish }],
  })}\n\n`;
const call = { name: "write", arguments: JSON.stringify({ path: "note.txt", content: "hi\n" }) };
const asksToWrite = `${chunk({ role: "assistant", tool_calls: [{ index: 0, id: "w", type: "function", function: call }] })}${chunk({}, "tool_calls")}`;
const answers = `${chunk({ role: "assistant", content: "Written." })}${chunk({}, "stop")}`;

let llm: ReturnType<typeof Bun.serve>;
beforeAll(() => {
  llm = Bun.serve({
    port: 0,
    fetch: async (request) => {
      const written = (await request.text()).includes('"role":"tool"');
      return new Response(`${written ? answers : asksToWrite}data: [DONE]\n\n`, {
        headers: { "content-type": "text/event-stream" },
      });
    },
  });
});
afterAll(() => llm.stop(true));

const createAgent = async () => {
  const root = await makeTempRoot();
  process.env.AKAN_CODE_HOME = path.join(root, "home");
  process.env.AKAN_CODE_PROXY_URL = `http://127.0.0.1:${llm.port}/llm/{provider}/v1`;
  process.env.AKAN_CODE_PROXY_TOKEN = "test-token";
  const agent = await CodeAgent.create({
    workspace: { workspaceRoot: root },
    profile: codeAgentPresets.office(root),
    sessionDir: path.join(root, "sessions"),
  });
  const events: CodeAgentEvent[] = [];
  const asked = Promise.withResolvers<void>();
  agent.on((event) => {
    events.push(event);
    if (event.type === "tool_start") asked.resolve();
  });
  return { agent, events, asked: asked.promise, note: path.join(root, "note.txt") };
};

test("no tool runs until what it was told to wait for is over", async () => {
  const { agent, asked, note } = await createAgent();
  try {
    const checkpoint = Promise.withResolvers<void>();
    agent.changes.holdTools(checkpoint.promise);
    const turn = agent.prompt("write a note");
    await asked;
    await Bun.sleep(200);
    expect(existsSync(note)).toBe(false);
    checkpoint.reject(new Error("no checkpoint, no reason to stop"));
    await turn;
    await agent.waitForIdle();
    expect(existsSync(note)).toBe(true);
  } finally {
    agent.dispose();
  }
}, 30_000);

test("a turn stopped while its tool waits ends at once, and the tool never runs", async () => {
  const { agent, asked, events, note } = await createAgent();
  try {
    agent.changes.holdTools(new Promise(() => {}));
    const turn = agent.prompt("write a note");
    await asked;
    await agent.abort();
    await turn;
    expect(existsSync(note)).toBe(false);
    expect(events.find((event) => event.type === "turn_end")).toMatchObject({ stopReason: "aborted" });
  } finally {
    agent.dispose();
  }
}, 30_000);
