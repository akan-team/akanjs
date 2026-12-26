import { afterAll, describe, expect, test } from "bun:test";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { CodeAgentSuspended } from "./CodeAgentSuspended";

const dir = mkdtempSync(path.join(tmpdir(), "akan-suspended-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

const question = {
  questionId: "qx.1",
  prompt: "Which app?",
  kind: "select" as const,
  options: [{ key: "a", label: "akan" }],
};
const approval = {
  approvalId: "ax.2",
  toolCallId: "c1",
  name: "write",
  summary: "write a.ts",
  policy: "writes" as const,
};

describe("CodeAgentSuspended", () => {
  test("a restarted worker reads back what it was waiting on, and each ask is taken once", () => {
    const file = CodeAgentSuspended.fileOf(dir, "s1");
    const before = new CodeAgentSuspended(file);
    before.setQuestion(question);
    before.addApproval(approval, "digest of the call");

    const after = new CodeAgentSuspended(file);
    expect(after.question).toEqual(question);
    expect(after.approvals).toEqual([approval]);
    expect(after.takeQuestion("qx.1")).toEqual(question);
    expect(after.takeQuestion("qx.1")).toBeUndefined();
    expect(after.takeApproval("ax.2", false)).toEqual(approval);
    expect(after.takeApproval("ax.2", false)).toBeUndefined();
    expect(existsSync(file ?? "")).toBe(false);
  });

  test("a memory session keeps its asks without touching disk", () => {
    const memory = new CodeAgentSuspended(CodeAgentSuspended.fileOf(undefined, "s2"));
    memory.setQuestion(question);
    expect(memory.takeQuestion("other")).toBeUndefined();
    expect(memory.takeQuestion("qx.1")).toEqual(question);
  });

  test("a file written before approvals named their call still has its asks, and an approval from it lets nothing run", () => {
    const file = CodeAgentSuspended.fileOf(dir, "s3") ?? "";
    writeFileSync(file, JSON.stringify({ question, approvals: [approval] }));
    const older = new CodeAgentSuspended(file);
    expect(older.question).toEqual(question);
    expect(older.takeApproval("ax.2", true)).toEqual(approval);
    expect(older.hasPermits).toBe(false);
  });

  test("a permit goes with the file it is in, and a file that cannot be read holds none", () => {
    const file = CodeAgentSuspended.fileOf(dir, "s4") ?? "";
    const before = new CodeAgentSuspended(file);
    before.addApproval(approval, "digest");
    before.takeApproval("ax.2", true);
    const after = new CodeAgentSuspended(file);
    expect(after.takePermit("another digest")).toBe(false);
    expect(after.takePermit("digest")).toBe(true);
    expect(after.takePermit("digest")).toBe(false);
    expect(existsSync(file)).toBe(false);

    writeFileSync(file, '{"permits":["digest"');
    expect(new CodeAgentSuspended(file).hasPermits).toBe(false);
  });
});
