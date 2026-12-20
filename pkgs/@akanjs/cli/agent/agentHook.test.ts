import { afterEach, describe, expect, spyOn, test } from "bun:test";
import { rm, symlink } from "node:fs/promises";
import path from "node:path";
import { FmtConfig } from "@akanjs/devkit/lint/fmtConfig";
import { Linter } from "@akanjs/devkit/lint/linter";
import { createTempPackage, writeJson, writeText } from "@akanjs/devkit/test/testHelpers";
import { AgentHook } from "./agentHook";

const repoRoot = path.resolve(import.meta.dir, "../../../..");
const roots: string[] = [];

afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});

const brokenPackage = async () => {
  const { root, workspace } = await createTempPackage("@sample/tool");
  roots.push(root);
  await symlink(path.join(repoRoot, "node_modules"), path.join(root, "node_modules"));
  await writeText(path.join(root, Linter.configFile), Linter.workspaceConfig);
  await writeText(path.join(root, FmtConfig.file), FmtConfig.block());
  const dir = path.join(root, "pkgs/@sample/tool");
  await writeJson(path.join(dir, "tsconfig.json"), {
    compilerOptions: { strict: true, noEmit: true, types: [], target: "esnext", module: "esnext" },
    include: ["index.ts"],
  });
  await writeText(path.join(dir, "index.ts"), 'export const port: number = "8282";\nexport const ok = 1\n');
  return { root, workspace, file: path.join(dir, "index.ts") };
};

describe("AgentHook", () => {
  test("replaces only its own entries in the Claude Code settings", () => {
    const user = { matcher: "Bash", hooks: [{ type: "command", command: "echo hi" }] };
    const once = AgentHook.mergeSettings({ model: "opus", hooks: { PreToolUse: [user] } });
    const twice = AgentHook.mergeSettings(once);
    expect(twice).toEqual(once);
    expect(twice.model).toBe("opus");
    const hooks = twice.hooks as Record<string, { matcher?: string; hooks: { command: string }[] }[]>;
    expect(hooks.PreToolUse[0]).toEqual(user);
    expect(hooks.PreToolUse[1].matcher).toBe("Edit|Write");
    expect(hooks.Stop[0].hooks[0].command).toBe('cd "$CLAUDE_PROJECT_DIR" && bun run --silent akan agent hook stop');
  });

  test("denies an edit to a generated file before it happens, and lets every other edit through", async () => {
    const { root, workspace } = await brokenPackage();
    const hook = new AgentHook(workspace);
    const denied = await hook.run("pre-edit", { tool_input: { file_path: `${root}/apps/demo/lib/cnst.ts` } });
    expect(denied.block).toBe(true);
    expect(JSON.parse(AgentHook.respond("pre-edit", denied) ?? "{}")).toMatchObject({
      hookSpecificOutput: { hookEventName: "PreToolUse", permissionDecision: "deny" },
    });
    expect(
      (await hook.run("pre-edit", { tool_input: { file_path: `${root}/apps/demo/lib/user/user.constant.ts` } })).block,
    ).toBe(false);
    expect((await hook.run("pre-edit", { tool_input: { file_path: "/elsewhere/apps/demo/lib/cnst.ts" } })).block).toBe(
      false,
    );
  });

  test("matches a file reported through a symlink to the workspace", async () => {
    const { root, workspace } = await brokenPackage();
    const link = `${root}-link`;
    await symlink(root, link);
    roots.push(link);
    const denied = await new AgentHook(workspace).run("pre-edit", {
      tool_input: { file_path: `${link}/apps/demo/lib/cnst.ts` },
    });
    expect(denied.block).toBe(true);
    expect(denied.message).toStartWith("apps/demo/lib/cnst.ts is generated");
  });

  test("skips verify without blocking when the CLI's major.minor differs from the workspace's akanjs", async () => {
    const { root, workspace } = await createTempPackage("@sample/tool");
    roots.push(root);
    await writeJson(path.join(root, "node_modules/akanjs/package.json"), { name: "akanjs", version: "1.0.0" });
    const file = path.join(root, "pkgs/@sample/tool/index.ts");
    await writeText(file, "export const ok = 1\n");
    const stderr = spyOn(process.stderr, "write").mockImplementation(() => true);
    try {
      const hook = new AgentHook(workspace, { cliVersion: "3.2.0" });
      for (const outcome of [
        await hook.run("post-edit", { session_id: "s1", tool_input: { file_path: file } }),
        await hook.run("stop", { session_id: "s1" }),
      ]) {
        expect(outcome.block).toBe(false);
        expect(outcome.message).toContain("this workspace has akanjs 1.0.0, another major.minor");
      }
      expect(String(stderr.mock.calls[0]?.[0])).toContain("AKAN_ALLOW_VERSION_MISMATCH=1");
    } finally {
      stderr.mockRestore();
    }
    expect(await Bun.file(file).text()).toBe("export const ok = 1\n");
  }, 60_000);

  test("still records an edit made under a mismatch, so the stop after the versions match verifies it", async () => {
    const { root, workspace, file } = await brokenPackage();
    const nodeModules = path.join(root, "node_modules");
    await rm(nodeModules, { recursive: true, force: true });
    await writeJson(path.join(nodeModules, "akanjs/package.json"), { name: "akanjs", version: "1.0.0" });
    const stderr = spyOn(process.stderr, "write").mockImplementation(() => true);
    try {
      const edited = await new AgentHook(workspace, { cliVersion: "3.2.0" }).run("post-edit", {
        session_id: "s1",
        tool_input: { file_path: file },
      });
      expect(edited.message).toContain("AKAN_ALLOW_VERSION_MISMATCH=1");
    } finally {
      stderr.mockRestore();
    }
    await rm(nodeModules, { recursive: true, force: true });
    await symlink(path.join(repoRoot, "node_modules"), nodeModules);

    const stopped = await new AgentHook(workspace).run("stop", { session_id: "s1" });
    expect(stopped.block).toBe(true);
    expect(stopped.message).toContain("pkgs/@sample/tool/index.ts:1:14 TS2322");
  }, 120_000);

  test("lints each edit, then verifies what the session edited once it tries to stop", async () => {
    const { root, workspace, file } = await brokenPackage();
    const hook = new AgentHook(workspace);

    const edited = await hook.run("post-edit", { session_id: "s1", tool_input: { file_path: file } });
    expect(edited.block).toBe(false);
    expect(await Bun.file(file).text()).toContain("export const ok = 1;");

    const stopped = await hook.run("stop", { session_id: "s1" });
    expect(stopped.block).toBe(true);
    expect(stopped.message).toContain("pkgs/@sample/tool/index.ts:1:14 TS2322");
    expect(JSON.parse(AgentHook.respond("stop", stopped) ?? "{}")).toMatchObject({ decision: "block" });

    const again = await hook.run("stop", { session_id: "s1", stop_hook_active: true });
    expect(again.block).toBe(false);
    expect(await Bun.file(path.join(root, ".akan/agent/edits-s1.txt")).exists()).toBe(false);
    expect((await hook.run("stop", { session_id: "s1" })).block).toBe(false);
  }, 120_000);

  test("sends back comments added in edited files once, even when verify passes", async () => {
    const { root, workspace } = await createTempPackage("@sample/tool");
    roots.push(root);
    await symlink(path.join(repoRoot, "node_modules"), path.join(root, "node_modules"));
    await writeText(path.join(root, Linter.configFile), Linter.workspaceConfig);
    await writeText(path.join(root, FmtConfig.file), FmtConfig.block());
    const file = path.join(root, "pkgs/@sample/tool/index.ts");
    await writeText(file, "export const value = 1;\n");
    const git = (...args: string[]) =>
      Bun.spawn(
        ["git", "-c", "user.email=dev@example.com", "-c", "user.name=dev", "-c", "commit.gpgsign=false", ...args],
        {
          cwd: root,
          stdout: "ignore",
          stderr: "ignore",
        },
      ).exited;
    await git("init", "-q");
    await git("add", "-A");
    await git("commit", "-q", "-m", "init");
    await writeText(file, "// the value\nexport const value = 1;\n");
    const hook = new AgentHook(workspace);
    await hook.run("post-edit", { session_id: "s2", tool_input: { file_path: file } });

    const stopped = await hook.run("stop", { session_id: "s2" });
    expect(stopped.block).toBe(true);
    expect(stopped.message.split("\n")[0]).toStartWith("1 comment added since the last commit");
    expect(stopped.message).toContain("pkgs/@sample/tool/index.ts:1:1 warning akan.comment.added // the value");

    expect((await hook.run("stop", { session_id: "s2", stop_hook_active: true })).block).toBe(false);
    expect(await Bun.file(path.join(root, ".akan/agent/edits-s2.txt")).exists()).toBe(false);
  }, 120_000);
});
