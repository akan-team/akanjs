import { describe, expect, test } from "bun:test";
import { mkdirSync, symlinkSync, writeFileSync } from "node:fs";
import path from "node:path";
import { tempDirs } from "@akanjs/devkit/test/testHelpers";
import type { ExtensionAPI, InlineExtension, ToolCallEvent } from "@earendil-works/pi-coding-agent";
import { PlanModePack } from "../tools/PlanModePack";
import { SubagentCatalog } from "./SubagentCatalog";

const makeTempRoot = tempDirs("akan-code-m4-");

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

describe("PlanModePack", () => {
  test("blocks mutating tools (writes, bash, task, workflow apply, MCP), allows plan markdown, and requires approval to exit", async () => {
    const root = await makeTempRoot();
    let approved: string | undefined;
    const pack = new PlanModePack({
      workspaceRoot: root,
      cwd: root,
      enabled: true,
      ask: async () => approved,
    });
    const wired = wire(pack.extension());
    await wired.tool("enter_plan_mode")?.execute("p1", { slug: "refactor" } as never);
    expect(pack.active).toBe(true);

    for (const [toolName, input] of [
      ["write", { path: "apps/web/a.ts", content: "x" }],
      ["bash", { command: "ls" }],
      ["task", { description: "edit", prompt: "edit", type: "code" }],
      ["apply_workflow", { planPath: "plan.json" }],
      ["akan_verify", {}],
      ["run_validation", {}],
      ["plan_workflow", { name: "create-module", out: "plan.json" }],
      ["mcp__github__create_issue", { title: "hi" }],
    ] as const) {
      const blocked = wired.fire("tool_call", {
        type: "tool_call",
        toolCallId: toolName,
        toolName,
        input,
      } as ToolCallEvent) as { block?: boolean };
      expect(blocked?.block).toBe(true);
    }

    expect(
      wired.fire("tool_call", {
        type: "tool_call",
        toolCallId: "r1",
        toolName: "read",
        input: { path: "apps/web/a.ts" },
      } as ToolCallEvent),
    ).toBeUndefined();

    expect(
      wired.fire("tool_call", {
        type: "tool_call",
        toolCallId: "m1",
        toolName: "write",
        input: { path: ".akan/code/plans/refactor.md", content: "# Plan" },
      } as ToolCallEvent),
    ).toBeUndefined();

    writeFileSync(path.join(root, "README.md"), "# readme\n");
    symlinkSync(path.join(root, "README.md"), path.join(root, ".akan", "code", "plans", "escape.md"));
    const escapedPlan = wired.fire("tool_call", {
      type: "tool_call",
      toolCallId: "m2",
      toolName: "write",
      input: { path: ".akan/code/plans/escape.md", content: "pwned" },
    } as ToolCallEvent) as { block?: boolean };
    expect(escapedPlan?.block).toBe(true);

    const wsLink = await makeTempRoot();
    mkdirSync(path.join(wsLink, "docs"), { recursive: true });
    mkdirSync(path.join(wsLink, ".akan", "code"), { recursive: true });
    symlinkSync(path.join(wsLink, "docs"), path.join(wsLink, ".akan", "code", "plans"));
    const linkedPack = new PlanModePack({ workspaceRoot: wsLink, cwd: wsLink, enabled: true });
    const linkedWired = wire(linkedPack.extension());
    linkedPack.enter("link");
    const linkedWrite = linkedWired.fire("tool_call", {
      type: "tool_call",
      toolCallId: "m3",
      toolName: "write",
      input: { path: ".akan/code/plans/README.md", content: "pwned" },
    } as ToolCallEvent) as { block?: boolean };
    expect(linkedWrite?.block).toBe(true);

    const denied = (await wired.tool("exit_plan_mode")?.execute("p2", { summary: "v1" } as never)) as {
      isError?: boolean;
    };
    expect(denied.isError).toBe(true);
    expect(pack.active).toBe(true);

    approved = "cancel";
    const cancelled = (await wired.tool("exit_plan_mode")?.execute("p2b", { summary: "v1" } as never)) as {
      isError?: boolean;
    };
    expect(cancelled.isError).toBe(true);
    expect(pack.active).toBe(true);

    approved = "yes";
    await wired.tool("exit_plan_mode")?.execute("p3", { summary: "v2" } as never);
    expect(pack.active).toBe(false);
    expect(
      wired.fire("tool_call", {
        type: "tool_call",
        toolCallId: "w2",
        toolName: "write",
        input: { path: "apps/web/a.ts", content: "x" },
      } as ToolCallEvent),
    ).toBeUndefined();
  });

  test("refuses exit_plan_mode when no interactive ask handler is attached", async () => {
    const root = await makeTempRoot();
    const pack = new PlanModePack({ workspaceRoot: root, cwd: root, enabled: true });
    const wired = wire(pack.extension());
    pack.enter("headless");
    const res = (await wired.tool("exit_plan_mode")?.execute("p1", { summary: "auto" } as never)) as {
      isError?: boolean;
    };
    expect(res?.isError).toBe(true);
    expect(pack.active).toBe(true);
  });
});

describe("SubagentCatalog", () => {
  test("routes categories by authorized providers, gates unavailable lanes and discovers custom .md agents", async () => {
    const providers = new Set(["deepseek"]);
    expect(SubagentCatalog.resolveCategoryModel("quick", providers)).toEqual({
      provider: "deepseek",
      id: "deepseek-flash",
    });
    expect(SubagentCatalog.resolveCategoryModel("deep", providers)).toEqual({
      provider: "deepseek",
      id: "deepseek-v4-pro",
    });
    expect(SubagentCatalog.availableCategories(providers).map((c) => c.id)).not.toContain("visual");

    const prewalk = SubagentCatalog.resolvePrewalkModels(providers);
    expect(prewalk.planModel?.id).toBe("deepseek-v4-pro");
    expect(prewalk.editModel?.id).toBe("deepseek-flash");

    const root = await makeTempRoot();
    mkdirSync(path.join(root, ".akan", "code", "agents"), { recursive: true });
    mkdirSync(path.join(root, ".claude", "agents"), { recursive: true });
    writeFileSync(
      path.join(root, ".akan", "code", "agents", "auditor.md"),
      "---\nname: auditor\ndescription: Security reviewer\nreadonly: true\nmodel: anthropic/claude-sonnet-4-5\n---\nAudit for secrets.\n",
    );
    writeFileSync(
      path.join(root, ".claude", "agents", "helper.md"),
      "---\nname: helper\ndescription: Claude compat helper\n---\nHelp cleanly.\n",
    );
    const agents = SubagentCatalog.discoverAgents(root);
    expect(agents.map((a) => a.name)).toEqual(["auditor", "helper"]);
    expect(agents[0]?.readOnly).toBe(true);
    expect(agents[0]?.model).toEqual({ provider: "anthropic", id: "claude-sonnet-4-5" });
  });
});
