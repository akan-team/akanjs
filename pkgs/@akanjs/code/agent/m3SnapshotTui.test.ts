import { describe, expect, test } from "bun:test";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { tempDirs } from "@akanjs/devkit/test/testHelpers";
import { CodeTuiDiff } from "../tui/CodeTuiDiff";
import { CodeTuiEditor } from "../tui/CodeTuiEditor";
import { CodeTuiFiles } from "../tui/CodeTuiFiles";
import { CodeTuiParts } from "../tui/CodeTuiParts";
import { CodeSnapshotStore } from "./CodeSnapshotStore";

const makeTempRoot = tempDirs("akan-code-m3-");

describe("CodeSnapshotStore", () => {
  test("captures snapshots, generates unified diffs, reverts modifications/additions and redoes losslessly", async () => {
    const root = await makeTempRoot();
    const storeDir = path.join(root, ".shadow");
    const work = path.join(root, "work");
    const { mkdirSync } = await import("node:fs");
    mkdirSync(work, { recursive: true });
    writeFileSync(path.join(work, "a.ts"), "export const a = 1;\n");

    const store = new CodeSnapshotStore(work, storeDir);
    const snap1 = store.capture("initial");
    expect(snap1?.id).toBe("snap-1");

    writeFileSync(path.join(work, "a.ts"), "export const a = 2;\n");
    writeFileSync(path.join(work, "b.ts"), "export const b = 3;\n");

    const patch = store.diff("snap-1");
    expect(patch).toContain("-export const a = 1;");
    expect(patch).toContain("+export const a = 2;");
    expect(patch).toContain("+export const b = 3;");

    const undone = store.stageRevert("snap-1");
    expect(undone?.restored).toContain("a.ts");
    expect(undone?.deleted).toContain("b.ts");
    expect(readFileSync(path.join(work, "a.ts"), "utf8")).toBe("export const a = 1;\n");
    expect(existsSync(path.join(work, "b.ts"))).toBe(false);
    expect(store.canRedo).toBe(true);

    const redone = store.redo();
    expect(redone?.restored).toContain("a.ts");
    expect(redone?.restored).toContain("b.ts");
    expect(readFileSync(path.join(work, "a.ts"), "utf8")).toBe("export const a = 2;\n");
    expect(readFileSync(path.join(work, "b.ts"), "utf8")).toBe("export const b = 3;\n");
    expect(store.canRedo).toBe(false);
    expect(existsSync(path.join(work, ".git"))).toBe(false);
  });
});

describe("M3 TUI helpers", () => {
  test("CodeTuiDiff colors unified diffs and highlights TS syntax", () => {
    const rows = CodeTuiDiff.diffRows("@@ -1 +1 @@\n-old\n+new\n");
    expect(rows[0]?.spans[0]?.color).toBe("cyan");
    expect(rows[1]?.spans[0]?.color).toBe("red");
    expect(rows[2]?.spans[0]?.color).toBe("green");

    const spans = CodeTuiDiff.highlightLine('const x = "hi"; // note', "ts");
    expect(spans.some((s) => s.text === "const" && s.color === "cyan")).toBe(true);
    expect(spans.some((s) => s.text === '"hi"' && s.color === "yellow")).toBe(true);
    expect(spans.some((s) => s.text === "// note" && s.dim)).toBe(true);
  });

  test("CodeTuiEditor.deleteToLineEnd deletes only to newline", () => {
    const editor = new CodeTuiEditor();
    editor.set("hello world\nsecond", 5);
    editor.deleteToLineEnd();
    expect(editor.text).toBe("hello\nsecond");
  });

  test("CodeTuiFiles supports fuzzy subsequence match, frecency boost and #L suffix", async () => {
    const root = await makeTempRoot();
    Bun.spawnSync(["git", "init"], { cwd: root });
    writeFileSync(path.join(root, "alphaBeta.ts"), "1");
    writeFileSync(path.join(root, "gammaDelta.ts"), "2");
    const files = new CodeTuiFiles(root);
    await files.load();
    expect(files.match("ab")).toEqual(["alphaBeta.ts"]);
    expect(files.match("alphaBeta.ts#L10-20")).toEqual(["alphaBeta.ts"]);
    files.touch("gammaDelta.ts");
    expect(files.match("")[0]).toBe("gammaDelta.ts");
  });

  test("CodeTuiParts shows ok tool output only when showToolOutput is enabled", () => {
    const part = {
      id: "t1",
      kind: "tool" as const,
      tool: { toolCallId: "t1", name: "bash", op: "execute" as const, title: "bash(echo hi)" },
      outcome: "ok" as const,
      output: "hello world",
      truncated: false,
    };
    expect(CodeTuiParts.rows(part, 80, { showToolOutput: false })).toHaveLength(1);
    expect(CodeTuiParts.rows(part, 80, { showToolOutput: true }).length).toBeGreaterThan(1);
  });
});
