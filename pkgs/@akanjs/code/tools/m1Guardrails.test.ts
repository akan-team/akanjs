import { describe, expect, test } from "bun:test";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { tempDirs } from "@akanjs/devkit/test/testHelpers";
import type { ExtensionAPI, InlineExtension, ToolCallEvent, ToolResultEvent } from "@earendil-works/pi-coding-agent";
import { AkanDynamicRules } from "../agent/AkanDynamicRules";
import { AkanTtsr } from "../agent/AkanTtsr";
import { AkanEditGuard } from "./AkanEditGuard";
import { HashlineCore, HashlineMismatchError } from "./HashlineCore";
import { HashlineEditPack } from "./HashlineEditPack";

const makeTempRoot = tempDirs("akan-code-m1-");

const wireExtension = (ext: InlineExtension | undefined) => {
  const handlers = new Map<string, ((event: never) => unknown)[]>();
  const tools = new Map<string, { execute: (id: string, params: never) => Promise<unknown> }>();
  if (ext && "factory" in ext)
    ext.factory({
      on: (name: string, fn: (event: never) => unknown) => {
        handlers.set(name, [...(handlers.get(name) ?? []), fn]);
        return () => {};
      },
      registerTool: (tool: { name: string; execute: (id: string, params: never) => Promise<unknown> }) => {
        tools.set(tool.name, tool);
      },
    } as unknown as ExtensionAPI);
  return {
    fire: (name: string, event: unknown) => handlers.get(name)?.[0]?.(event as never),
    tool: (name: string) => tools.get(name),
  };
};

describe("HashlineCore", () => {
  test("produces distinct hashes for identical brace/blank lines via line-number seeding", () => {
    expect(HashlineCore.lineHash("}", 2)).not.toBe(HashlineCore.lineHash("}", 10));
    expect(HashlineCore.lineHash("const a = 1;", 2)).toBe(HashlineCore.lineHash("const a = 1;", 10));
  });

  test("applies multi-hunk edits bottom-up while preserving CRLF and BOM", () => {
    const source = "\uFEFFline one\r\n  line two\r\nline three\r\nline four\r\n";
    const h1 = HashlineCore.lineHash("line one", 1);
    const h2 = HashlineCore.lineHash("  line two", 2);
    const h4 = HashlineCore.lineHash("line four", 4);
    const { content, applied } = HashlineCore.apply(source, [
      { op: "insert_before", anchor: `1#${h1}`, content: "header" },
      { op: "replace", anchor: `2#${h2}`, content: "line two updated" },
      { op: "delete", anchor: `4#${h4}` },
    ]);
    expect(applied).toBe(3);
    expect(content).toBe("\uFEFFheader\r\nline one\r\n  line two updated\r\nline three\r\n");
  });

  test("strips accidentally echoed LINE#HH| prefixes from replacement content", () => {
    const source = "alpha\nbeta\n";
    const h1 = HashlineCore.lineHash("alpha", 1);
    const { content } = HashlineCore.apply(source, [{ op: "replace", anchor: `1#${h1}`, content: `1#${h1}|ALPHA` }]);
    expect(content).toBe("ALPHA\nbeta\n");
  });

  test("throws HashlineMismatchError with fresh context and moved-line hint", () => {
    const source = "intro\nconst target = 42;\noutro\n";
    const hTarget = HashlineCore.lineHash("const target = 42;", 2);
    expect(() =>
      HashlineCore.apply(source, [{ op: "replace", anchor: `1#${hTarget}`, content: "const target = 99;" }]),
    ).toThrow(HashlineMismatchError);
    try {
      HashlineCore.apply(source, [{ op: "replace", anchor: `1#${hTarget}`, content: "const target = 99;" }]);
    } catch (error) {
      expect(error instanceof HashlineMismatchError).toBe(true);
      if (error instanceof HashlineMismatchError) {
        expect(error.mismatches[0]?.movedTo).toBe(2);
        expect(error.message).toContain(`moved to 2#${hTarget}`);
      }
    }
  });
});

describe("HashlineEditPack", () => {
  test("tags read results, enforces seen lines, blocks unread overwrites and recovers edit errors", async () => {
    const root = await makeTempRoot();
    const file = path.join(root, "sample.ts");
    writeFileSync(file, "const a = 1;\nconst b = 2;\nconst c = 3;\n");

    const pack = new HashlineEditPack({ cwd: root, enabled: true });
    const wired = wireExtension(pack.extension());

    // Overwriting an existing file before reading it is refused.
    const writeBlocked = wired.fire("tool_call", {
      type: "tool_call",
      toolCallId: "w1",
      toolName: "write",
      input: { path: "sample.ts", content: "x" },
    } as ToolCallEvent) as { block?: boolean; reason?: string };
    expect(writeBlocked?.block).toBe(true);
    expect(writeBlocked?.reason).toContain("before reading it");

    // Editing unseen lines returns context and marks them seen.
    const h2 = HashlineCore.lineHash("const b = 2;", 2);
    const unseen = (await wired.tool("hashline_edit")?.execute("h1", {
      path: "sample.ts",
      edits: [{ op: "replace", anchor: `2#${h2}`, content: "const b = 20;" }],
    } as never)) as { isError?: boolean; content: { text: string }[] };
    expect(unseen.isError).toBe(true);
    expect(unseen.content[0]?.text).toContain("were not read in this session");

    // Immediate retry succeeds because unseen lines were returned and marked seen.
    const applied = (await wired.tool("hashline_edit")?.execute("h2", {
      path: "sample.ts",
      edits: [{ op: "replace", anchor: `2#${h2}`, content: "const b = 20;" }],
    } as never)) as { isError?: boolean; content: { text: string }[] };
    expect(applied.isError).toBeUndefined();
    expect(readFileSync(file, "utf8")).toBe("const a = 1;\nconst b = 20;\nconst c = 3;\n");

    // Read tagging annotates lines with LINE#HH| anchors.
    const readRes = wired.fire("tool_result", {
      type: "tool_result",
      toolCallId: "r1",
      toolName: "read",
      input: { path: "sample.ts" },
      content: [{ type: "text", text: "const a = 1;\nconst b = 20;" }],
      details: undefined,
      isError: false,
    } as unknown as ToolResultEvent) as { content: { text: string }[] };
    expect(readRes.content[0]?.text).toMatch(/^\[sample\.ts#[0-9A-F]{4}]\n1#[A-Z]{2}\|const a = 1;/);

    // Edit error recovery appends actionable directive.
    const errRes = wired.fire("tool_result", {
      type: "tool_result",
      toolCallId: "e1",
      toolName: "edit",
      input: { path: "sample.ts" },
      content: [{ type: "text", text: "oldText not found in file" }],
      details: undefined,
      isError: true,
    } as unknown as ToolResultEvent) as { content: { text: string }[] };
    expect(errRes.content[0]?.text).toContain("[EDIT ERROR - ACTION REQUIRED]");
  });

  test("legacy mode disables hashline_edit registration while keeping error recovery", () => {
    const pack = new HashlineEditPack({ cwd: "/tmp", enabled: true, mode: "legacy" });
    expect(pack.names()).toEqual([]);
  });
});

describe("AkanEditGuard", () => {
  test("blocks generated Akan barrels and lets source files pass", () => {
    const root = "/tmp/akan-guard";
    const guard = new AkanEditGuard({ workspaceRoot: root, cwd: root, blockGenerated: true });
    const wired = wireExtension(guard.extension());
    for (const file of [
      "apps/web/client.ts",
      "apps/web/lib/st.ts",
      "libs/shared/lib/user/index.ts",
      "apps/web/ui/index.ts",
    ]) {
      const verdict = wired.fire("tool_call", {
        type: "tool_call",
        toolCallId: "g1",
        toolName: "hashline_edit",
        input: { path: file },
      } as ToolCallEvent) as { block?: boolean; reason?: string };
      expect(verdict?.block).toBe(true);
      expect(verdict?.reason).toContain("generated Akan file");
    }
    expect(
      wired.fire("tool_call", {
        type: "tool_call",
        toolCallId: "g2",
        toolName: "edit",
        input: { path: "apps/web/lib/user/user.service.ts" },
      } as ToolCallEvent),
    ).toBeUndefined();
  });
});

describe("AkanDynamicRules", () => {
  test("walks up *.abstract.md and matches scoped .claude/rules once per session", async () => {
    const root = await makeTempRoot();
    mkdirSync(path.join(root, ".claude", "rules", "akan"), { recursive: true });
    mkdirSync(path.join(root, "apps", "web", "lib", "memo"), { recursive: true });
    writeFileSync(
      path.join(root, ".claude", "rules", "akan", "module.md"),
      "---\npaths:\n  - apps/**/lib/**\n  - !**/*.test.ts\n---\nAlways update abstract.\n",
    );
    writeFileSync(path.join(root, "apps", "web", "lib", "memo", "memo.abstract.md"), "# Memo Module\nOwns notes.\n");
    writeFileSync(path.join(root, "apps", "web", "lib", "memo", "memo.service.ts"), "export class MemoService {}\n");

    const dynamic = new AkanDynamicRules({ workspaceRoot: root, cwd: root, enabled: true });
    const first = dynamic.collectFor("apps/web/lib/memo/memo.service.ts");
    expect(first.map((entry) => entry.source)).toEqual([
      "apps/web/lib/memo/memo.abstract.md",
      ".claude/rules/akan/module.md",
    ]);
    // Second read of same path or sibling test file deduplicates already-injected docs/rules.
    expect(dynamic.collectFor("apps/web/lib/memo/memo.service.ts")).toEqual([]);
  });
});

describe("AkanTtsr", () => {
  test("blocks Akan convention violations on first write and respects maxInterruptsPerRule", async () => {
    const root = await makeTempRoot();
    mkdirSync(path.join(root, "apps", "web", "ui"), { recursive: true });
    writeFileSync(path.join(root, "akan.baseline.json"), JSON.stringify({ fileSize: { "a.ts": 1 } }));

    const ttsr = new AkanTtsr({ workspaceRoot: root, cwd: root, enabled: true, maxInterruptsPerRule: 1 });
    const wired = wireExtension(ttsr.extension());

    const rawErr = wired.fire("tool_call", {
      type: "tool_call",
      toolCallId: "t1",
      toolName: "write",
      input: { path: "apps/web/ui/Card.tsx", content: 'throw new Error("boom");' },
    } as ToolCallEvent) as { block?: boolean; reason?: string };
    expect(rawErr?.block).toBe(true);
    expect(rawErr?.reason).toContain("no-throw-raw-error");

    // Second attempt for the same rule+file does not loop infinitely.
    expect(
      wired.fire("tool_call", {
        type: "tool_call",
        toolCallId: "t2",
        toolName: "write",
        input: { path: "apps/web/ui/Card.tsx", content: 'throw new Error("boom");' },
      } as ToolCallEvent),
    ).toBeUndefined();

    // Raw palette class in TSX is caught.
    const palette = ttsr.inspect("apps/web/ui/Button.tsx", '<div className="bg-red-500" />');
    expect(palette?.ruleId).toBe("no-raw-palette-class");

    // Test files are excluded from app-code rules.
    expect(
      ttsr.inspect("apps/web/ui/Button.test.tsx", 'throw new Error("ok in test"); console.log(1);'),
    ).toBeUndefined();

    // Baseline growth is blocked.
    const growth = ttsr.inspect(
      "akan.baseline.json",
      JSON.stringify({ fileSize: { "a.ts": 2 } }),
      path.join(root, "akan.baseline.json"),
    );
    expect(growth?.ruleId).toBe("akan.baseline.growth");
  });
});
