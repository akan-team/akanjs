import { afterAll, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { akanCodePaths } from "@akanjs/devkit/codeAgent";
import { WorkspaceExecutor } from "@akanjs/devkit/executors";
import { isolateEnv, tempDirs } from "@akanjs/devkit/test/testHelpers";
import { type CodeAgentEvent, codeAgentPresets, type CodeAgentProfile } from "../wire";
import { akanCodeDefaultModel } from "./akanCodeModel";
import { CodeAgent, type CodeAgentOptions } from "./CodeAgent";
import { CodeAgentRpcHost } from "./CodeAgentRpcHost";

isolateEnv();
const makeTempRoot = tempDirs("akan-code-tasks-");

interface ChatBody {
  model?: string;
  messages: { role: string; content: unknown }[];
  tools?: { function: { name: string } }[];
}

const chunk = (delta: object, finish: string | null = null) =>
  `data: ${JSON.stringify({
    id: "c1",
    object: "chat.completion.chunk",
    created: 0,
    model: akanCodeDefaultModel.id,
    choices: [{ index: 0, delta, finish_reason: finish }],
  })}\n\n`;

let calls = 0;
const say = (text: string) => `${chunk({ role: "assistant", content: text })}${chunk({}, "stop")}data: [DONE]\n\n`;
const call = (name: string, args: object) => {
  calls += 1;
  const toolCall = {
    index: 0,
    id: `call_${calls}`,
    type: "function",
    function: { name, arguments: JSON.stringify(args) },
  };
  return `${chunk({ role: "assistant", tool_calls: [toolCall] }, "tool_calls")}data: [DONE]\n\n`;
};

const textOf = (content: unknown): string =>
  typeof content === "string"
    ? content
    : Array.isArray(content)
      ? content.map((part) => (part as { text?: string }).text ?? "").join("")
      : "";

// The child is told apart by the one tool only a background task has.
const isChild = (body: ChatBody) => !!body.tools?.some((tool) => tool.function.name === "tell_main");
const lastOf = (body: ChatBody) => body.messages.at(-1) ?? { role: "", content: "" };

let llm: ReturnType<typeof Bun.serve>;
let childGate: Promise<void> = Promise.resolve();
let releaseChild: () => void = () => {};
let mainBodies: ChatBody[] = [];
let childBodies: ChatBody[] = [];
let childWaiting = 0;
let testRoot = "";
// A message is only steered into a task whose turn is live, which is when its model call is out.
const childAtWork = async (count = 1) => {
  for (let waited = 0; waited < 400 && childWaiting < count; waited += 1) await Bun.sleep(10);
};
const holdChild = () => {
  childGate = new Promise<void>((resolve) => {
    releaseChild = resolve;
  });
};

const toolsOf = (body: ChatBody | undefined) => (body?.tools ?? []).map((tool) => tool.function.name).sort();
const systemOf = (body: ChatBody | undefined) => textOf(body?.messages[0]?.content);

const childReply = async (body: ChatBody) => {
  if (systemOf(body).includes(testRoot)) childBodies.push(body);
  const last = lastOf(body);
  const text = textOf(last.content);
  if (last.role === "tool") return say("final report");
  if (text.includes("Message from the main session")) return call("tell_main", { message: "half done" });
  if (text.includes("attach the invoice")) return say("second report");
  // A task an earlier test left running can still call the model once this test has begun.
  if (textOf(body.messages[0]?.content).includes(testRoot)) childWaiting += 1;
  await childGate;
  return say("child report");
};

const mainReply = (body: ChatBody) => {
  mainBodies.push(body);
  const last = lastOf(body);
  const text = textOf(last.content);
  if (last.role === "tool") return say("noted");
  if (text.includes("start two"))
    return call("task", { description: "second look", prompt: "look again", type: "explore", background: true });
  if (text.includes("start"))
    return call("task", { description: "count files", prompt: "count them", type: "explore", background: true });
  if (text.includes("stop it")) return call("task_stop", { taskId: "task-1" });
  if (text.includes("ask it")) return call("task_message", { taskId: "task-1", message: "how far?" });
  if (text.includes("follow up")) return call("task_message", { taskId: "task-1", message: "attach the invoice too" });
  if (text.includes("delegate"))
    return call("task", { description: "edit a file", prompt: "write it", type: "code", background: true });
  if (text.includes("2+2")) return say("4");
  if (text.includes("Its report")) return say("the task reported");
  if (text.includes("Message from background task")) return say("it is half done");
  return say("ok");
};

beforeAll(() => {
  llm = Bun.serve({
    port: 0,
    fetch: async (request) => {
      const body = (await request.json()) as ChatBody;
      const reply = isChild(body) ? await childReply(body) : mainReply(body);
      return new Response(reply, { headers: { "content-type": "text/event-stream" } });
    },
  });
});
afterAll(() => llm.stop(true));
beforeEach(() => {
  releaseChild();
  childGate = Promise.resolve();
  mainBodies = [];
});

const profileOf = (root: string): CodeAgentProfile => {
  const web = codeAgentPresets.web(root);
  return {
    ...web,
    tools: {
      builtin: [],
      akan: false,
      mcp: "off",
      subagent: { maxDepth: 1, maxConcurrent: 2, budget: 0 },
      web: { fetch: false, search: false },
    },
    session: { store: "file", crossSession: false },
    context: { projectFiles: false, skills: false },
  };
};

const createAgent = async (root: string, options: Partial<CodeAgentOptions> = {}) => {
  // The engine writes the cwd into its system prompt with forward slashes, on Windows too.
  testRoot = root.replaceAll("\\", "/");
  childWaiting = 0;
  childBodies = [];
  process.env.AKAN_CODE_HOME = path.join(root, "home");
  process.env.AKAN_CODE_PROXY_URL = `http://127.0.0.1:${llm.port}/llm/{provider}/v1`;
  process.env.AKAN_CODE_PROXY_TOKEN = "test-token";
  const agent = await CodeAgent.create({
    workspace: new WorkspaceExecutor({ workspaceRoot: root, repoName: "repo" }),
    profile: profileOf(root),
    mode: "rpc",
    ...options,
  });
  const events: CodeAgentEvent[] = [];
  agent.on((event) => events.push(event));
  const until = async (found: (event: CodeAgentEvent) => boolean, from = 0) => {
    for (let waited = 0; waited < 400; waited += 1) {
      const event = events.slice(from).find(found);
      if (event) return event;
      await Bun.sleep(10);
    }
    throw new Error(`event never came; saw ${events.map((event) => event.type).join(",")}`);
  };
  return { agent, events, until };
};

const types = (events: CodeAgentEvent[]) => events.map((event) => event.type);

describe("background tasks", () => {
  test("a task outlives its turn, a prompt is answered while it runs, and its finish opens a turn", async () => {
    const root = await makeTempRoot();
    const { agent, events, until } = await createAgent(root);
    try {
      holdChild();
      await agent.prompt("start the count", undefined, "r1");
      await agent.waitForIdle();
      const started = events.find((event) => event.type === "task_start");
      expect(started).toMatchObject({
        task: { taskId: "task-1", kind: "explore", description: "count files", run: 1 },
      });
      expect(events.find((event) => event.type === "turn_start")).toMatchObject({
        cause: { kind: "prompt", requestId: "r1" },
      });
      expect(events.find((event) => event.type === "message" && event.role === "user")).toMatchObject({
        text: "start the count",
        origin: { kind: "prompt", requestId: "r1" },
      });
      expect(agent.background.running().map((task) => task.taskId)).toEqual(["task-1"]);
      expect((await agent.state()).tasks).toHaveLength(1);

      const before = events.length;
      await agent.prompt("2+2?", undefined, "r2");
      await agent.waitForIdle();
      expect(
        events.slice(before).find((event) => event.type === "message" && event.role === "assistant"),
      ).toMatchObject({ text: "4" });
      expect(agent.background.running()).toHaveLength(1);

      const mark = events.length;
      releaseChild();
      await agent.background.drain();
      const after = events.slice(mark);
      expect(after.find((event) => event.type === "task_end")).toMatchObject({
        task: { taskId: "task-1" },
        status: "finished",
        report: "child report",
      });
      expect(after.find((event) => event.type === "tasks")).toMatchObject({ tasks: [] });
      expect(after.find((event) => event.type === "turn_start")).toMatchObject({
        cause: { kind: "task_end", taskId: "task-1" },
      });
      const echoed = after.find((event) => event.type === "message" && event.role === "user");
      expect(echoed).toMatchObject({ origin: { kind: "task_end", taskId: "task-1" } });
      expect(after.filter((event) => event.type === "message" && event.role === "assistant")).toMatchObject([
        { text: "the task reported" },
      ]);
      // The echo of an input precedes the end of the turn it belongs to, and the task's end precedes that turn.
      const order = types(after);
      expect(order.indexOf("task_end")).toBeLessThan(order.indexOf("turn_start"));
      expect(order.indexOf("message")).toBeLessThan(order.indexOf("turn_end"));
      expect(order.at(-1)).toBe("idle");
      await until((event) => event.type === "idle", mark);
    } finally {
      agent.dispose();
    }
  });

  test("the main session stops one task and the other keeps running", async () => {
    const root = await makeTempRoot();
    const { agent, events } = await createAgent(root);
    try {
      holdChild();
      await agent.prompt("start the count");
      await agent.waitForIdle();
      await agent.prompt("start two");
      await agent.waitForIdle();
      expect(agent.background.running().map((task) => task.taskId)).toEqual(["task-1", "task-2"]);

      const mark = events.length;
      await agent.prompt("stop it");
      await agent.waitForIdle();
      const after = events.slice(mark);
      expect(after.find((event) => event.type === "task_end")).toMatchObject({
        task: { taskId: "task-1" },
        status: "stopped",
        reason: "task_stop",
      });
      expect(agent.background.running().map((task) => task.taskId)).toEqual(["task-2"]);
      // A stop the main session asked for is answered in the tool's result, so it opens no turn of its own.
      expect(after.filter((event) => event.type === "turn_start")).toHaveLength(1);
    } finally {
      releaseChild();
      agent.dispose();
    }
  });

  test("a running task answers a message in a turn of its own, and a finished one is resumed under its id", async () => {
    const root = await makeTempRoot();
    const { agent, events } = await createAgent(root);
    try {
      holdChild();
      await agent.prompt("start the count");
      await agent.waitForIdle();
      await childAtWork();
      await agent.prompt("ask it");
      await agent.waitForIdle();
      const mark = events.length;
      releaseChild();
      await agent.background.drain();
      const after = events.slice(mark);
      const causes = after.filter((event) => event.type === "turn_start").map((event) => event.cause);
      expect(causes).toContainEqual({ kind: "task_message", taskId: "task-1" });
      expect(after.find((event) => event.type === "message" && event.origin?.kind === "task_message")).toMatchObject({
        text: expect.stringContaining("half done"),
      });
      expect(after.find((event) => event.type === "task_end")).toMatchObject({
        status: "finished",
        report: "final report",
      });

      const again = events.length;
      await agent.prompt("follow up");
      await agent.background.drain();
      const resumed = events.slice(again);
      expect(resumed.find((event) => event.type === "task_start")).toMatchObject({
        task: { taskId: "task-1", run: 2 },
      });
      expect(resumed.find((event) => event.type === "task_end")).toMatchObject({
        task: { taskId: "task-1", run: 2 },
        status: "finished",
        report: "second report",
      });
    } finally {
      agent.dispose();
    }
  });

  test("abort all stops every task, ends with idle with no turn in flight, and the next turn is told", async () => {
    const root = await makeTempRoot();
    const { agent, events } = await createAgent(root);
    try {
      holdChild();
      await agent.prompt("start the count");
      await agent.waitForIdle();
      const mark = events.length;
      expect(await agent.abort({ all: true })).toEqual(["task-1"]);
      const after = events.slice(mark);
      expect(after.find((event) => event.type === "task_end")).toMatchObject({ status: "stopped", reason: "abort" });
      expect(after.find((event) => event.type === "tasks")).toMatchObject({ tasks: [] });
      expect(after.at(-1)?.type).toBe("idle");
      expect(after.some((event) => event.type === "turn_start")).toBe(false);

      releaseChild();
      await agent.prompt("what happened?");
      await agent.waitForIdle();
      const told =
        mainBodies
          .at(-1)
          ?.messages.map((message) => textOf(message.content))
          .join("\n") ?? "";
      expect(told).toContain("task-1");
      expect(told).toContain("was stopped by the user or by the app");
      expect(events.slice(mark).filter((event) => event.type === "turn_start")).toHaveLength(1);
    } finally {
      agent.dispose();
    }
  });

  test("a resumed session reports the tasks that died with the process it replaced", async () => {
    const root = await makeTempRoot();
    const first = await createAgent(root);
    holdChild();
    await first.agent.prompt("start the count");
    await first.agent.waitForIdle();
    const sessionId = first.agent.sessionId;
    const file = path.join(akanCodePaths.sessionsDir(root), `${sessionId}.tasks.json`);
    expect(existsSync(file)).toBe(true);
    // A killed process writes nothing more, so the list it left is put back after the orderly end of this one.
    const left = readFileSync(file, "utf8");
    first.agent.dispose();
    releaseChild();
    await Bun.sleep(100);
    writeFileSync(file, left);

    const { agent, events } = await createAgent(root, { resume: sessionId });
    try {
      agent.announce();
      expect(events.find((event) => event.type === "task_end")).toMatchObject({
        task: { taskId: "task-1" },
        status: "stopped",
        reason: "unfinished_at_resume",
      });
      expect(events.some((event) => event.type === "turn_start")).toBe(false);
      expect(agent.background.running()).toEqual([]);
      await agent.prompt("what happened?");
      await agent.waitForIdle();
      const told =
        mainBodies
          .at(-1)
          ?.messages.map((message) => textOf(message.content))
          .join("\n") ?? "";
      expect(told).toContain("died unfinished");
      // The next task of the session does not reuse the dead one's id.
      holdChild();
      await agent.prompt("start the count");
      await agent.waitForIdle();
      expect(agent.background.running().map((task) => task.taskId)).toEqual(["task-2"]);
    } finally {
      releaseChild();
      agent.dispose();
    }
  });
});

describe("a coordinator and what every sub-agent is given", () => {
  const everyBuiltin = ["bash", "edit", "find", "grep", "ls", "read", "write"] as const;

  test("a coordinator's own model sees the task tools alone, and its code task gets every tool of the profile", async () => {
    const root = await makeTempRoot();
    const base = profileOf(root);
    const profile = { ...base, tools: { ...base.tools, builtin: [...everyBuiltin] } };
    const { agent } = await createAgent(root, { profile, coordinator: true });
    try {
      const taskTools = ["task", "task_list", "task_message", "task_stop"];
      expect([...agent.info.tools].sort()).toEqual(taskTools);
      await agent.prompt("delegate the edit");
      await agent.waitForIdle();
      await agent.background.drain();
      expect(toolsOf(mainBodies[0])).toEqual(taskTools);
      expect(systemOf(mainBodies[0])).toContain("You have no file, shell or web tool of your own");
      expect(toolsOf(childBodies.find(isChild))).toEqual(expect.arrayContaining([...everyBuiltin, "tell_main"]));
      expect(systemOf(childBodies.find(isChild))).not.toContain("You have no file, shell or web tool of your own");
    } finally {
      agent.dispose();
    }
  });

  test("every sub-agent runs on the host's model and reads the host's instructions; the main session does not", async () => {
    const root = await makeTempRoot();
    const { agent } = await createAgent(root, {
      subagentDefaults: { model: { provider: "deepseek", id: "deepseek-v4-pro" }, appendPrompt: "Report in Korean." },
    });
    try {
      await agent.prompt("start the count");
      await agent.waitForIdle();
      await agent.background.drain();
      expect(childBodies.find(isChild)?.model).toBe("deepseek-v4-pro");
      expect(systemOf(childBodies.find(isChild))).toContain("Report in Korean.");
      expect(mainBodies[0]?.model).toBe(akanCodeDefaultModel.id);
      expect(systemOf(mainBodies[0])).not.toContain("Report in Korean.");
    } finally {
      agent.dispose();
    }
  });

  test("a coordinator with no sub-agents and a sub-agent model nobody serves are refused at start", async () => {
    const root = await makeTempRoot();
    const base = profileOf(root);
    const alone = { ...base, tools: { ...base.tools, subagent: false as const } };
    await expect(createAgent(root, { profile: alone, coordinator: true })).rejects.toThrow("--subagents 1 or more");
    await expect(
      createAgent(root, { subagentDefaults: { model: { provider: "deepseek", id: "no-such-model" } } }),
    ).rejects.toThrow("Unknown model: deepseek/no-such-model");
  });
});

describe("background tasks over the RPC wire", () => {
  const drive = async (root: string) => {
    const { agent } = await createAgent(root);
    const lines: string[] = [];
    const host = new CodeAgentRpcHost(agent, (line) => lines.push(line));
    host.start();
    const frames = () =>
      lines.map((line) => JSON.parse(line) as { type: string; id?: string; event?: CodeAgentEvent; data?: unknown });
    const send = async (id: string, command: object) => await host.feed(`${JSON.stringify({ id, command })}\n`);
    const until = async (found: (event: CodeAgentEvent) => boolean, from = 0) => {
      for (let waited = 0; waited < 400; waited += 1) {
        const frame = frames()
          .slice(from)
          .find((each) => each.event && found(each.event));
        if (frame?.event) return frame.event;
        await Bun.sleep(10);
      }
      throw new Error("event never came");
    };
    return { agent, host, lines, frames, send, until };
  };

  test("a prompt mid-work, the wake-up turn and a drain, as a host reads them", async () => {
    const root = await makeTempRoot();
    const { agent, host, lines, frames, send, until } = await drive(root);
    try {
      holdChild();
      await send("p1", { type: "prompt", message: "start the count" });
      await until((event) => event.type === "idle");
      await send("p2", { type: "prompt", message: "2+2?" });
      await until(
        (event) =>
          event.type === "message" && event.role === "user" && event.origin?.kind === "prompt" && event.text === "2+2?",
      );
      await until((event) => event.type === "turn_end" && event.turnId === "t2");
      const state = frames().length;
      await send("s1", { type: "get_state" });
      expect(
        frames()
          .slice(state)
          .find((frame) => frame.id === "s1")?.data,
      ).toMatchObject({
        tasks: [{ taskId: "task-1" }],
      });

      let ended = false;
      void host.shutdown.then(() => {
        ended = true;
      });
      await send("d1", { type: "shutdown", drain: true });
      expect(frames().find((frame) => frame.id === "d1")?.data).toEqual({ shutdown: true, draining: true });
      await Bun.sleep(50);
      expect(ended).toBe(false);
      releaseChild();
      await host.shutdown;
      const seen = frames()
        .filter((frame) => frame.event)
        .map((frame) => frame.event as CodeAgentEvent);
      expect(seen.find((event) => event.type === "turn_start" && event.cause?.kind === "task_end")).toBeDefined();
      expect(seen.filter((event) => event.type === "turn_end")).toHaveLength(3);
      if (process.env.AKAN_CODE_RECORD) writeFileSync(`${process.env.AKAN_CODE_RECORD}.drain.jsonl`, lines.join(""));
    } finally {
      agent.dispose();
    }
  });

  test("abort all answers with the stopped ids, and input that ends unasked stops everything", async () => {
    const root = await makeTempRoot();
    const { agent, lines, frames, send, until } = await drive(root);
    try {
      holdChild();
      await send("p1", { type: "prompt", message: "start the count" });
      await until((event) => event.type === "idle");
      const mark = frames().length;
      await send("a1", { type: "abort", all: true });
      const after = frames().slice(mark);
      expect(after.find((frame) => frame.id === "a1")?.data).toEqual({ aborted: true, stopped: ["task-1"] });
      const events = after.filter((frame) => frame.event).map((frame) => frame.event as CodeAgentEvent);
      expect(events.map((event) => event.type)).toEqual(["task_end", "tasks", "idle"]);
      if (process.env.AKAN_CODE_RECORD) writeFileSync(`${process.env.AKAN_CODE_RECORD}.abort.jsonl`, lines.join(""));

      holdChild();
      await send("p2", { type: "prompt", message: "start the count" });
      await until((event) => event.type === "task_start", mark);
      await until((event) => event.type === "idle", frames().length - 1);
      const stopMark = frames().length;
      await send("k1", { type: "task_stop", taskId: "task-2" });
      expect(
        frames()
          .slice(stopMark)
          .find((frame) => frame.id === "k1")?.data,
      ).toEqual({ stopped: true });
      expect(agent.background.running()).toEqual([]);
    } finally {
      releaseChild();
      agent.dispose();
    }
  });

  test("input that ends without a drain stops the tasks instead of leaving them running", async () => {
    const root = await makeTempRoot();
    const { agent } = await createAgent(root);
    const lines: string[] = [];
    const host = new CodeAgentRpcHost(agent, (line) => lines.push(line));
    try {
      holdChild();
      let close: () => void = () => {};
      const closed = new Promise<void>((resolve) => {
        close = resolve;
      });
      const input = (async function* () {
        yield new TextEncoder().encode(
          `${JSON.stringify({ id: "p1", command: { type: "prompt", message: "start the count" } })}\n`,
        );
        await closed;
      })();
      const served = host.serve(input);
      for (let waited = 0; waited < 400 && !agent.background.running().length; waited += 1) await Bun.sleep(10);
      expect(agent.background.running()).toHaveLength(1);
      await agent.waitForIdle();
      close();
      await served;
      expect(agent.background.running()).toEqual([]);
      expect(lines.some((line) => line.includes('"reason":"abort"'))).toBe(true);
    } finally {
      releaseChild();
      agent.dispose();
    }
  });
});

describe("compaction threshold in tokens", () => {
  test("a token count is reported on the session and replaces a percent", async () => {
    const root = await makeTempRoot();
    const { agent } = await createAgent(root, { autoCompactTokens: 400_000, autoCompactAt: 50 });
    try {
      expect(agent.info.autoCompactTokens).toBe(400_000);
      expect(agent.info.autoCompactAt).toBeUndefined();
      agent.setAutoCompactAt(60);
      expect(agent.info).toMatchObject({ autoCompactAt: 60 });
      expect(agent.info.autoCompactTokens).toBeUndefined();
      agent.setAutoCompactAt(undefined, 200_000);
      expect(agent.info.autoCompactTokens).toBe(200_000);
      expect(() => agent.setAutoCompactAt(undefined, 1_000)).toThrow("every turn would compact again");
    } finally {
      agent.dispose();
    }
  });
});
