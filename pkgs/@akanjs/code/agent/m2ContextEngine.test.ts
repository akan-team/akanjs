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
import { AkanClaimReceipt } from "./AkanClaimReceipt";
import { AkanContextPruning } from "./AkanContextPruning";
import { AkanLoopDetector } from "./AkanLoopDetector";
import { akanModelFamilyHint } from "./akanSystemPrompt";
import type { CodeAgentMessage } from "./codeAgentRepair";

const makeTempRoot = tempDirs("akan-code-m2-");

const wire = (ext: InlineExtension | undefined) => {
  const handlers = new Map<string, ((event: never) => unknown)[]>();
  if (ext && "factory" in ext)
    ext.factory({
      on: (name: string, fn: (event: never) => unknown) => {
        handlers.set(name, [...(handlers.get(name) ?? []), fn]);
        return () => {};
      },
    } as unknown as ExtensionAPI);
  return {
    fire: (name: string, event: unknown) => handlers.get(name)?.[0]?.(event as never),
  };
};

describe("AkanContextPruning", () => {
  test("blanks superseded reads, spills deterministically per toolCallId across passes, and GCs old files", async () => {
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

    const pruned1 = pruning.prune(messages, true) ?? [];
    const pruned2 = pruning.prune(messages, true) ?? [];
    expect(pruned1.length).toBe(6);
    const first = (pruned1[1] as { content: { text: string }[] }).content[0]?.text ?? "";
    expect(first).toBe("[Superseded by a newer read of a.ts]");
    const shaken1 = (pruned1[3] as { content: { text: string }[] }).content[0]?.text ?? "";
    const shaken2 = (pruned2[3] as { content: { text: string }[] }).content[0]?.text ?? "";
    expect(shaken1).toBe(shaken2);
    expect(readdirSync(spillDir)).toEqual(["shake_bash_c2.txt"]);
    const savedPath = /Full text saved at ([^\s\]]+?)\.\]/u.exec(shaken1)?.[1] ?? "";
    expect(existsSync(savedPath)).toBe(true);
    expect(readFileSync(savedPath, "utf8")).toBe("X".repeat(300));
    const fresh = (pruned1[5] as { content: { text: string }[] }).content[0]?.text ?? "";
    expect(fresh).toBe("fresh contents of a.ts");

    mkdirSync(spillDir, { recursive: true });
    for (let i = 0; i < 6; i += 1) writeFileSync(path.join(spillDir, `f-${i}.txt`), "x");
    AkanContextPruning.gcDirectory(spillDir, 3);
    expect(readdirSync(spillDir).length).toBe(3);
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

  test("blocks repeated identical tool calls, detects real text loops once, and ignores divider runs", () => {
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

    const variedProse = Array.from({ length: 20 }, (_, i) => `Row ${i} reports distinct metric value ${i * 17}.`).join(
      " ",
    );
    const tableWithDivider = `Summary:\n${"=".repeat(80)}\n| col1 | col2 |\n|${"-".repeat(70)}|\n${variedProse}`;
    expect(AkanLoopDetector.hasRepetitiveChunk(tableWithDivider, 50, 10)).toBe(false);

    const repeated = "This exact sentence keeps repeating over and over. ".repeat(10);
    const turnNudge = wired.fire("turn_end", {
      outcome: "completed",
      message: { role: "assistant", content: [{ type: "text", text: repeated }] },
    } as unknown as TurnEndEvent) as { continue?: boolean };
    expect(turnNudge.continue).toBe(true);
    expect(
      wired.fire("turn_end", {
        outcome: "completed",
        message: { role: "assistant", content: [{ type: "text", text: repeated }] },
      } as unknown as TurnEndEvent),
    ).toBeUndefined();
  });

  test("calibrates prompt hint by model family without misclassifying gemini or minimax", () => {
    expect(akanModelFamilyHint({ provider: "anthropic", id: "claude-sonnet-4" })).toContain("checklists");
    expect(akanModelFamilyHint({ provider: "openai", id: "gpt-5.4" })).toContain("acceptance criteria");
    expect(akanModelFamilyHint({ provider: "deepseek", id: "deepseek-flash" })).toContain("minimal and surgical");
    expect(akanModelFamilyHint({ provider: "openai", id: "o4-mini" })).toContain("acceptance criteria");
    expect(akanModelFamilyHint({ provider: "custom", id: "model-mini" })).toContain("minimal and surgical");
    expect(akanModelFamilyHint({ provider: "google", id: "gemini-2.5-pro" })).toBeUndefined();
    expect(akanModelFamilyHint({ provider: "minimax", id: "minimax-m2" })).toBeUndefined();
  });
});
