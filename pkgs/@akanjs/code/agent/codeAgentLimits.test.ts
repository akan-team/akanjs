import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { WorkspaceExecutor } from "@akanjs/devkit/executors";
import { isolateEnv, tempDirs } from "@akanjs/devkit/test/testHelpers";
import type { ExtensionAPI, ToolResultEvent } from "@earendil-works/pi-coding-agent";
import { PreviewFeedback } from "../feedback/PreviewFeedback";
import { emptyEditScope } from "../tools/AkanEditScope";
import { type CodeAgentEvent, codeAgentPresets, type CodeAgentProfile, type CodeAgentTurnError } from "../wire";
import { akanCodeDefaultModel } from "./akanCodeModel";
import { CodeAgent } from "./CodeAgent";
import { CodeAgentGate } from "./CodeAgentGate";
import { CodeAgentLimits } from "./CodeAgentLimits";
import { CodeAgentRpcHost } from "./CodeAgentRpcHost";
import { CodeSessionFork } from "./CodeSessionFork";

isolateEnv();
const makeTempRoot = tempDirs("akan-code-m0-");

const chunk = (delta: object, finish: string | null = null) =>
  `data: ${JSON.stringify({
    id: "c1",
    object: "chat.completion.chunk",
    created: 0,
    model: akanCodeDefaultModel.id,
    choices: [{ index: 0, delta, finish_reason: finish }],
  })}\n\n`;

const bashCall = (id: string, command: string) =>
  chunk(
    {
      role: "assistant",
      tool_calls: [
        { index: 0, id, type: "function", function: { name: "bash", arguments: JSON.stringify({ command }) } },
      ],
    },
    "tool_calls",
  );

let llm: ReturnType<typeof Bun.serve>;
let callIdx = 0;
const scriptedCommands: string[] = [];

beforeAll(() => {
  llm = Bun.serve({
    port: 0,
    fetch: async () => {
      callIdx += 1;
      const command = scriptedCommands.shift();
      if (command)
        return new Response(`${bashCall(`call_${callIdx}`, command)}data: [DONE]\n\n`, {
          headers: { "content-type": "text/event-stream" },
        });
      return new Response(`${chunk({ role: "assistant", content: "ok" })}${chunk({}, "stop")}data: [DONE]\n\n`, {
        headers: { "content-type": "text/event-stream" },
      });
    },
  });
});
afterAll(() => llm.stop(true));

const useProxy = (root: string) => {
  process.env.AKAN_CODE_HOME = path.join(root, "home");
  process.env.AKAN_CODE_PROXY_URL = `http://127.0.0.1:${llm.port}/llm/{provider}/v1`;
  process.env.AKAN_CODE_PROXY_TOKEN = "test-token";
};

const bindHandlers = (limits: CodeAgentLimits) => {
  const handlers = new Map<string, (event: never) => unknown>();
  const extension = limits.extension();
  if ("factory" in extension)
    extension.factory({
      on: (event: string, handler: (payload: never) => unknown) => {
        handlers.set(event, handler);
        return () => handlers.delete(event);
      },
    } as unknown as ExtensionAPI);
  return handlers;
};

describe("CodeAgentLimits", () => {
  test("spills oversized tool output to disk and truncates cleanly across multi-byte UTF-8 text", async () => {
    const root = await makeTempRoot();
    const outDir = path.join(root, "tool-outputs");
    const limits = new CodeAgentLimits({
      limits: { turnMs: 0, toolOutputBytes: 400, contextTokens: 0, feedback: 2 },
      toolOutputDir: () => outDir,
      abort: () => {},
      onTurnTimeout: () => {},
    });
    const handlers = bindHandlers(limits);
    const body = `한국어출력-${"가나다라".repeat(200)}-END`;
    const result = handlers.get("tool_result")?.({
      type: "tool_result",
      toolCallId: "call/1",
      toolName: "bash",
      input: { command: "echo" },
      content: [
        { type: "text", text: body },
        { type: "image", data: "abc", mimeType: "image/png" },
      ],
      details: undefined,
      isError: false,
    } as unknown as ToolResultEvent as never) as { content?: { type: string; text?: string }[] } | undefined;

    expect(result?.content).toHaveLength(2);
    expect(result?.content?.[1]?.type).toBe("image");
    const text = result?.content?.[0]?.text ?? "";
    expect(text).not.toContain("\uFFFD");
    expect(text).toContain("Full output saved to ");
    expect(text).toContain("-END");
    const match = /Full output saved to (\S+)/.exec(text);
    expect(match?.[1]).toBeDefined();
    expect(existsSync(match?.[1] ?? "")).toBe(true);
    expect(readFileSync(match?.[1] ?? "", "utf8")).toBe(body);
  });

  test("aborts the turn and reports a timeout error when turnMs elapses", async () => {
    const errors: CodeAgentTurnError[] = [];
    let aborted = 0;
    const limits = new CodeAgentLimits({
      limits: { turnMs: 25, toolOutputBytes: 0, contextTokens: 0, feedback: 2 },
      toolOutputDir: () => undefined,
      abort: () => {
        aborted += 1;
      },
      onTurnTimeout: (error) => errors.push(error),
    });
    const handlers = bindHandlers(limits);
    handlers.get("agent_start")?.({} as never);
    await Bun.sleep(60);
    expect(aborted).toBe(1);
    expect(errors).toHaveLength(1);
    expect(errors[0]?.message).toContain("limit and was aborted");
    limits.dispose();
  });

  test("clears the turn timer when agent_end fires before turnMs", async () => {
    let aborted = 0;
    const limits = new CodeAgentLimits({
      limits: { turnMs: 40, toolOutputBytes: 0, contextTokens: 0, feedback: 2 },
      toolOutputDir: () => undefined,
      abort: () => {
        aborted += 1;
      },
      onTurnTimeout: () => {},
    });
    const handlers = bindHandlers(limits);
    handlers.get("agent_start")?.({} as never);
    handlers.get("agent_end")?.({} as never);
    await Bun.sleep(70);
    expect(aborted).toBe(0);
    limits.dispose();
  });
});

describe("CodeAgentGate unattended fail-closed", () => {
  test("refuses destructive, publishing, wrapper and unparseable shell commands when unattended, while allowing ordinary ones", () => {
    const gate = new CodeAgentGate(codeAgentPresets.local("/tmp/akan-m0"));
    for (const command of ["rm -rf build", "git push origin main", "sudo ls", "echo hi > out.txt", "sh -c 'ls'"]) {
      const verdict = gate.verdict("bash", { command });
      expect(gate.unattendedRefusal("bash", verdict)).toContain("cannot run unattended");
    }
    const ordinary = gate.verdict("bash", { command: "git status" });
    expect(gate.unattendedRefusal("bash", ordinary)).toBeUndefined();
    const network = gate.verdict("bash", { command: "curl https://example.com" });
    expect(gate.unattendedRefusal("bash", network)).toContain("outside the profile's list");
  });

  test("a refusal says what the command does and names the option that lets it run", () => {
    const local = codeAgentPresets.local("/tmp/akan-m0");
    const refusal = (tool: string, args: object, profile: CodeAgentProfile = local) => {
      const gate = new CodeAgentGate(profile);
      return gate.unattendedRefusal(tool, gate.verdict(tool, args));
    };
    for (const [command, says] of [
      ["python3 -c 'x'", "runs code that is not the project's own"],
      ["perl -e 'x'", "runs code that is not the project's own"],
      ["node -e 'x'", "runs code that is not the project's own"],
      ["git reset --hard", "throws work away"],
      ["find . -delete", "throws work away"],
      ["git fetch", "reaches the network"],
      ["unknown-tool x", "does something this gate does not know"],
      ["for f in a; do ls; done", "cannot be read with confidence"],
    ] as const) {
      expect(refusal("bash", { command })).toContain(says);
      expect(refusal("bash", { command })).toContain("--no-ask-commands lets it run");
    }
    expect(refusal("bash", {})).toContain("cannot run unattended");
    const url = "https://example.com/x";
    expect(refusal("web_fetch", { url })).toContain("--no-ask-network lets it through");
    expect(refusal("bash", { command: `curl ${url}` })).toContain("--no-ask lets it run");
    expect(refusal("bash", { command: `curl ${url}` }, { ...local, approval: "never" })).toContain(
      "--no-ask-network lets it through",
    );
    expect(refusal("bash", { command: "python3 -c 'x'" }, { ...local, approval: "never" })).toBeUndefined();
  });

  test("a headless local CodeAgent blocks rm -rf and inline code fail-closed and inherits allowedCommands", async () => {
    const root = await makeTempRoot();
    useProxy(root);
    const local = codeAgentPresets.local(root);
    const profile: CodeAgentProfile = {
      ...local,
      ui: { canPrompt: false },
      tools: { builtin: ["bash"], akan: false, mcp: "off", subagent: false, web: { fetch: false, search: false } },
      context: { projectFiles: false, skills: false },
    };
    const agent = await CodeAgent.create({
      workspace: new WorkspaceExecutor({ workspaceRoot: root, repoName: "repo" }),
      profile,
      allowedCommands: ["echo"],
    });
    const events: CodeAgentEvent[] = [];
    agent.on((event) => events.push(event));
    try {
      expect(agent.allowed.names).toEqual(["echo"]);
      scriptedCommands.push("rm -rf absent-m0.txt", "bun -e 'await Bun.write(`ran.txt`, `x`)'", "echo ok");
      await agent.prompt("run them");
      await agent.waitForIdle();
      const ends = events.filter((event) => event.type === "tool_end");
      expect(ends[0]?.outcome).toBe("blocked");
      expect(ends[0]?.output).toContain("cannot run unattended");
      expect(ends[1]?.outcome).toBe("blocked");
      expect(ends[1]?.output).toContain("--no-ask-commands");
      expect(existsSync(path.join(root, "ran.txt"))).toBe(false);
      expect(ends[2]?.outcome).toBe("ok");
    } finally {
      scriptedCommands.length = 0;
      agent.dispose();
    }
  });
});

describe("CodeSessionFork entryId slicing", () => {
  test("slices a session up to entryId when given, and throws on an unknown entryId", async () => {
    const dir = await makeTempRoot();
    const id = "01900000-0000-7000-8000-000000000001";
    const file = path.join(dir, `2026-01-01T00-00-00-000Z_${id}.jsonl`);
    writeFileSync(
      file,
      `${[
        JSON.stringify({ type: "session", id, timestamp: "2026-01-01T00:00:00.000Z" }),
        JSON.stringify({ type: "message", id: "e1", parentId: null, message: { role: "user", content: "one" } }),
        JSON.stringify({ type: "message", id: "e2", parentId: "e1", message: { role: "user", content: "two" } }),
      ].join("\n")}\n`,
    );
    const forked = CodeSessionFork.fork(dir, id, "at-e1", "e1");
    const records = readFileSync(forked.file, "utf8")
      .trim()
      .split("\n")
      .map((line) => JSON.parse(line) as { type: string; id?: string });
    expect(records.map((r) => r.id)).toContain("e1");
    expect(records.map((r) => r.id)).not.toContain("e2");
    expect(() => CodeSessionFork.fork(dir, id, "missing", "e999")).toThrow("was not found");
  });
});

describe("CodeAgentRpcHost commands & CodeAgent.newSession", () => {
  test("routes deliverAs, fork, new_session, set_effort, set_name, catalogue, sessions and mcp_status", async () => {
    const calls: string[] = [];
    const fakeAgent = {
      on: () => () => {},
      announce: () => {},
      prompt: async (msg: string, _images?: unknown, _req?: string, deliverAs?: string) => {
        calls.push(`prompt:${msg}:${deliverAs ?? "default"}`);
      },
      fork: (name?: string, entryId?: string) => {
        calls.push(`fork:${name ?? ""}:${entryId ?? ""}`);
        return { id: "fork-1", file: "/tmp/fork-1.jsonl" };
      },
      newSession: async () => {
        calls.push("newSession");
        return { sessionId: "s2" };
      },
      setEffort: (effort: string) => calls.push(`setEffort:${effort}`),
      setName: (name: string) => calls.push(`setName:${name}`),
      catalogue: () => [{ id: "deepseek", name: "DeepSeek", authorized: true, models: [] }],
      sessions: () => [{ id: "s1", opening: "hi", updatedAt: 1, turns: 1 }],
      mcpServers: () => [],
      state: async () => ({ info: { sessionId: "s2" }, streaming: false, replayFrom: 0, tasks: [] }),
      abort: async () => [],
      dispose: () => {},
    } as unknown as CodeAgent;

    const replies: { id: string; ok: boolean; data?: unknown }[] = [];
    const host = new CodeAgentRpcHost(fakeAgent, (line) => {
      const parsed = JSON.parse(line) as { type: string; id: string; ok: boolean; data?: unknown };
      if (parsed.type === "reply") replies.push(parsed);
    });
    const send = async (id: string, command: object) => await host.feed(`${JSON.stringify({ id, command })}\n`);
    await send("1", { type: "prompt", message: "steer me", deliverAs: "steer" });
    await send("2", { type: "fork", entryId: "e1", name: "branch" });
    await send("3", { type: "new_session" });
    await send("4", { type: "set_effort", effort: "high" });
    await send("5", { type: "set_name", name: "demo" });
    await send("6", { type: "catalogue" });
    await send("7", { type: "sessions" });
    await send("8", { type: "mcp_status" });

    expect(replies.every((r) => r.ok)).toBe(true);
    expect(calls).toEqual(["prompt:steer me:steer", "fork:branch:e1", "newSession", "setEffort:high", "setName:demo"]);
    expect(replies.find((r) => r.id === "2")?.data).toEqual({ id: "fork-1", file: "/tmp/fork-1.jsonl" });
    expect(replies.find((r) => r.id === "6")?.data).toHaveLength(1);
    expect(replies.find((r) => r.id === "7")?.data).toHaveLength(1);
    expect(replies.find((r) => r.id === "8")?.data).toEqual([]);
  });

  test("CodeAgent.newSession allocates a fresh session id and announces it", async () => {
    const root = await makeTempRoot();
    useProxy(root);
    const web = codeAgentPresets.web(root);
    const agent = await CodeAgent.create({
      workspace: new WorkspaceExecutor({ workspaceRoot: root, repoName: "repo" }),
      profile: {
        ...web,
        tools: { builtin: [], akan: false, mcp: "off", subagent: false, web: { fetch: false, search: false } },
        context: { projectFiles: false, skills: false },
      },
    });
    try {
      const firstId = agent.sessionId;
      const seenSessions: string[] = [];
      agent.on((event) => {
        if (event.type === "session") seenSessions.push(event.info.sessionId);
      });
      const next = await agent.newSession();
      expect(next.sessionId).not.toBe(firstId);
      expect(agent.sessionId).toBe(next.sessionId);
      expect(seenSessions).toEqual([next.sessionId]);
    } finally {
      agent.dispose();
    }
  });
});

describe("PreviewFeedback dynamic route resolution", () => {
  test("resolves routes dynamically from changed paths when resolveRoutes is supplied", async () => {
    const seenChanged: string[][] = [];
    const feedback = new PreviewFeedback({
      previewUrl: "http://127.0.0.1:4200",
      resolveRoutes: async (changed) => {
        seenChanged.push(changed);
        return ["/ko/dashboard"];
      },
    });
    const { PreviewView } = await import("@akanjs/devkit/preview");
    const origProbe = PreviewView.probe;
    const probed: string[] = [];
    PreviewView.probe = (async (url: string) => {
      probed.push(url);
      return {
        finalUrl: url,
        status: 200,
        title: "Dashboard",
        text: "ok",
        pageErrors: [],
        consoleErrors: [],
        consoleWarnings: [],
        domFindings: [],
        signInForm: false,
      };
    }) as unknown as typeof PreviewView.probe;
    try {
      await feedback.observe({
        ...emptyEditScope,
        paths: ["apps/web/page/dashboard.tsx"],
        apps: ["web"],
        touchesTsx: true,
      });
      if (PreviewView.available) {
        expect(seenChanged).toEqual([["apps/web/page/dashboard.tsx"]]);
        expect(probed).toEqual(["http://127.0.0.1:4200/ko/dashboard"]);
      }
    } finally {
      PreviewView.probe = origProbe;
    }
  });
});
