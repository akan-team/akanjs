import { describe, expect, test } from "bun:test";
import { codeAgentPresets } from "akanjs/common";
import { AkanCodeSummary } from "./AkanCodeSummary";
import { CodeAgentGate } from "./CodeAgentGate";
import {
  type CodeAgentMessage,
  codeAgentArgumentsRefusal,
  codeAgentCloseUnansweredCalls,
  codeAgentOutcomeUnknown,
  codeAgentWritesCallAsText,
} from "./codeAgentRepair";

const call = (id: string, name = "write", extra: object = {}) => ({
  type: "toolCall",
  id,
  name,
  arguments: {},
  ...extra,
});
const assistant = (content: object[], stopReason = "toolUse") =>
  ({ role: "assistant", content, stopReason, usage: {}, timestamp: 1 }) as unknown as CodeAgentMessage;
const result = (toolCallId: string) =>
  ({
    role: "toolResult",
    toolCallId,
    toolName: "write",
    content: [],
    isError: false,
    timestamp: 1,
  }) as CodeAgentMessage;
const user = (text: string) => ({ role: "user", content: [{ type: "text", text }], timestamp: 1 }) as CodeAgentMessage;
const text = (body: string) => assistant([{ type: "text", text: body }], "stop");

describe("codeAgentCloseUnansweredCalls", () => {
  test("a call with no result gets one saying its outcome is unknown, right after its siblings", () => {
    const closed = codeAgentCloseUnansweredCalls([
      user("save both"),
      assistant([call("a"), call("b")]),
      result("a"),
      user("are they saved?"),
    ]);
    expect(closed?.map((message) => message.role)).toEqual(["user", "assistant", "toolResult", "toolResult", "user"]);
    expect(closed?.[3]).toMatchObject({
      role: "toolResult",
      toolCallId: "b",
      isError: true,
      content: [{ type: "text", text: codeAgentOutcomeUnknown }],
    });
  });

  test("a session that stopped mid-call is closed at its end", () => {
    const closed = codeAgentCloseUnansweredCalls([user("save"), assistant([call("a")])]);
    expect(closed?.at(-1)).toMatchObject({ role: "toolResult", toolCallId: "a" });
  });

  test("leaves a complete record and a failed answer's calls alone", () => {
    expect(codeAgentCloseUnansweredCalls([user("save"), assistant([call("a")]), result("a")])).toBeUndefined();
    // The engine drops a failed answer before sending, so a result for its call would arrive without the call.
    expect(codeAgentCloseUnansweredCalls([assistant([call("a")], "error"), user("again")])).toBeUndefined();
  });
});

describe("codeAgentArgumentsRefusal", () => {
  const sent = "x".repeat(5_000);

  test("a call cut off by the output limit is told to split the work, not to resend it", () => {
    const refusal = codeAgentArgumentsRefusal(
      'Tool call "write" was not executed: the response hit the output token limit',
      { id: "a", name: "write" },
      true,
      ["path", "content"],
    );
    expect(refusal).toContain("cut off");
    expect(refusal).toContain("smaller calls");
  });

  test("broken JSON is named in a line, with the required parameters and without the text that was sent", () => {
    const refusal = codeAgentArgumentsRefusal(
      `Invalid arguments for tool "write": Unexpected end\n\nReceived arguments:\n${sent}`,
      { id: "a", name: "write", argumentsError: `Unexpected end\n\nReceived arguments:\n${sent}` },
      false,
      ["path", "content"],
    );
    expect(refusal).toBe(
      "The write call did not run: its arguments were not valid JSON. Call it again with a JSON object of its declared parameters, and split long content across several calls. Its required parameters: path, content.",
    );
  });

  test("a long echo after a schema failure is dropped and its errors kept; a short one stays", () => {
    const long = `Validation failed for tool "write":\n  - path: must be string\n\nReceived arguments:\n${sent}`;
    const refusal = codeAgentArgumentsRefusal(long, { id: "a", name: "write" }, false, ["path"]);
    expect(refusal).toStartWith('Validation failed for tool "write":\n  - path: must be string');
    expect(refusal).not.toContain(sent);
    const short = 'Validation failed for tool "write":\n  - path: required\n\nReceived arguments:\n{}';
    expect(codeAgentArgumentsRefusal(short, { id: "a", name: "write" }, false, ["path"])).toBeUndefined();
    expect(codeAgentArgumentsRefusal("ENOENT: no such file", { id: "a", name: "read" }, false, [])).toBeUndefined();
  });
});

describe("codeAgentWritesCallAsText", () => {
  test("catches the markup models write when they mean to call", () => {
    expect(codeAgentWritesCallAsText(text('<tool_call>{"name":"write"}</tool_call>'))).toBe(true);
    expect(codeAgentWritesCallAsText(text("<｜tool▁calls▁begin｜><｜tool▁call▁begin｜>write"))).toBe(true);
    expect(codeAgentWritesCallAsText(text('<invoke name="write">'))).toBe(true);
    expect(codeAgentWritesCallAsText(text('[TOOL_CALLS] [{"name":"write"}]'))).toBe(true);
  });

  test("an answer about the markup, a real call or plain prose is not one", () => {
    expect(codeAgentWritesCallAsText(text("Models emit ```\n<tool_call>{}</tool_call>\n``` blocks."))).toBe(false);
    expect(codeAgentWritesCallAsText(text("The `<tool_call>` tag wraps a call."))).toBe(false);
    expect(codeAgentWritesCallAsText(assistant([{ type: "text", text: "<tool_call>" }, call("a")], "stop"))).toBe(
      false,
    );
    expect(codeAgentWritesCallAsText(text("Saved the report."))).toBe(false);
  });
});

describe("AkanCodeSummary", () => {
  const sections = AkanCodeSummary.sections.map((name) => `## ${name}\n${"detail ".repeat(10)}`).join("\n");

  test("a checkpoint is kept only with every section and enough of it", () => {
    expect(AkanCodeSummary.problemOf(sections)).toBeUndefined();
    expect(AkanCodeSummary.problemOf(sections.replace("## Errors and fixes", "## Problems"))).toBe(
      "it lacks the sections Errors and fixes",
    );
    expect(AkanCodeSummary.problemOf(AkanCodeSummary.sections.map((name) => `## ${name}\nx`).join("\n"))).toContain(
      "under the 400",
    );
  });

  test("the instructions come after the conversation, and a rejection says why", () => {
    const prompt = AkanCodeSummary.prompt("[User]: hi", undefined, undefined, "it lacks the sections Done");
    expect(prompt.indexOf("</conversation>")).toBeLessThan(prompt.indexOf("## Original request"));
    expect(prompt).toContain("rejected because it lacks the sections Done");
  });

  test("the first message is always kept, then the newest that fit, and the gap is counted", () => {
    const quoted = AkanCodeSummary.humanMessages(["first ask", "a".repeat(50), "b".repeat(50), "latest"], 70);
    expect(quoted).toContain("### Message 1\nfirst ask");
    expect(quoted).toContain("(1 message after the first are left out; the transcript has them.)");
    expect(quoted).toContain(`### Message 3\n${"b".repeat(50)}`);
    expect(quoted).toContain("### Message 4\nlatest");
    expect(quoted).not.toContain("a".repeat(50));
    expect(AkanCodeSummary.humanMessages([], 100)).toBe("");
  });

  test("an over-long first message keeps its head and tail", () => {
    const clipped = AkanCodeSummary.clip(`${"h".repeat(500)}${"t".repeat(500)}`, 200);
    expect(clipped).toStartWith("h".repeat(140));
    expect(clipped).toContain("characters cut");
    expect(clipped).toEndWith("t".repeat(20));
  });

  test("file lists carry over, and a file modified later leaves the read list", () => {
    const files = AkanCodeSummary.files(
      { read: new Set(["b.md", "c.md"]), written: new Set(["c.md"]), edited: new Set() },
      { readFiles: ["a.md"], modifiedFiles: ["d.md"] },
    );
    expect(files).toEqual({ readFiles: ["a.md", "b.md"], modifiedFiles: ["c.md", "d.md"] });
  });

  test("a failed summary still keeps the quotations, the files and the transcript", () => {
    const summary = AkanCodeSummary.compose(
      AkanCodeSummary.fallbackDigest("it lacks the sections Done", "## Original request\nold"),
      AkanCodeSummary.humanMessages(["first ask"], 1_000),
      { readFiles: [], modifiedFiles: ["report.md"] },
      "/sessions/transcripts/s1/compaction-1.txt",
    );
    expect(summary).toContain("## Summary unavailable");
    expect(summary).toContain("## Earlier summary\n## Original request\nold");
    expect(summary).toContain("### Message 1\nfirst ask");
    expect(summary).toContain("Modified: report.md\nRead: (none)");
    expect(summary).toContain("/sessions/transcripts/s1/compaction-1.txt");
  });
});

describe("CodeAgentGate own record", () => {
  test("the agent reads its compaction transcripts outside its root but never writes them", () => {
    const gate = new CodeAgentGate(codeAgentPresets.office("/srv/member/files"));
    const transcript = "/srv/sessions/transcripts/s1/compaction-1.txt";
    expect(gate.verdict("read", { path: transcript }).block).toContain("outside the agent root");
    gate.allowReading("/srv/sessions/transcripts/s1");
    expect(gate.verdict("read", { path: transcript })).toEqual({});
    expect(gate.verdict("grep", { pattern: "invoice", path: "/srv/sessions/transcripts/s1" })).toEqual({});
    expect(gate.verdict("write", { path: transcript }).block).toContain("read-only");
    expect(gate.verdict("read", { path: "/srv/sessions/transcripts/s2/compaction-1.txt" }).block).toContain(
      "outside the agent root",
    );
  });
});
