import { afterAll, beforeAll, expect, spyOn, test } from "bun:test";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { isolateEnv, tempDirs } from "@akanjs/devkit/test/testHelpers";
import { VerifyFeedback } from "../feedback/VerifyFeedback";
import { AkanVerifier } from "../tools/AkanVerifier";
import { codeAgentPresets } from "../wire";
import { akanCodeDefaultModel } from "./akanCodeModel";
import { CodeAgent } from "./CodeAgent";
import { CodeAgentChanges } from "./CodeAgentChanges";
import { CodeSnapshotStore } from "./CodeSnapshotStore";

isolateEnv({ GIT_CONFIG_SYSTEM: "/dev/null", GIT_CONFIG_GLOBAL: "/dev/null" });
const makeTempRoot = tempDirs("akan-code-changes-");

const chunk = (delta: object, finish: string | null = null) =>
  `data: ${JSON.stringify({
    id: "c1",
    object: "chat.completion.chunk",
    created: 0,
    model: akanCodeDefaultModel.id,
    choices: [{ index: 0, delta, finish_reason: finish }],
  })}\n\n`;

type PlayedCall = [name: string, args: object];
const play = (...calls: PlayedCall[]) => `<play>${JSON.stringify(calls)}</play>`;

const replyTo = (messages: { role: string; content: unknown }[]) => {
  const asked = messages.findLastIndex(({ role }) => role === "user");
  const text = JSON.stringify(messages[asked]?.content ?? "");
  const quoted = /<play>(.*)<\/play>/.exec(text)?.[1] ?? "[]";
  const calls = JSON.parse(JSON.parse(`"${quoted}"`) as string) as PlayedCall[];
  const [name, args] = calls[messages.slice(asked).filter(({ role }) => role === "tool").length] ?? [];
  if (!name) return `${chunk({ role: "assistant", content: "Done." })}${chunk({}, "stop")}`;
  const call = {
    index: 0,
    id: crypto.randomUUID(),
    type: "function",
    function: { name, arguments: JSON.stringify(args) },
  };
  return `${chunk({ role: "assistant", tool_calls: [call] })}${chunk({}, "tool_calls")}`;
};

let llm: ReturnType<typeof Bun.serve>;
beforeAll(() => {
  llm = Bun.serve({
    port: 0,
    fetch: async (request) => {
      const { messages } = (await request.json()) as { messages: { role: string; content: unknown }[] };
      return new Response(`${replyTo(messages)}data: [DONE]\n\n`, { headers: { "content-type": "text/event-stream" } });
    },
  });
});
afterAll(() => llm.stop(true));

const createSession = async () => {
  const home = await makeTempRoot();
  const root = await makeTempRoot();
  process.env.AKAN_CODE_HOME = home;
  process.env.AKAN_CODE_PROXY_URL = `http://127.0.0.1:${llm.port}/llm/{provider}/v1`;
  process.env.AKAN_CODE_PROXY_TOKEN = "test-token";
  const at = (file: string) => path.join(root, file);
  for (const file of ["agent.ts", "mine.ts", "old.ts"]) writeFileSync(at(file), "first\n");
  const office = codeAgentPresets.office(root);
  const agent = await CodeAgent.create({
    workspace: { workspaceRoot: root },
    profile: { ...office, tools: { ...office.tools, subagent: { maxDepth: 1, maxConcurrent: 2, budget: 0 } } },
    sessionDir: path.join(home, "sessions"),
  });
  const started = Promise.withResolvers<void>();
  agent.on((event) => {
    if (event.type === "tool_start") started.resolve();
  });
  const store = new CodeSnapshotStore(root, path.join(home, "stores"));
  agent.changes.recorder = store;
  await store.captureAsync("one");
  const close = async () => {
    agent.dispose();
    await store.dispose();
  };
  return { agent, store, at, started: started.promise, close };
};

test("an undo takes back what the agent's tools, its commands and its sub-agents did, and nothing else", async () => {
  const { agent, store, at, close } = await createSession();
  try {
    const task = play(["write", { path: "by-task.ts", content: "by the task\n" }], ["bash", { command: "rm old.ts" }]);
    await agent.prompt(
      play(
        ["read", { path: "agent.ts" }],
        ["write", { path: "agent.ts", content: "by the agent\n" }],
        ["edit", { path: at("agent.ts"), edits: [{ oldText: "agent", newText: "same agent" }] }],
        ["bash", { command: "echo made > made.ts; echo more >> agent.ts" }],
        ["task", { description: "write a file", prompt: task, type: "code" }],
      ),
    );
    await agent.waitForIdle();
    expect(readFileSync(at("agent.ts"), "utf8")).toBe("by the same agent\nmore\n");
    expect([existsSync(at("by-task.ts")), existsSync(at("old.ts"))]).toEqual([true, false]);
    expect(store.isChanging).toBe(false);
    // The tree after the last command is still being taken when a turn this short ends.
    await store.prepare();
    writeFileSync(at("mine.ts"), "by me\n");
    expect(await store.stageRevertAsync()).toMatchObject({
      restored: ["agent.ts", "old.ts"],
      deleted: ["by-task.ts", "made.ts"],
      leftOut: [],
      failed: [],
      kept: ["mine.ts"],
    });
    expect(readFileSync(at("agent.ts"), "utf8")).toBe("first\n");
    expect(readFileSync(at("mine.ts"), "utf8")).toBe("by me\n");
  } finally {
    await close();
  }
}, 60_000);

test("a stopped command counts up to where it came, and holds no undo back", async () => {
  const { agent, store, at, started, close } = await createSession();
  try {
    const turn = agent.prompt(play(["bash", { command: "echo made > made.ts; sleep 20" }]));
    await started;
    while (!existsSync(at("made.ts"))) await Bun.sleep(10);
    expect(store.isChanging).toBe(true);
    await agent.abort();
    await turn;
    await agent.waitForIdle();
    expect(store.isChanging).toBe(false);
    expect(await store.stageRevertAsync()).toMatchObject({ deleted: ["made.ts"], kept: [] });
  } finally {
    await close();
  }
}, 60_000);

test("a call that never ran is not waited for", async () => {
  const { agent, store, started, close } = await createSession();
  try {
    agent.changes.holdTools(new Promise(() => {}));
    const turn = agent.prompt(play(["bash", { command: "echo made > made.ts" }]));
    await started;
    await agent.abort();
    await turn;
    expect(store.isChanging).toBe(false);
  } finally {
    await close();
  }
}, 60_000);

test("a command is watched for as long as it runs, not for the whole turn", async () => {
  const { agent, close } = await createSession();
  try {
    const seen: string[] = [];
    agent.changes.recorder = {
      watchFile: (file) => {
        seen.push(`before ${path.basename(file)}`);
        return () => void seen.push(`after ${path.basename(file)}`);
      },
      watchCommand: async () => {
        seen.push("before a command");
        return async () => void seen.push("after a command");
      },
    };
    await agent.prompt(
      play(["bash", { command: "true" }], ["read", { path: "agent.ts" }], ["write", { path: "new.ts", content: "" }]),
    );
    await agent.waitForIdle();
    expect(seen).toEqual(["before a command", "after a command", "before new.ts", "after new.ts"]);
  } finally {
    await close();
  }
}, 60_000);

test("a call stopped while the recorder still looks is over with its turn", async () => {
  const { agent, close } = await createSession();
  try {
    let running = 0;
    agent.changes.recorder = {
      watchFile: () => () => undefined,
      watchCommand: async () => {
        running += 1;
        void agent.abort();
        return async () => {
          running -= 1;
        };
      },
    };
    await agent.prompt(play(["bash", { command: "echo made > made.ts" }]));
    await agent.waitForIdle();
    expect(running).toBe(0);
  } finally {
    await close();
  }
}, 60_000);

test("what the check after a turn fixes is the session's work", async () => {
  const seen: string[] = [];
  const verify = spyOn(AkanVerifier.prototype, "verify").mockImplementation(async () => {
    seen.push("fixed");
    throw new Error("the check broke");
  });
  try {
    const changes = new CodeAgentChanges();
    changes.recorder = {
      watchFile: () => () => undefined,
      watchCommand: async ({ isCheck } = {}) => {
        seen.push(isCheck ? "before a check" : "before a command");
        return async () => void seen.push("after");
      },
    };
    const feedback = new VerifyFeedback({ cwd: "/repo", changes });
    const scope = { paths: ["apps/a/b.ts"], apps: ["a"], libs: [], pkgs: [], needsSync: false, touchesTsx: false };
    await expect(feedback.observe(scope)).rejects.toThrow("the check broke");
    expect(seen).toEqual(["before a check", "fixed", "after"]);
  } finally {
    verify.mockRestore();
  }
});
