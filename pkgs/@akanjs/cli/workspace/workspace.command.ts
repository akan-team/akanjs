import path from "node:path";
import { command, Exec, Workspace } from "@akanjs/devkit/command";
import { npmRegistryFromEnv, warnIgnoredNpmRegistry } from "../npmRegistry";
import { defaultMaxDiagnostics } from "./workspace.runner";
import { WorkspaceScript } from "./workspace.script";

const maxDiagnosticsOption = {
  desc: "How many diagnostics lint prints before truncating (0 for no limit)",
  default: defaultMaxDiagnostics,
};

export class WorkspaceCommand extends command("workspace", [WorkspaceScript], ({ public: target }) => ({
  createWorkspace: target({ desc: "Create a new Akan.js workspace", runsOnWorkspaceRoot: false })
    .arg("workspaceName", String, {
      desc: 'what is the name of your organization? ("." creates the workspace in --dir itself, named after it)',
    })
    .option("app", String, { desc: "what is the codename of your first application? (e.g. myapp)" })
    .option("dir", String, {
      desc: 'directory the workspace is created in, as <dir>/<name>, or as <dir> itself when the name is "."',
      default: process.env.USE_AKANJS_PKGS === "true" ? "local" : ".",
    })
    .option("libs", Boolean, {
      desc: "Do you want to install shared and util libraries? (admin, user file, etc.)",
      enum: [
        { label: "No, I want to start with empty workspace (Recommended)", value: false },
        {
          label: "Yes, I want to accelerate development by installing shared and util libraries (for akanjs experts)",
          value: true,
        },
      ],
      default: false,
    })
    .option("init", Boolean, { desc: "Do you want to initialize the workspace? (Recommended)", default: true })
    .option("registry", String, {
      desc: "npm registry URL for installing Akan packages",
      default: npmRegistryFromEnv() ?? "https://registry.npmjs.org",
    })
    .option("owner", String, { desc: "owner of the workspace", default: process.env.GITHUB_OWNER, nullable: true })
    .option("mcpInstall", Boolean, {
      desc: "Install the Akan MCP server config for Cursor, Claude Code, and Codex? (Recommended)",
      default: true,
    })
    .option("agentInstall", Boolean, {
      flag: "A",
      desc: "Install Akan agent rules (AGENTS.md, CLAUDE.md, Cursor)? (Recommended)",
      default: true,
    })
    .option("sample", Boolean, {
      desc: "Generate the sample task module, pages and helpers in the first app?",
      default: true,
    })
    .option("bunDependency", String, {
      desc: "Bun version to list in the workspace's dependencies, for a host whose Bun comes from npm",
      nullable: true,
    })
    .exec(async function (workspaceName, app, dir, libs, init, registry, owner, mcpInstall, agentInstall, sample, bun) {
      warnIgnoredNpmRegistry();
      const appName = app || "app";
      const inPlace = workspaceName === ".";
      const repoName = inPlace ? path.basename(path.resolve(dir)) : workspaceName;
      await this.workspaceScript.createWorkspace(
        repoName.toLowerCase().replace(/ /g, "-"),
        appName.toLowerCase().replace(/ /g, "-"),
        {
          dirname: dir,
          inPlace,
          installLibs: libs,
          init,
          sample,
          owner,
          mcpInstall,
          agentInstall,
          ...(registry ? { registryUrl: registry } : {}),
          ...(bun ? { bunDependency: bun } : {}),
        },
      );
    }),
  generateAgentRules: target({
    desc: "Generate AGENTS.md, CLAUDE.md, and optional Cursor rules for Akan coding agents",
  })
    .option("overwrite", Boolean, { desc: "Overwrite existing agent rule files", default: false })
    .option("cursorRules", Boolean, { desc: "Generate .cursor/rules/akan.mdc", default: true })
    .with(Workspace)
    .exec(async function (overwrite, cursorRules, workspace) {
      await this.workspaceScript.generateAgentRules(workspace, { overwrite, cursorRules });
    }),
  lint: target({
    desc: "Lint and fix code in a specific app/lib/pkg",
    needsInstall: true,
    readOnly: ({ fix }) => fix === false,
  })
    .with(Exec)
    .option("fix", Boolean, { default: true })
    .option("maxDiagnostics", Number, maxDiagnosticsOption)
    .with(Workspace)
    .exec(async function (exec, fix, maxDiagnostics, workspace) {
      await this.workspaceScript.lint(exec, workspace, { fix, maxDiagnostics });
    }),
  lintAll: target({
    desc: "Lint and fix code in all apps and libraries",
    needsInstall: true,
    readOnly: ({ fix }) => fix === false,
  })
    .option("fix", Boolean, { default: true })
    .option("maxDiagnostics", Number, maxDiagnosticsOption)
    .with(Workspace)
    .exec(async function (fix, maxDiagnostics, workspace) {
      await this.workspaceScript.lintAll(workspace, { fix, maxDiagnostics });
    }),
  machineKeygen: target({
    desc: "Make an Ed25519 key for machine tokens: write the private key to a file, print the public key",
  })
    .arg("out", String, {
      desc: "file the private key is written to (mode 600; on Windows, its folder's permissions); an existing one is refused",
    })
    .with(Workspace)
    .exec(async function (out, workspace) {
      await this.workspaceScript.machineKeygen(workspace, out);
    }),
  syncAll: target({ desc: "Sync dependencies and configuration for all apps and libraries" })
    .with(Workspace)
    .exec(async function (workspace) {
      await this.workspaceScript.syncAll(workspace);
    }),
  init: target({ desc: "Initialize the workspace", runsOnWorkspaceRoot: false })
    .arg("devProjectId", String, { desc: "the ID of the workspace" })
    .option("host", String, {
      desc: "host of the cloud to target (default: cloud.host of the root akan.config.ts, else Akan Cloud)",
      nullable: true,
    })
    .with(Workspace)
    .exec(async function (devProjectId, host, workspace) {
      await this.workspaceScript.init(devProjectId, workspace, { host });
    }),
})) {}
