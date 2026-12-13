import { describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { tempDirs } from "@akanjs/devkit/test/testHelpers";
import type {
  ExtensionAPI,
  InlineExtension,
  ToolCallEvent,
  ToolResultEvent,
  TurnEndEvent,
} from "@earendil-works/pi-coding-agent";
import { CallBudget, CodeModePack } from "../tools/CodeModePack";
import { ReadOutlinePack } from "../tools/ReadOutlinePack";
import { AkanClaimReceipt } from "./AkanClaimReceipt";
import { AkanContextPruning } from "./AkanContextPruning";
import { AkanLoopDetector } from "./AkanLoopDetector";
import { akanModelFamilyHint } from "./akanSystemPrompt";
import type { CodeAgentMessage } from "./codeAgentRepair";

const makeTempRoot = tempDirs("akan-code-m2-");

const wire = (ext: InlineExtension | undefined) => {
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

describe("AkanContextPruning", () => {
  test("blanks superseded reads outside the warm tail, spills shaken outputs and GCs old files", async () => {
    const root = await makeTempRoot();
    const spillDir = path.join(root, "tool-outputs");
    const pruning = new AkanContextPruning({
      toolOutputDir: () => spillDir,
      protectRecentMessages: 2,
      shakeMinChars: 100,
    });
    const messages = [
      { role: "assistant", content: [{ type: "toolCall", id: "c1", name: "read", arguments: { path: "a.ts" } }] },
      {
        role: "toolResult",
        toolCallId: "c1",
        content: [{ type: "text", text: "old contents of a.ts" }],
        isError: false,
      },
      { role: "assistant", content: [{ type: "toolCall", id: "c2", name: "bash", arguments: { command: "test" } }] },
      { role: "toolResult", toolCallId: "c2", content: [{ type: "text", text: "X".repeat(300) }], isError: false },
      { role: "assistant", content: [{ type: "toolCall", id: "c3", name: "read", arguments: { path: "a.ts" } }] },
      {
        role: "toolResult",
        toolCallId: "c3",
        content: [{ type: "text", text: "fresh contents of a.ts" }],
        isError: false,
      },
    ] as unknown as CodeAgentMessage[];

    const pruned = pruning.prune(messages, true) ?? [];
    expect(pruned.length).toBe(6);
    const first = (pruned[1] as { content: { text: string }[] }).content[0]?.text ?? "";
    expect(first).toBe("[Superseded by a newer read of a.ts]");
    const shaken = (pruned[3] as { content: { text: string }[] }).content[0]?.text ?? "";
    expect(shaken).toContain("[Shaken: 300 chars.");
    expect(shaken).toContain("Full text saved at ");
    const savedPath = /Full text saved at ([^\s\]]+?)\.\]/u.exec(shaken)?.[1] ?? "";
    expect(existsSync(savedPath)).toBe(true);
    expect(readFileSync(savedPath, "utf8")).toBe("X".repeat(300));
    const fresh = (pruned[5] as { content: { text: string }[] }).content[0]?.text ?? "";
    expect(fresh).toBe("fresh contents of a.ts");

    mkdirSync(spillDir, { recursive: true });
    for (let i = 0; i < 6; i += 1) writeFileSync(path.join(spillDir, `f-${i}.txt`), "x");
    AkanContextPruning.gcDirectory(spillDir, 3);
    expect(readdirSync(spillDir).length).toBe(3);
  });
});

describe("CodeModePack & CallBudget", () => {
  test("executes tools in QuickJS sandbox, persists store across runs and enforces CallBudget deadlines", async () => {
    const pack = new CodeModePack({
      enabled: true,
      tools: [
        {
          name: "mcp__calc__add",
          description: "Add two numbers",
          parameters: { type: "object", properties: { a: { type: "number" }, b: { type: "number" } } },
          execute: async (args) => {
            const { a, b } = args as { a: number; b: number };
            return { sum: a + b };
          },
        },
      ],
    });
    expect(pack.active).toBe(true);
    const first = await pack.execute(`
      const [r1, r2] = await Promise.all([tools.mcp__calc__add({ a: 2, b: 3 }), tools.mcp__calc__add({ a: 10, b: 20 })]);
      store("last", r1.sum + r2.sum);
      text("total=" + (r1.sum + r2.sum));
      return r1.sum + r2.sum;
    `);
    expect(first.ok).toBe(true);
    if (first.ok) expect(first.value).toBe(35);

    const second = await pack.execute(`return load("last");`);
    expect(second.ok).toBe(true);
    if (second.ok) expect(second.value).toBe(35);

    await expect(CallBudget.run(25, async () => await Bun.sleep(120))).rejects.toThrow("deadline");
  });
});

describe("ReadOutlinePack", () => {
  test("summarizes large TS files and collapses reads via explore_checkpoint/explore_rewind", async () => {
    const lines = [
      "import { foo } from './foo';",
      "export class Alpha {",
      ...Array.from({ length: 160 }, (_, i) => `  const v${i} = ${i};`),
      "}",
      "export function beta(x: number) {",
      "  return x;",
      "}",
    ];
    const outline = ReadOutlinePack.summarizeCode(lines.join("\n"), "src/alpha.ts", 150);
    expect(outline).toContain("[Outline of src/alpha.ts:");
    expect(outline).toContain("export class Alpha");
    expect(outline).toContain("export function beta");

    const pack = new ReadOutlinePack({ enabled: true, minLines: 150 });
    const wired = wire(pack.extension());
    wired.fire("context", { messages: [{ role: "user", content: "start" }] });
    await wired.tool("explore_checkpoint")?.execute("p1", { id: "cp1", goal: "find auth" } as never);
    const msgs = [
      { role: "user", content: "start" },
      { role: "toolResult", toolCallId: "t1", content: [{ type: "text", text: "huge read dump" }], isError: false },
      { role: "assistant", content: "done" },
    ] as unknown as CodeAgentMessage[];
    wired.fire("context", { messages: msgs });
    await wired.tool("explore_rewind")?.execute("p2", { id: "cp1", report: "auth lives in auth.service.ts" } as never);
    const compacted = wired.fire("context", { messages: msgs }) as { messages: { content: { text: string }[] }[] };
    expect(compacted.messages[1]?.content[0]?.text).toContain("Collapsed by explore_rewind");
    expect(compacted.messages[1]?.content[0]?.text).toContain("auth lives in auth.service.ts");
  });
});

describe("AkanClaimReceipt, AkanLoopDetector & model family hints", () => {
  test("nudges once when assistant claims verify ok after unverified edits", () => {
    const receipt = new AkanClaimReceipt({ enabled: true });
    const wired = wire(receipt.extension());
    wired.fire("before_agent_start", {});
    wired.fire("tool_result", {
      toolName: "hashline_edit",
      input: { path: "a.ts" },
      isError: false,
      content: [],
    } as unknown as ToolResultEvent);
    wired.fire("message_end", {
      message: { role: "assistant", content: [{ type: "text", text: "Done — verify ok and all tests passed." }] },
    });
    const nudge = wired.fire("agent_before_settle", {}) as { continue?: boolean; entries?: { content: string }[] };
    expect(nudge.continue).toBe(true);
    expect(nudge.entries?.[0]?.content).toContain("Claim-receipt check");
    expect(wired.fire("agent_before_settle", {})).toBeUndefined();
  });

  test("blocks repeated identical tool calls and detects repetitive text chunks", () => {
    const detector = new AkanLoopDetector({ toolCallThreshold: 3, contentChunkLength: 20, contentRepeatThreshold: 4 });
    const wired = wire(detector.extension());
    const call = {
      type: "tool_call",
      toolCallId: "c",
      toolName: "grep",
      input: { pattern: "foo" },
    } as unknown as ToolCallEvent;
    expect(wired.fire("tool_call", call)).toBeUndefined();
    expect(wired.fire("tool_call", call)).toBeUndefined();
    const blocked = wired.fire("tool_call", call) as { block?: boolean; reason?: string };
    expect(blocked.block).toBe(true);
    expect(blocked.reason).toContain("Loop detected");

    const repeated = "This exact sentence keeps repeating over and over. ".repeat(10);
    const turnNudge = wired.fire("turn_end", {
      outcome: "completed",
      message: { role: "assistant", content: [{ type: "text", text: repeated }] },
    } as unknown as TurnEndEvent) as { continue?: boolean };
    expect(turnNudge.continue).toBe(true);
  });

  test("calibrates prompt hint by model family", () => {
    expect(akanModelFamilyHint({ provider: "anthropic", id: "claude-sonnet-4" })).toContain("checklists");
    expect(akanModelFamilyHint({ provider: "openai", id: "gpt-5.4" })).toContain("acceptance criteria");
    expect(akanModelFamilyHint({ provider: "deepseek", id: "deepseek-flash" })).toContain("minimal and surgical");
  });
});
