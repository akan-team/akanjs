import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import path from "node:path";
import { HashlineCore } from "../tools/HashlineCore";
import type { CodeAgentProfile } from "../wire";
import { scriptedAgents } from "./codeAgentScript.fixture";
import { CodeAgentSuspended } from "./CodeAgentSuspended";

const { calls, makeTempRoot, open, profileOf } = scriptedAgents("akan-code-approval-input-");
const content = Array.from({ length: 300 }, (_, at) => `line ${at}`).join("\n");

describe("what a person is asked about", () => {
  test("is the whole call where the session suspends, for the worker that resumes it as well", async () => {
    const root = await makeTempRoot();
    const profile = profileOf("web", root, ["write"]);
    const before = await open(root, profile);
    calls.push({ name: "write", args: { path: "note.txt", content } });
    await before.agent.prompt("go");
    await before.agent.waitForIdle();
    const { sessionId } = before.agent;
    const [asked] = before.all("approval");
    before.agent.dispose();
    expect(asked?.request.summary).toBe("write note.txt");
    expect(asked?.request.input).toEqual([
      { label: "path", text: "note.txt" },
      { label: "content", text: content },
    ]);

    const { agent, all } = await open(root, profile, { resume: sessionId });
    try {
      agent.announce();
      expect(all("approval")[0]?.request).toEqual(asked?.request);
      await agent.approve(asked?.request.approvalId ?? "", false);
    } finally {
      agent.dispose();
    }
  }, 20_000);

  test("is the whole command where the session waits, and the command that runs is that one", async () => {
    const root = await makeTempRoot();
    const profile: CodeAgentProfile = { ...profileOf("local", root, ["bash"]), approval: "all" };
    const { agent, all, first } = await open(root, profile);
    const command = `printf '%s' ${"a".repeat(400)}\u200b > out.txt`;
    calls.push({ name: "bash", args: { command } });
    try {
      const turn = agent.prompt("go");
      const { request } = await first("approval");
      expect(request.summary).toHaveLength(200);
      expect(request.input).toEqual([{ label: "command", text: command.replace("\u200b", "⟨U+200B⟩"), written: 1 }]);
      await agent.approve(request.approvalId, true);
      await turn;
      expect(all("tool_end")[0]?.outcome).toBe("ok");
      expect(readFileSync(path.join(root, "out.txt"), "utf8")).toBe(`${"a".repeat(400)}\u200b`);
    } finally {
      agent.dispose();
    }
  }, 20_000);

  test("has the lines an edit by anchors takes away, which its input names by number", async () => {
    const root = await makeTempRoot();
    await Bun.write(path.join(root, "a.ts"), "one\ntwo\nthree\nfour\n");
    const anchor = (line: number, text: string) => `${line}#${HashlineCore.lineHash(text, line)}`;
    const { agent, all } = await open(root, profileOf("web", root, ["read", "edit"]));
    const edits = [
      { op: "replace", anchor: anchor(2, "two"), endAnchor: anchor(3, "three"), content: "2" },
      { op: "insert_after", anchor: anchor(4, "four"), content: "five" },
      { op: "delete", anchor: anchor(1, "another") },
    ];
    calls.push({ name: "hashline_edit", args: { path: "a.ts", edits } });
    try {
      await agent.prompt("go");
      await agent.waitForIdle();
      const { input } = all("approval")[0]?.request ?? {};
      expect(input?.map(({ label, text }) => [label, text])).toEqual([
        ["path", "a.ts"],
        ["edits · 1 · op", "replace"],
        ["edits · 1 · anchor", anchor(2, "two")],
        ["edits · 1 · endAnchor", anchor(3, "three")],
        ["edits · 1 · lines now", "two\nthree"],
        ["edits · 1 · content", "2"],
        ["edits · 2 · op", "insert_after"],
        ["edits · 2 · anchor", anchor(4, "four")],
        ["edits · 2 · content", "five"],
        ["edits · 3 · op", "delete"],
        ["edits · 3 · anchor", anchor(1, "another")],
        ["edits · 3 · lines now", "The file does not have the lines these anchors name, so this edit would fail."],
      ]);
    } finally {
      agent.dispose();
    }
  }, 20_000);

  test("has a title with nothing invisible in it", async () => {
    const root = await makeTempRoot();
    const { agent, all } = await open(root, profileOf("web", root, ["write"]));
    calls.push({ name: "write", args: { path: "a\u202etxt.sh", content: "x" } });
    try {
      await agent.prompt("go");
      await agent.waitForIdle();
      expect(all("approval")[0]?.request.summary).toBe("write a⟨U+202E⟩txt.sh");
    } finally {
      agent.dispose();
    }
  }, 20_000);

  test("is read from a file an engine before the field left, with nothing added to it", async () => {
    const root = await makeTempRoot();
    const file = path.join(root, "old.suspended.json");
    const request = { approvalId: "a1", toolCallId: "c0", name: "write", summary: "write a.ts", policy: "writes" };
    await Bun.write(file, JSON.stringify({ approvals: [request] }));
    expect(new CodeAgentSuspended(file).approvals).toEqual([request as never]);
  });
});
