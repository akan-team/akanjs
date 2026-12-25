import { describe, expect, spyOn, test } from "bun:test";
import { chmod } from "node:fs/promises";
import path from "node:path";
import { createTempApp, isolateEnv, makeCliTempWorkspace, tempRoots, writeText } from "@akanjs/devkit/test/testHelpers";
import { Logger } from "akanjs/common";
import { ContextRunner } from "../context/context.runner";
import { WorkspaceRunner } from "./workspace.runner";

const track = tempRoots();
isolateEnv();

const identity = Object.fromEntries(
  ["AUTHOR", "COMMITTER"].flatMap((role) => [
    [`GIT_${role}_NAME`, "Someone"],
    [`GIT_${role}_EMAIL`, "someone@example.com"],
  ]),
);

describe.skipIf(process.platform === "win32")("a workspace on a host whose Bun comes from npm", () => {
  const setup = async () => {
    spyOn(Logger, "rawLog").mockImplementation(() => undefined);
    spyOn(globalThis, "fetch").mockImplementation((async () =>
      Response.json({ "dist-tags": { latest: "1.5.0" } })) as never);
    const { root } = track(await makeCliTempWorkspace());
    const workspace = await new WorkspaceRunner().createWorkspace("acme", "shop", {
      dirname: root,
      init: false,
      akanVersion: "4.0.0",
      bunDependency: "1.5.0",
    });
    const ran = path.join(root, "ran.txt");
    for (const name of ["bun", "akan"]) {
      const bin = path.join(workspace.workspaceRoot, "node_modules/.bin", name);
      await writeText(bin, `#!/bin/sh\necho "${name} $*" >> "${ran}"\n`);
      await chmod(bin, 0o755);
    }
    const env = { ...identity, HOME: root, PATH: "/usr/bin:/bin", CLAUDE_PROJECT_DIR: workspace.workspaceRoot };
    const run = async (command: string[], cwd = workspace.workspaceRoot) => {
      const proc = Bun.spawn(command, { cwd, env, stdout: "pipe", stderr: "pipe" });
      const [stderr, code] = await Promise.all([new Response(proc.stderr).text(), proc.exited]);
      return { code, stderr };
    };
    return { root, workspace, run, ranCommands: async () => (await Bun.file(ran).text()).trim().split("\n") };
  };

  test("commits, with the hook running the Bun of the workspace's dependencies", async () => {
    const { workspace, run, ranCommands } = await setup();
    Object.assign(process.env, identity);
    await new WorkspaceRunner().commitWorkspace(workspace);
    await writeText(path.join(workspace.workspaceRoot, "apps/shop/a.ts"), "export const a = 1;\n");
    expect((await run(["git", "add", "apps/shop/a.ts"])).code).toBe(0);

    expect(await run(["git", "commit", "--quiet", "-m", "my first change"])).toEqual({
      code: 0,
      stderr: expect.not.stringContaining("not found"),
    });

    expect(await ranCommands()).toEqual([
      "bun fmt --no-script --staged",
      expect.stringMatching(/^bun lint .*apps\/shop\/a\.ts$/),
    ]);
  });

  test("starts the MCP server of its own CLI from each agent's config", async () => {
    const { workspace, run, ranCommands } = await setup();
    const { workspaceRoot } = workspace;
    interface Server {
      command: string;
      args: string[];
    }
    const runner = new ContextRunner();
    for (const target of ["claude", "cursor", "codex"] as const)
      await runner.installMcp(workspace, target, { mode: "apply" });
    const [claude, cursor] = await Promise.all(
      [".mcp.json", ".cursor/mcp.json"].map(async (file) => (await workspace.readJson(file)) as never),
    );
    const codex = Bun.TOML.parse(await workspace.readFile(".codex/config.toml"));
    const servers = [
      (claude as unknown as { mcpServers: { akan: Server } }).mcpServers.akan,
      (cursor as unknown as { mcpServers: { akan: Server } }).mcpServers.akan,
      (codex as { mcp_servers: { akan: Server } }).mcp_servers.akan,
    ];

    for (const { command, args } of servers)
      expect(
        await run([command, ...args.map((arg) => arg.replaceAll(`\${${"workspaceFolder"}}`, workspaceRoot))]),
      ).toEqual({ code: 0, stderr: "" });
    expect(await ranCommands()).toEqual(Array.from({ length: 3 }, () => "akan mcp --mode apply"));
  });

  test("is told commands that host has: npm and npx, never a bare bun or akan", async () => {
    const { workspace } = await setup();
    const readme = await workspace.readFile("README.md");
    const commands = [...readme.matchAll(/```bash\n([\s\S]*?)```/g)].flatMap(([, block = ""]) =>
      block.trim().split("\n"),
    );

    expect(commands).toContain("npm install");
    expect(commands).toContain("npx akan start shop --open");
    expect(commands).toContain("npm run build");
    expect(commands.filter((command) => !/^(npm|npx) /.test(command))).toEqual([]);
  });

  test("keeps Bun's own commands in the README of a workspace made with Bun", async () => {
    const { root } = track(await createTempApp("seed"));
    spyOn(globalThis, "fetch").mockImplementation((async () =>
      Response.json({ "dist-tags": { latest: "1.5.0" } })) as never);
    const workspace = await new WorkspaceRunner().createWorkspace("acme", "shop", {
      dirname: root,
      init: false,
      akanVersion: "4.0.0",
    });
    const readme = await workspace.readFile("README.md");
    expect(readme).toContain("\nbun install\n");
    expect(readme).toContain("\nakan start shop --open\n");
    expect(readme).not.toMatch(/\bnpx\b|\bnpm (install|run|start)\b/);
  });
});
