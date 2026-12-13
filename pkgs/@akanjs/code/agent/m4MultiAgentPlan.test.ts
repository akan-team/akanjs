import { describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { tempDirs } from "@akanjs/devkit/test/testHelpers";
import type { ExtensionAPI, InlineExtension, ToolCallEvent } from "@earendil-works/pi-coding-agent";
import { GoalToolPack } from "../tools/GoalToolPack";
import { PlanModePack } from "../tools/PlanModePack";
import { SubagentCatalog } from "./SubagentCatalog";
import { WorktreeManager } from "./WorktreeManager";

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
  test("blocks product writes and bash while active, allows .akan/code/plans/*.md, and unlocks after approval", async () => {
    const root = await makeTempRoot();
    let approved = false;
    const pack = new PlanModePack({
      workspaceRoot: root,
      cwd: root,
      enabled: true,
      ask: async () => (approved ? "yes" : "no"),
    });
    const wired = wire(pack.extension());
    await wired.tool("enter_plan_mode")?.execute("p1", { slug: "refactor" } as never);
    expect(pack.active).toBe(true);

    const blockedCode = wired.fire("tool_call", {
      type: "tool_call",
      toolCallId: "w1",
      toolName: "write",
      input: { path: "apps/web/a.ts", content: "x" },
    } as ToolCallEvent) as { block?: boolean };
    expect(blockedCode.block).toBe(true);

    const blockedBash = wired.fire("tool_call", {
      type: "tool_call",
      toolCallId: "b1",
      toolName: "bash",
      input: { command: "ls" },
    } as ToolCallEvent) as { block?: boolean };
    expect(blockedBash.block).toBe(true);

    expect(
      wired.fire("tool_call", {
        type: "tool_call",
        toolCallId: "m1",
        toolName: "write",
        input: { path: ".akan/code/plans/refactor.md", content: "# Plan" },
      } as ToolCallEvent),
    ).toBeUndefined();

    const denied = (await wired.tool("exit_plan_mode")?.execute("p2", { summary: "v1" } as never)) as {
      isError?: boolean;
    };
    expect(denied.isError).toBe(true);
    expect(pack.active).toBe(true);

    approved = true;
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
});

describe("GoalToolPack", () => {
  test("persists goals/steps and drives bounded Boulder continuation until complete", async () => {
    const root = await makeTempRoot();
    const goalFile = path.join(root, "goal.json");
    const observedSteps: number[] = [];
    const pack = new GoalToolPack({
      goalFile: () => goalFile,
      maxContinuations: 2,
      onSteps: (steps) => observedSteps.push(steps.length),
    });
    const wired = wire(pack.extension());
    await wired.tool("create_goal")?.execute("g1", {
      objective: "Ship M4",
      steps: ["Build", "Verify"],
      autoContinue: true,
    } as never);
    expect(existsSync(goalFile)).toBe(true);
    expect(observedSteps).toEqual([2]);

    const c1 = wired.fire("agent_before_settle", {}) as { continue?: boolean };
    expect(c1.continue).toBe(true);
    const c2 = wired.fire("agent_before_settle", {}) as { continue?: boolean };
    expect(c2.continue).toBe(true);
    expect(wired.fire("agent_before_settle", {})).toBeUndefined();

    await wired.tool("update_steps")?.execute("g2", {
      steps: [
        { title: "Build", status: "done" },
        { title: "Verify", status: "done" },
      ],
    } as never);
    wired.fire("before_agent_start", {});
    expect(wired.fire("agent_before_settle", {})).toBeUndefined();
  });
});

describe("SubagentCatalog & WorktreeManager", () => {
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

  test("creates isolated git worktrees, diffs changes and cleans up cleanly", async () => {
    const root = await makeTempRoot();
    Bun.spawnSync(["git", "init"], { cwd: root });
    Bun.spawnSync(["git", "config", "user.name", "test"], { cwd: root });
    Bun.spawnSync(["git", "config", "user.email", "test@example.com"], { cwd: root });
    writeFileSync(path.join(root, "file.txt"), "base\n");
    Bun.spawnSync(["git", "add", "."], { cwd: root });
    Bun.spawnSync(["git", "commit", "-m", "init"], { cwd: root });

    const wt = new WorktreeManager(root);
    const created = wt.create("task-1");
    expect(existsSync(created.dir)).toBe(true);
    writeFileSync(path.join(created.dir, "file.txt"), "changed in worktree\n");
    expect(readFileSync(path.join(root, "file.txt"), "utf8")).toBe("base\n");
    expect(wt.diff("task-1")).toContain("+changed in worktree");
    expect(wt.remove("task-1")).toBe(true);
    expect(existsSync(created.dir)).toBe(false);
  });
});
