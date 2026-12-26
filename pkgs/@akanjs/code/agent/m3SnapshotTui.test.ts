import { describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { tempDirs } from "@akanjs/devkit/test/testHelpers";
import { CodeTuiDiff } from "../tui/CodeTuiDiff";
import { CodeTuiEditor } from "../tui/CodeTuiEditor";
import { CodeTuiFiles } from "../tui/CodeTuiFiles";
import { CodeTuiParts } from "../tui/CodeTuiParts";
import { CodeSnapshotStore } from "./CodeSnapshotStore";

const makeTempRoot = tempDirs("akan-code-m3-");

describe("CodeSnapshotStore", () => {
  test("captures snapshots async/sync, diffs, steps back through multiple /undo calls and redoes losslessly", async () => {
    const root = await makeTempRoot();
    const storeDir = path.join(root, ".shadow");
    const work = path.join(root, "work");
    mkdirSync(work, { recursive: true });
    writeFileSync(path.join(work, "a.ts"), "export const a = 1;\n");

    const store = new CodeSnapshotStore(work, storeDir);
    const snap1 = await store.captureAsync("initial");
    expect(snap1?.id).toBe("snap-1");

    writeFileSync(path.join(work, "a.ts"), "export const a = 2;\n");
    const snap2 = await store.captureAsync("second");
    expect(snap2?.id).toBe("snap-2");

    writeFileSync(path.join(work, "a.ts"), "export const a = 3;\n");
    writeFileSync(path.join(work, "b.ts"), "export const b = 3;\n");

    const patch = await store.diffAsync("snap-1");
    expect(patch).toContain("-export const a = 1;");
    expect(patch).toContain("+export const a = 3;");
    expect(patch).toContain("+export const b = 3;");

    const undo1 = await store.stageRevertAsync(undefined, { all: true });
    expect(undo1?.checkpointId).toBe("snap-2");
    expect(readFileSync(path.join(work, "a.ts"), "utf8")).toBe("export const a = 2;\n");
    expect(existsSync(path.join(work, "b.ts"))).toBe(false);

    const undo2 = await store.stageRevertAsync(undefined, { all: true });
    expect(undo2?.checkpointId).toBe("snap-1");
    expect(readFileSync(path.join(work, "a.ts"), "utf8")).toBe("export const a = 1;\n");
    expect(store.canRedo).toBe(true);

    const redo1 = await store.redoAsync();
    expect(redo1?.restored).toContain("a.ts");
    expect(readFileSync(path.join(work, "a.ts"), "utf8")).toBe("export const a = 2;\n");

    const redo2 = await store.redoAsync();
    expect(redo2?.restored).toContain("b.ts");
    expect(readFileSync(path.join(work, "a.ts"), "utf8")).toBe("export const a = 3;\n");
    expect(readFileSync(path.join(work, "b.ts"), "utf8")).toBe("export const b = 3;\n");
    expect(store.canRedo).toBe(false);
    expect(existsSync(path.join(work, ".git"))).toBe(false);

    await store.reset();
    expect(store.list).toEqual([]);
  });
});

describe("an undo in a folder that ignores nothing", () => {
  test("leaves the record the running session keeps there", async () => {
    const root = await makeTempRoot();
    const work = path.join(root, "work");
    const record = path.join(work, ".akan", "code", "sessions", "s1.jsonl");
    mkdirSync(path.dirname(record), { recursive: true });
    writeFileSync(record, "first\n");
    writeFileSync(path.join(work, "a.ts"), "1\n");
    const store = new CodeSnapshotStore(work, path.join(root, "stores"));
    await store.captureAsync("one");
    writeFileSync(record, "first\nsecond\n");
    writeFileSync(path.join(work, "a.ts"), "2\n");
    expect((await store.stageRevertAsync(undefined, { all: true }))?.restored).toEqual(["a.ts"]);
    expect(readFileSync(record, "utf8")).toBe("first\nsecond\n");
    await store.dispose();
  });
});

describe("M3 TUI helpers", () => {
  test("CodeTuiDiff colors unified diffs and highlights TS syntax linearly", () => {
    const rows = CodeTuiDiff.diffRows("@@ -1 +1 @@\n-old\n+new\n");
    expect(rows[0]?.spans[0]?.color).toBe("cyan");
    expect(rows[1]?.spans[0]?.color).toBe("red");
    expect(rows[2]?.spans[0]?.color).toBe("green");

    const spans = CodeTuiDiff.highlightLine('const x = "hi\\"there"; // note', "ts");
    expect(spans.some((s) => s.text === "const" && s.color === "cyan")).toBe(true);
    expect(spans.some((s) => s.text === '"hi\\"there"' && s.color === "yellow")).toBe(true);
    expect(spans.some((s) => s.text === "// note" && s.dim)).toBe(true);

    const adversarial = `"${'\\"'.repeat(2_000)}`;
    const parsed = CodeTuiDiff.highlightLine(adversarial, "ts");
    expect(parsed[0]?.color).toBe("yellow");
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

  test("CodeTuiParts shows ok tool output and folds compaction notices until showToolOutput is enabled", () => {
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

    const notice = {
      id: "n1",
      kind: "notice" as const,
      level: "info" as const,
      text: "Compacted 42 messages\nSummary line 1\nSummary line 2\nSummary line 3",
    };
    const folded = CodeTuiParts.rows(notice, 80, { showToolOutput: false });
    expect(folded.length).toBe(1);
    expect(folded[0]?.spans[0]?.text).toContain("^o to expand");
    expect(CodeTuiParts.rows(notice, 80, { showToolOutput: true }).length).toBe(4);
  });
});
