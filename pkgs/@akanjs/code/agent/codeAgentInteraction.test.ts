import { describe, expect, test } from "bun:test";
import { existsSync } from "node:fs";
import path from "node:path";
import { akanCodePaths } from "@akanjs/devkit/codeAgent";
import type { CodeAgentEventBody } from "../wire";
import { CodeAgentAllowed } from "./CodeAgentAllowed";
import { CodeAgentInteraction } from "./CodeAgentInteraction";
import { scriptedAgents } from "./codeAgentScript.fixture";
import { CodeAgentSuspended } from "./CodeAgentSuspended";

const { calls, makeTempRoot, open, profileOf } = scriptedAgents("akan-code-interaction-");
const question = {
  prompt: "Which app?",
  kind: "select" as const,
  options: [
    { key: "a", label: "akan" },
    { key: "m", label: "minimal" },
  ],
};

describe("a session that waits for its answers", () => {
  test("a question resolves to the answer in prose, once, and to nothing when it was skipped", async () => {
    const root = await makeTempRoot();
    const { agent, all } = await open(root, profileOf("local", root));
    try {
      const asked = agent.ask(question);
      const [{ question: shown }] = all("question");
      expect(shown).toMatchObject(question);
      expect(await agent.answer("another question", { keys: ["a"] })).toBe(false);
      const answer = { keys: ["a", "m"], text: "both" };
      expect(await agent.answer(shown.questionId, answer)).toBe(true);
      expect(await asked).toBe("akan, minimal — both");
      expect(await agent.answer(shown.questionId, answer)).toBe(false);
      expect(all("question_resolved")).toMatchObject([
        { questionId: shown.questionId, answer, rendered: "akan, minimal — both" },
      ]);

      const skipped = agent.ask(question);
      expect(await agent.answer(all("question")[1]?.question.questionId ?? "", {})).toBe(true);
      expect(await skipped).toBeUndefined();
      expect(all("turn_start")).toEqual([]);
    } finally {
      agent.dispose();
    }
  });

  test("a stop, a new session and the end of the agent let go of what still waits for an answer", async () => {
    const root = await makeTempRoot();
    const { agent } = await open(root, profileOf("local", root));
    try {
      const atStop = agent.ask(question);
      await agent.abort();
      expect(await atStop).toBeUndefined();

      const atNewSession = agent.ask(question);
      await agent.newSession();
      expect(await atNewSession).toBeUndefined();

      const atEnd = agent.ask(question);
      agent.dispose();
      expect(await atEnd).toBeUndefined();
    } finally {
      agent.dispose();
    }
  });

  test("a declined command does not run, and the model reads that the user declined it", async () => {
    const root = await makeTempRoot();
    const { agent, all, first } = await open(root, profileOf("local", root, ["bash"]));
    try {
      calls.push({ name: "bash", args: { command: "touch made.txt" } });
      const turn = agent.prompt("go");
      const { request } = await first("approval");
      expect(request).toMatchObject({ name: "bash", summary: "run: touch made.txt", policy: "commands" });
      expect(all("tool_start").map(({ tool }) => tool.toolCallId)).toEqual([request.toolCallId]);
      expect(await agent.approve("another approval", true)).toBe(false);
      expect(await agent.approve(request.approvalId, false, "session")).toBe(true);
      await turn;

      expect(await agent.approve(request.approvalId, true)).toBe(false);
      expect(all("approval_resolved")).toMatchObject([{ approvalId: request.approvalId, approved: false }]);
      expect(all("tool_end")).toMatchObject([{ outcome: "blocked", output: "The user declined this action." }]);
      expect(all("turn_end")).toMatchObject([{ stopReason: "done" }]);
      expect(existsSync(path.join(root, "made.txt"))).toBe(false);
      expect(agent.allowed.names).toEqual([]);
    } finally {
      agent.dispose();
    }
  }, 20_000);

  test("what is allowed for the session is kept for the next one only where the environment asks for it", async () => {
    const root = await makeTempRoot();
    const profile = profileOf("local", root, ["bash"]);
    const allowEcho = async () => {
      const { agent, first } = await open(root, profile);
      try {
        const before = agent.allowed.names;
        calls.push({ name: "bash", args: { command: "echo one" } });
        const turn = agent.prompt("go");
        const { request } = await first("approval");
        await agent.approve(request.approvalId, true, "session");
        await turn;
        return { before, after: agent.allowed.names };
      } finally {
        agent.dispose();
      }
    };
    expect(await allowEcho()).toEqual({ before: [], after: ["echo"] });
    process.env.AKAN_CODE_PERSIST_APPROVALS = "1";
    expect(await allowEcho()).toEqual({ before: [], after: ["echo"] });
    const { agent } = await open(root, profile);
    expect(agent.allowed.names).toEqual(["echo"]);
    agent.dispose();
  }, 30_000);
});

describe("a session that suspends to ask", () => {
  const suspendedFileOf = (root: string, sessionId: string) =>
    CodeAgentSuspended.fileOf(akanCodePaths.sessionsDir(root), sessionId) ?? "";

  test("a question ends its turn as awaiting, and its answer opens the next one", async () => {
    const root = await makeTempRoot();
    const { agent, all } = await open(root, profileOf("web", root));
    try {
      calls.push({ name: "ask_user", args: { questions: [{ question: "Which app?", options: [{ label: "akan" }] }] } });
      await agent.prompt("go");
      await agent.waitForIdle();
      const { questionId, options } = all("question")[0]?.question ?? { questionId: "" };
      expect(all("turn_end").map(({ stopReason }) => stopReason)).toEqual(["awaiting"]);
      expect(existsSync(suspendedFileOf(root, agent.sessionId))).toBe(true);

      expect(await agent.answer("another question", {})).toBe(false);
      expect(await agent.answer(questionId, { keys: [options?.[0]?.key ?? ""] })).toBe(true);
      await agent.waitForIdle();
      expect(await agent.answer(questionId, {})).toBe(false);

      expect(all("question_resolved")).toMatchObject([{ questionId, rendered: "akan" }]);
      expect(all("turn_start").map(({ cause }) => cause)).toMatchObject([{ kind: "prompt" }, { kind: "answer" }]);
      expect(all("message").filter(({ role }) => role === "user")).toMatchObject([
        { text: "go" },
        { text: "The user answered: akan\nContinue the task.", origin: { kind: "answer" } },
      ]);
      expect(existsSync(suspendedFileOf(root, agent.sessionId))).toBe(false);
    } finally {
      agent.dispose();
    }
  }, 20_000);

  test("an approval ends its turn as awaiting and offers nothing for the session; a no opens no turn, a yes does", async () => {
    const root = await makeTempRoot();
    const { agent, all } = await open(root, profileOf("web", root, ["write"]));
    const askedToWrite = async () => {
      calls.push({ name: "write", args: { path: "note.txt", content: "hi\n" } });
      await agent.prompt("go");
      await agent.waitForIdle();
      return all("approval").at(-1)?.request ?? { approvalId: "", remember: undefined };
    };
    try {
      const declined = await askedToWrite();
      expect(declined).toMatchObject({ name: "write", summary: "write note.txt", policy: "writes" });
      expect(declined.remember).toBeUndefined();
      expect(all("turn_end").map(({ stopReason }) => stopReason)).toEqual(["awaiting"]);
      expect(existsSync(path.join(root, "note.txt"))).toBe(false);
      expect(await agent.approve(declined.approvalId, false)).toBe(true);
      expect(await agent.approve(declined.approvalId, true)).toBe(false);
      expect(all("turn_start")).toHaveLength(1);

      const approved = await askedToWrite();
      expect(await agent.approve(approved.approvalId, true)).toBe(true);
      await agent.waitForIdle();
      expect(all("approval_resolved").map(({ approved }) => approved)).toEqual([false, true]);
      expect(all("message").findLast(({ role }) => role === "user")).toMatchObject({
        text: expect.stringContaining(
          "The user approved this call of yours: write note.txt\nMake that `write` call again",
        ),
        origin: { kind: "answer" },
      });
    } finally {
      agent.dispose();
    }
  }, 20_000);

  test("a worker that resumes the session shows both asks again, and an answer to it counts", async () => {
    const root = await makeTempRoot();
    const profile = profileOf("web", root, ["write"]);
    const before = await open(root, profile);
    calls.push({ name: "write", args: { path: "note.txt", content: "hi\n" } });
    await before.agent.prompt("go");
    await before.agent.waitForIdle();
    await before.agent.ask(question);
    const { sessionId } = before.agent;
    before.agent.dispose();

    const { agent, all } = await open(root, profile, { resume: sessionId });
    try {
      agent.announce();
      expect(agent.sessionId).toBe(sessionId);
      const [shown] = all("question");
      const [pending] = all("approval");
      expect(shown?.question).toEqual(before.all("question")[0]?.question);
      expect(pending?.request).toEqual(before.all("approval")[0]?.request);
      expect(await agent.approve(pending?.request.approvalId ?? "", false)).toBe(true);
      expect(await agent.answer(shown?.question.questionId ?? "", { keys: ["m"] })).toBe(true);
      await agent.waitForIdle();
      expect(existsSync(suspendedFileOf(root, sessionId))).toBe(false);
    } finally {
      agent.dispose();
    }
  }, 20_000);

  test("a new session leaves the asks of the one before it behind", async () => {
    const root = await makeTempRoot();
    const { agent, all } = await open(root, profileOf("web", root));
    try {
      await agent.ask(question);
      const { sessionId } = agent;
      expect(existsSync(suspendedFileOf(root, sessionId))).toBe(true);
      await agent.newSession();
      expect(existsSync(suspendedFileOf(root, sessionId))).toBe(false);
      expect(await agent.answer(all("question")[0]?.question.questionId ?? "", {})).toBe(false);

      await agent.ask(question);
      expect(existsSync(suspendedFileOf(root, agent.sessionId))).toBe(true);
    } finally {
      agent.dispose();
    }
  });
});

describe("a session nobody can be asked in", () => {
  test("a question is skipped and says why, and a write that would be asked about runs", async () => {
    const root = await makeTempRoot();
    const { agent, all } = await open(root, {
      ...profileOf("local", root, ["bash", "write"]),
      approval: "all",
      ui: { canPrompt: false },
    });
    try {
      expect(await agent.ask(question)).toBeUndefined();
      expect(all("question_skipped")).toMatchObject([{ question, reason: "no-host" }]);
      expect(all("question")).toEqual([]);

      calls.push({ name: "write", args: { path: "note.txt", content: "hi\n" } });
      await agent.prompt("go");
      await agent.waitForIdle();
      expect(all("approval")).toEqual([]);
      expect(all("tool_end")).toMatchObject([{ outcome: "ok" }]);
      expect(existsSync(path.join(root, "note.txt"))).toBe(true);
    } finally {
      agent.dispose();
    }
  }, 20_000);
});

test("an answer for the session settles whatever else waits for the same commands, and nothing more", async () => {
  const events: CodeAgentEventBody[] = [];
  const interaction = new CodeAgentInteraction({
    profile: profileOf("local", "/workspace"),
    allowed: new CodeAgentAllowed(),
    workspaceRoot: () => "/workspace",
    cwd: () => "/workspace",
    emit: (body) => events.push(body),
    prompt: async () => {},
    onAwaiting: () => {},
  });
  const one = interaction.requestApproval({ toolCallId: "c1", toolName: "bash", input: {} }, "run: echo one", ["echo"]);
  const two = interaction.requestApproval({ toolCallId: "c2", toolName: "bash", input: {} }, "run: echo two", ["echo"]);
  const list = interaction.requestApproval({ toolCallId: "c3", toolName: "bash", input: {} }, "run: ls", ["ls"]);
  const [first, second] = events.flatMap((event) => (event.type === "approval" ? [event.request.approvalId] : []));

  expect(await interaction.approve(first ?? "", true, "session")).toBe(true);
  expect(await Promise.all([one, two])).toEqual(["approved", "approved"]);
  expect(events.filter(({ type }) => type === "approval_resolved")).toEqual([
    { type: "approval_resolved", approvalId: first, approved: true, remembered: ["echo"] },
    { type: "approval_resolved", approvalId: second, approved: true },
  ]);
  interaction.clear();
  expect(await list).toBe("declined");
});
