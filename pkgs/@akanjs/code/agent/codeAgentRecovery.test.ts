import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { akanCodePaths } from "@akanjs/devkit/codeAgent";
import { WorkspaceExecutor } from "@akanjs/devkit/executors";
import { isolateEnv, tempDirs } from "@akanjs/devkit/test/testHelpers";
import { type CodeAgentEvent, type CodeAgentProfile, codeAgentPresets } from "akanjs/common";
import type { AkanCodeSummaryDetails } from "./AkanCodeSummary";
import { akanCodeDefaultModel } from "./akanCodeModel";
import { CodeAgent, type CodeAgentOptions } from "./CodeAgent";
import { CodeSessionIndex } from "./CodeSessionIndex";
import { codeAgentOutcomeUnknown } from "./codeAgentRepair";

isolateEnv();
const makeTempRoot = tempDirs("akan-code-recovery-");

interface Reply {
  text: string;
  finish: "stop" | "length";
}

const chunk = (delta: object, finish: string | null = null) =>
  `data: ${JSON.stringify({
    id: "c1",
    object: "chat.completion.chunk",
    created: 0,
    model: akanCodeDefaultModel.id,
    choices: [{ index: 0, delta, finish_reason: finish }],
  })}\n\n`;

const validSummary = [
  "## Original request\nA quarterly report from the shared folder, written as report.md.",
  "## Constraints\nKorean only; never touch the archive folder.",
  "## Done\nRead the three source sheets and drafted the outline in report.md.",
  "## Errors and fixes\nThe Q2 sheet had a broken header row; it was read by column position instead.",
  "## Remaining work\nThe revenue table and the closing summary paragraph.",
  "## Current work\nFilling the revenue table from the Q3 sheet, row by row.",
  "## Next step\nWrite the Q3 revenue rows into the table in report.md.",
].join("\n");

let llm: ReturnType<typeof Bun.serve>;
const replies: Reply[] = [];
const summaries: string[] = [];
const bodies: string[] = [];

beforeAll(() => {
  llm = Bun.serve({
    port: 0,
    fetch: async (request) => {
      const body = await request.text();
      bodies.push(body);
      const reply: Reply = body.includes("<conversation>")
        ? { text: summaries.shift() ?? validSummary, finish: "stop" }
        : (replies.shift() ?? { text: "ok", finish: "stop" });
      return new Response(
        `${chunk({ role: "assistant", content: reply.text })}${chunk({}, reply.finish)}data: [DONE]\n\n`,
        { headers: { "content-type": "text/event-stream" } },
      );
    },
  });
});
afterAll(() => llm.stop(true));

const quietProfile = (root: string): CodeAgentProfile => {
  const office = codeAgentPresets.office(root);
  return { ...office, tools: { ...office.tools, builtin: [] } };
};

const createAgent = async (root: string, options: Partial<CodeAgentOptions> = {}) => {
  process.env.AKAN_CODE_HOME = path.join(root, "home");
  process.env.AKAN_CODE_PROXY_URL = `http://127.0.0.1:${llm.port}/llm/{provider}/v1`;
  process.env.AKAN_CODE_PROXY_TOKEN = "test-token";
  replies.length = 0;
  summaries.length = 0;
  bodies.length = 0;
  return await CodeAgent.create({
    workspace: new WorkspaceExecutor({ workspaceRoot: root, repoName: "repo" }),
    profile: quietProfile(root),
    ...options,
  });
};

const run = async (agent: CodeAgent, prompt: string) => {
  const events: CodeAgentEvent[] = [];
  const off = agent.on((event) => events.push(event));
  await agent.prompt(prompt);
  await agent.waitForIdle();
  off();
  return events;
};

const turnEnds = (events: CodeAgentEvent[]) => events.filter((event) => event.type === "turn_end");

describe("a reply cut off by the output limit", () => {
  test("is continued inside the same turn, which ends done", async () => {
    const agent = await createAgent(await makeTempRoot());
    try {
      replies.push({ text: "Part one", finish: "length" }, { text: " and the end.", finish: "stop" });
      const events = await run(agent, "Write the report.");
      expect(events.filter((event) => event.type === "turn_start")).toHaveLength(1);
      expect(turnEnds(events)).toMatchObject([{ stopReason: "done" }]);
      expect(bodies).toHaveLength(2);
      expect(bodies[1]).toContain("Continue exactly where it stopped");
      const answers = events.flatMap((event) =>
        event.type === "message" && event.role === "assistant" ? [event] : [],
      );
      expect(answers.map((answer) => answer.text)).toEqual(["Part one", " and the end."]);
    } finally {
      agent.dispose();
    }
  });

  test("ends truncated once two continuations were cut off too", async () => {
    const agent = await createAgent(await makeTempRoot());
    try {
      replies.push(...[1, 2, 3].map((n) => ({ text: `part ${n}`, finish: "length" as const })));
      const events = await run(agent, "Write the report.");
      expect(turnEnds(events)).toMatchObject([{ stopReason: "truncated" }]);
      expect(bodies.filter((body) => body.includes("Write the report."))).toHaveLength(3);
    } finally {
      agent.dispose();
    }
  });
});

describe("a tool call written out as text", () => {
  const markup = '<tool_call>{"name":"write","arguments":{"path":"report.md"}}</tool_call>';

  test("is asked for again, and a proper answer then ends the turn done", async () => {
    const agent = await createAgent(await makeTempRoot());
    try {
      replies.push({ text: markup, finish: "stop" }, { text: "Saved.", finish: "stop" });
      const events = await run(agent, "Save it.");
      expect(turnEnds(events)).toMatchObject([{ stopReason: "done" }]);
      expect(bodies[1]).toContain("wrote a tool call out as text");
    } finally {
      agent.dispose();
    }
  });

  test("twice ends the turn as an error the host can offer to retry", async () => {
    const agent = await createAgent(await makeTempRoot());
    try {
      replies.push({ text: markup, finish: "stop" }, { text: markup, finish: "stop" });
      const events = await run(agent, "Save it.");
      expect(turnEnds(events)).toMatchObject([{ stopReason: "error", error: { kind: "malformed_output" } }]);
      expect(bodies).toHaveLength(2);
      // Per prompt: the next prompt is not refused for the last one's retries.
      replies.push({ text: markup, finish: "stop" }, { text: "Saved.", finish: "stop" });
      expect(turnEnds(await run(agent, "Again."))).toMatchObject([{ stopReason: "done" }]);
    } finally {
      agent.dispose();
    }
  });
});

describe("a call the process stopped in the middle of", () => {
  test("is sent on resume with a result saying its outcome is unknown, and the record is left as it was", async () => {
    const root = await makeTempRoot();
    const first = await createAgent(root);
    const sessionId = first.sessionId;
    await run(first, "Save the report.");
    first.dispose();

    // What a killed process leaves: the call is recorded, its result never is.
    const file = CodeSessionIndex.fileOf(akanCodePaths.sessionsDir(root), sessionId) ?? "";
    const lines = readFileSync(file, "utf8").trim().split("\n");
    const last = JSON.parse(lines.at(-1) ?? "{}");
    const call = { type: "toolCall", id: "call_dangling", name: "write", arguments: { path: "report.md" } };
    const dangling = {
      ...last,
      id: "dangling1",
      parentId: last.id,
      message: { ...last.message, content: [call], stopReason: "toolUse" },
    };
    writeFileSync(file, `${[...lines, JSON.stringify(dangling)].join("\n")}\n`);

    const resumed = await createAgent(root, { resume: sessionId });
    try {
      await run(resumed, "Is it saved?");
      const sent = JSON.parse(bodies.at(-1) ?? "{}") as {
        messages: { role: string; tool_call_id?: string; content?: unknown }[];
      };
      const result = sent.messages.find((message) => message.role === "tool");
      expect(result?.tool_call_id).toBe("call_dangling");
      expect(JSON.stringify(result?.content)).toContain(codeAgentOutcomeUnknown);
      expect(readFileSync(file, "utf8")).not.toContain(codeAgentOutcomeUnknown);
    } finally {
      resumed.dispose();
    }
  });
});

describe("compaction", () => {
  // The 20k most recent tokens are kept, so the first turn is summarised only behind a large one.
  const fill = async (agent: CodeAgent) => {
    for (const prompt of ["Write the quarterly report in Korean.", "filler ".repeat(15_000), "Go on."])
      await run(agent, prompt);
  };
  const lastCompaction = (root: string, sessionId: string) => {
    const file = CodeSessionIndex.fileOf(akanCodePaths.sessionsDir(root), sessionId) ?? "";
    const entries = readFileSync(file, "utf8")
      .trim()
      .split("\n")
      .map((line) => JSON.parse(line) as { type: string; summary?: string; details?: AkanCodeSummaryDetails });
    return entries.findLast((entry) => entry.type === "compaction");
  };

  test("keeps the sections, the user's words and a transcript the agent may read", async () => {
    const root = await makeTempRoot();
    const agent = await createAgent(root);
    try {
      await fill(agent);
      await agent.compact();
      const entry = lastCompaction(root, agent.sessionId);
      expect(entry?.summary).toStartWith("## Original request\nA quarterly report");
      expect(entry?.summary).toContain("## Human messages");
      expect(entry?.summary).toContain("### Message 1\nWrite the quarterly report in Korean.");
      const transcript = entry?.details?.akanSummary.transcript ?? "";
      expect(transcript).toBe(
        path.join(akanCodePaths.sessionsDir(root), "transcripts", agent.sessionId, "compaction-1.txt"),
      );
      expect(entry?.summary).toContain(transcript);
      expect(readFileSync(transcript, "utf8")).toContain("[User]: Write the quarterly report in Korean.");
      expect(entry?.details?.akanSummary.fallback).toBe(false);
      const request = bodies.find((body) => body.includes("<conversation>")) ?? "";
      expect(request.indexOf("</conversation>")).toBeLessThan(request.indexOf("## Next step"));
    } finally {
      agent.dispose();
    }
  });

  test("retries a summary that misses a section, then falls back to a mechanical one", async () => {
    const root = await makeTempRoot();
    const agent = await createAgent(root);
    try {
      await fill(agent);
      summaries.push("Too short.", "## Original request\nStill short.", "nothing");
      await agent.compact();
      expect(bodies.filter((body) => body.includes("<conversation>"))).toHaveLength(3);
      expect(bodies.findLast((body) => body.includes("<conversation>"))).toContain("was rejected because");
      const entry = lastCompaction(root, agent.sessionId);
      expect(entry?.details?.akanSummary.fallback).toBe(true);
      expect(entry?.summary).toStartWith("## Summary unavailable");
      expect(entry?.summary).toContain("### Message 1\nWrite the quarterly report in Korean.");
      expect(existsSync(entry?.details?.akanSummary.transcript ?? "")).toBe(true);
    } finally {
      agent.dispose();
    }
  });
});
