import { describe, expect, test } from "bun:test";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { symlink } from "node:fs/promises";
import path from "node:path";
import { FmtConfig } from "@akanjs/devkit/lint/fmtConfig";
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
  test("names the lines between two anchors, and none once the source has others there", () => {
    const source = "\uFEFFone\r\ntwo\r\nthree\r\n";
    const at = (line: number, text: string) => `${line}#${HashlineCore.lineHash(text, line)}`;
    expect(HashlineCore.linesAt(source, { anchor: at(1, "one") })).toEqual(["one"]);
    expect(HashlineCore.linesAt(source, { anchor: at(2, "two"), endAnchor: at(3, "three") })).toEqual(["two", "three"]);
    for (const gone of [
      { anchor: at(2, "2") },
      { anchor: at(1, "one"), endAnchor: at(3, "3") },
      { anchor: at(3, "three"), endAnchor: at(2, "two") },
      { anchor: at(4, "") },
      { anchor: "two" },
      {},
    ])
      expect(HashlineCore.linesAt(source, gone)).toBeUndefined();
  });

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

    const sameLineSrc = "L1\nL2\nL3\n";
    const hL2 = HashlineCore.lineHash("L2", 2);
    const sameLine = HashlineCore.apply(sameLineSrc, [
      { op: "insert_before", anchor: `2#${hL2}`, content: "B1\nB2" },
      { op: "insert_after", anchor: `2#${hL2}`, content: "A1" },
    ]);
    expect(sameLine.content).toBe("L1\nB1\nB2\nL2\nA1\nL3\n");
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

    const writeBlocked = wired.fire("tool_call", {
      type: "tool_call",
      toolCallId: "w1",
      toolName: "write",
      input: { path: "sample.ts", content: "x" },
    } as ToolCallEvent) as { block?: boolean; reason?: string };
    expect(writeBlocked?.block).toBe(true);
    expect(writeBlocked?.reason).toContain("before reading it");

    const h2 = HashlineCore.lineHash("const b = 2;", 2);
    const unseen = (await wired.tool("hashline_edit")?.execute("h1", {
      path: "sample.ts",
      edits: [{ op: "replace", anchor: `2#${h2}`, content: "const b = 20;" }],
    } as never)) as { isError?: boolean; content: { text: string }[] };
    expect(unseen.isError).toBe(true);
    expect(unseen.content[0]?.text).toContain("were not read in this session");

    const applied = (await wired.tool("hashline_edit")?.execute("h2", {
      path: "sample.ts",
      edits: [{ op: "replace", anchor: `2#${h2}`, content: "const b = 20;" }],
    } as never)) as { isError?: boolean; content: { text: string }[] };
    expect(applied.isError).toBeUndefined();
    expect(readFileSync(file, "utf8")).toBe("const a = 1;\nconst b = 20;\nconst c = 3;\n");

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

    const statusObj = wired.fire("tool_result", {
      type: "tool_result",
      toolCallId: "r2",
      toolName: "read",
      input: { path: "sample.ts" },
      content: [{ type: "text", text: 'const codes = {\n  404: "Not Found",\n};\n\n[Showing lines 1-3 of 10]' }],
      details: undefined,
      isError: false,
    } as unknown as ToolResultEvent) as { content: { text: string }[] };
    expect(statusObj.content[0]?.text).toContain("2#");
    expect(statusObj.content[0]?.text).toContain('  404: "Not Found",');
    expect(statusObj.content[0]?.text).toEndWith("\n\n[Showing lines 1-3 of 10]");

    const numberedFile = path.join(root, "numbered.txt");
    writeFileSync(numberedFile, "1: alpha\n2: beta\n3: gamma");
    const numberedRes = wired.fire("tool_result", {
      type: "tool_result",
      toolCallId: "r2b",
      toolName: "read",
      input: { path: "numbered.txt" },
      content: [{ type: "text", text: "1: alpha\n2: beta\n3: gamma" }],
      details: undefined,
      isError: false,
    } as unknown as ToolResultEvent) as { content: { text: string }[] };
    expect(numberedRes.content[0]?.text).toContain(`1#${HashlineCore.lineHash("1: alpha", 1)}|1: alpha`);
    expect(numberedRes.content[0]?.text).toContain(`2#${HashlineCore.lineHash("2: beta", 2)}|2: beta`);

    expect(
      wired.fire("tool_result", {
        type: "tool_result",
        toolCallId: "r3",
        toolName: "read",
        input: { path: "img.png" },
        content: [
          { type: "text", text: "Read image file [image/png]" },
          { type: "image", data: "AAAA", mimeType: "image/png" },
        ],
        details: undefined,
        isError: false,
      } as unknown as ToolResultEvent),
    ).toBeUndefined();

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

  test("formats an edited file with bun fmt and appends what bun lint reports in it", async () => {
    const root = await makeTempRoot();
    const repoRoot = path.resolve(import.meta.dir, "../../../..");
    await symlink(path.join(repoRoot, "node_modules"), path.join(root, "node_modules"), "junction");
    //? Windows resolves a relative symlink met through a junction against the junction's path, so the repo's
    //? `node_modules/@akanjs/devkit -> ../../pkgs/@akanjs/devkit` lands here, where `bun lint` reads its config.
    if (process.platform === "win32") {
      mkdirSync(path.join(root, "pkgs", "@akanjs"), { recursive: true });
      await symlink(path.join(repoRoot, "pkgs/@akanjs/devkit"), path.join(root, "pkgs/@akanjs/devkit"), "junction");
    }
    await Bun.write(path.join(root, FmtConfig.file), FmtConfig.block());
    await Bun.write(
      path.join(root, "oxlint.config.ts"),
      'import { akan } from "@akanjs/devkit/lint";\n\nexport default akan.base;\n',
    );
    const file = path.join(root, "apps/web/lib/user/user.service.ts");
    await Bun.write(file, 'export const  load = () => {\n  throw new Error("missing")\n}\n');
    const guard = new AkanEditGuard({ workspaceRoot: root, cwd: root, blockGenerated: true, autoFormat: true });
    const result = (await wireExtension(guard.extension()).fire("tool_result", {
      type: "tool_result",
      toolCallId: "l1",
      toolName: "edit",
      input: { path: "apps/web/lib/user/user.service.ts" },
      content: [{ type: "text", text: "edited" }],
      isError: false,
    } as unknown as ToolResultEvent)) as { content: { text: string }[] };

    expect(await Bun.file(file).text()).toBe('export const load = () => {\n  throw new Error("missing");\n};\n');
    expect(result.content.map(({ text }) => text.split("\n")[0])).toEqual([
      "edited",
      "bun lint reports 1 error in this file:",
    ]);
    expect(result.content[1]?.text).toContain("apps/web/lib/user/user.service.ts:2:9 akan/no-throw-raw-error ");

    await Bun.write(file, "export const load = () => 1;\n");
    expect(await guard.lintNote(file)).toBeNull();
    const off = new AkanEditGuard({ workspaceRoot: root, cwd: root, blockGenerated: true });
    await Bun.write(file, 'throw new Error("missing");\n');
    expect(await off.lintNote(file)).toBeNull();
  }, 60_000);
});

describe("AkanDynamicRules", () => {
  test("walks up *.abstract.md and matches scoped .claude/rules once per session until reset", async () => {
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
    expect(dynamic.collectFor("apps/web/lib/memo/memo.service.ts")).toEqual([]);
    dynamic.reset();
    expect(dynamic.collectFor("apps/web/lib/memo/memo.service.ts").length).toBe(2);
  });
});

describe("AkanTtsr", () => {
  test("blocks Akan convention violations on write and pi edits[] shape, and respects maxInterruptsPerRule", async () => {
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

    expect(
      wired.fire("tool_call", {
        type: "tool_call",
        toolCallId: "t2",
        toolName: "write",
        input: { path: "apps/web/ui/Card.tsx", content: 'throw new Error("boom");' },
      } as ToolCallEvent),
    ).toBeUndefined();

    const editPalette = wired.fire("tool_call", {
      type: "tool_call",
      toolCallId: "t3",
      toolName: "edit",
      input: {
        path: "apps/web/ui/Badge.tsx",
        edits: [{ oldText: 'className="bg-primary"', newText: 'className="bg-red-500"' }],
      },
    } as ToolCallEvent) as { block?: boolean; reason?: string };
    expect(editPalette?.block).toBe(true);
    expect(editPalette?.reason).toContain("no-raw-palette-class");

    const editBaseline = wired.fire("tool_call", {
      type: "tool_call",
      toolCallId: "t4",
      toolName: "edit",
      input: {
        path: "akan.baseline.json",
        edits: [{ oldText: '"a.ts":1', newText: '"a.ts":2' }],
      },
    } as ToolCallEvent) as { block?: boolean; reason?: string };
    expect(editBaseline?.block).toBe(true);
    expect(editBaseline?.reason).toContain("akan.baseline.growth");

    const nestedGrowth = ttsr.inspect(
      "akan.baseline.json",
      JSON.stringify({ fileSize: { "a.ts": 1 }, bareError: { "foo.ts": 2 } }),
      path.join(root, "akan.baseline.json"),
    );
    expect(nestedGrowth?.ruleId).toBe("akan.baseline.growth");

    expect(
      ttsr.inspect("apps/web/ui/Button.test.tsx", 'throw new Error("ok in test"); console.log(1);'),
    ).toBeUndefined();
  });
});
