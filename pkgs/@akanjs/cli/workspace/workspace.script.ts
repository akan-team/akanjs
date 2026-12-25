import { type Exec, script, type Workspace } from "@akanjs/devkit/command";
import { AppExecutor, LibExecutor, PkgExecutor } from "@akanjs/devkit/executors";
import { NewName } from "@akanjs/devkit/workflow/newName";
import { Logger } from "akanjs/common";
import { keepsModeBits } from "akanjs/server/lifecycle/hostPlatform";

import { AgentScript } from "../agent/agent.script";
import { ApplicationScript } from "../application/application.script";
import { CloudScript } from "../cloud/cloud.script";
import { ContextScript } from "../context/context.script";
import { LibraryScript } from "../library/library.script";
import { PackageScript } from "../package/package.script";
import { WorkspaceRunner } from "./workspace.runner";

interface LintOptions {
  fix?: boolean;
  maxDiagnostics?: number;
}

export class WorkspaceScript extends script("workspace", [
  WorkspaceRunner,
  ApplicationScript,
  LibraryScript,
  PackageScript,
  CloudScript,
  ContextScript,
  AgentScript,
]) {
  async createWorkspace(
    repoName: string,
    appName: string,
    {
      dirname = ".",
      inPlace = false,
      installLibs = false,
      init = true,
      sample = true,
      registryUrl,
      owner,
      mcpInstall = true,
      agentInstall = true,
      bunDependency,
    }: {
      dirname?: string;
      inPlace?: boolean;
      installLibs?: boolean;
      init?: boolean;
      sample?: boolean;
      registryUrl?: string;
      owner?: string | null;
      mcpInstall?: boolean;
      agentInstall?: boolean;
      bunDependency?: string;
    },
  ) {
    const libs = installLibs ? ["util", "shared"] : [];
    const taken = new Map([...NewName.sysNames("lib", libs), ...(sample ? await NewName.sampleModules() : [])]);
    NewName.assert(NewName.appProblem(appName, taken));
    const akanVersion = await this.packageScript.version(null, { log: false });
    const workspace = await this.workspaceRunner.createWorkspace(repoName, appName, {
      dirname,
      inPlace,
      init,
      akanVersion,
      libs,
      ...(registryUrl ? { registryUrl } : {}),
      ...(owner ? { owner } : {}),
      ...(bunDependency ? { bunDependency } : {}),
    });
    if (installLibs) {
      await this.libraryScript.installLibrary(workspace, "util", { commit: false });
      await this.libraryScript.installLibrary(workspace, "shared", { commit: false });
    }
    await this.applicationScript.createApplication(appName, workspace, { libs });
    if (sample)
      await workspace.applyTemplate({
        basePath: `apps/${appName}`,
        template: "appSample",
        dict: { appName },
        options: { libs },
        overwrite: true,
      });
    if (agentInstall) await this.agentScript.agent(workspace, "install", "all", { force: true });
    if (mcpInstall) await this.contextScript.mcpInstall(workspace, "all", { force: true });
    await this.workspaceRunner.finishWorkspace(workspace);
    const gitSpinner = workspace.spinning("Initializing git repository and commit...");
    try {
      const commit = await this.workspaceRunner.commitWorkspace(workspace);
      if (!commit.committed)
        gitSpinner.succeed(`Left the new files uncommitted in the git repository at ${commit.repository}`);
      else if (commit.identity)
        gitSpinner.succeed(
          `Git repository initialized and committed as ${commit.identity.name} <${commit.identity.email}>, since git ` +
            "has no identity here. Once user.name and user.email are set, `git commit --amend --reset-author` makes it yours",
        );
      else gitSpinner.succeed("Git repository initialized and committed");
    } catch (_) {
      gitSpinner.fail("Git repository initialization failed. It's not fatal, you can commit manually");
    }
    Logger.rawLog(`\n🎉 Welcome aboard! Workspace created in ${workspace.workspaceRoot}`);
    if (bunDependency)
      Logger.rawLog(
        `🚀 Run \`cd ${workspace.workspaceRoot} && ${init ? "" : "npm install && "}npx akan start ${appName}\` to start the development server. Bun here comes from npm, so the workspace runs bun ${bunDependency} from its dependencies: \`npm run build\` builds the app, \`npm start\` runs the build and \`npx akan <command>\` runs any other command.`,
      );
    else
      Logger.rawLog(
        `🚀 Run \`cd ${workspace.workspaceRoot} && akan start ${appName}\` to start the development server.`,
      );
    Logger.rawLog(`\n👋 Happy coding!`);
  }
  async generateAgentRules(
    workspace: Workspace,
    { overwrite = false, cursorRules = true }: { overwrite?: boolean; cursorRules?: boolean } = {},
  ) {
    const spinner = workspace.spinning("Generating agent rules...");
    const files = await this.workspaceRunner.generateAgentRules(workspace, { overwrite, cursorRules });
    // The template leaves the `akan:agent` block empty; it is filled only when the template wrote AGENTS.md.
    if (files.some((file) => file.filePath.endsWith("AGENTS.md")))
      await this.agentScript.agent(workspace, "install", "agents-md", { force: overwrite });
    spinner.succeed(`Agent rules ready (${files.length} file${files.length === 1 ? "" : "s"})`);
  }
  async machineKeygen(workspace: Workspace, out: string) {
    const { file, publicKey } = await this.workspaceRunner.machineKeygen(workspace, out);
    const access = keepsModeBits()
      ? " (mode 600)"
      : "; Windows gives it the permissions of its folder, so keep it in one only you can read";
    Logger.rawLog(
      `Wrote the private key to ${file}${access}. Set it as AKAN_MACHINE_PRIVATE_KEY on the server that issues machine tokens; nothing else needs it.`,
    );
    Logger.rawLog(`A server that only verifies them takes the public key:\nAKAN_MACHINE_PUBLIC_KEY=${publicKey}`);
  }
  async lint(exec: Exec, workspace: Workspace, { fix = true, maxDiagnostics }: LintOptions = {}) {
    if (exec instanceof AppExecutor) await this.applicationScript.sync(exec);
    else if (exec instanceof LibExecutor) await this.libraryScript.syncLibrary(exec);
    const spinner = workspace.spinning(`Linting${fix ? " with fix" : ""}...`);
    try {
      await this.workspaceRunner.lint(exec, workspace, { fix, maxDiagnostics });
      spinner.succeed("Lint completed with no errors");
    } catch (error) {
      spinner.fail("Lint failed with errors");
      throw error;
    }
  }
  async lintAll(workspace: Workspace, { fix = true, maxDiagnostics }: LintOptions = {}) {
    const [appNames, libNames, pkgNames] = await workspace.getExecs();
    const options = { fix, maxDiagnostics };
    await Promise.all(appNames.map((appName) => this.applicationScript.sync(AppExecutor.from(workspace, appName))));
    await Promise.all(libNames.map((libName) => this.libraryScript.syncLibrary(LibExecutor.from(workspace, libName))));
    await this.workspaceRunner.lintMany(
      [
        ...appNames.map((appName) => AppExecutor.from(workspace, appName)),
        ...libNames.map((libName) => LibExecutor.from(workspace, libName)),
        ...pkgNames
          .filter((pkgName) => pkgName !== "contract") // ! contract는 우선 무시
          .map((pkgName) => PkgExecutor.from(workspace, pkgName)),
      ],
      workspace,
      options,
    );
  }
  async syncAll(workspace: Workspace) {
    const [appNames, libNames] = await workspace.getExecs();
    for (const libName of libNames) await this.libraryScript.syncLibrary(LibExecutor.from(workspace, libName));
    for (const appName of appNames) await this.applicationScript.sync(AppExecutor.from(workspace, appName));
  }
  async init(devProjectId: string, workspace: Workspace, { host }: { host?: string | null } = {}) {
    const [bunfigExists, packageJsonExists, tsconfigExists] = await Promise.all([
      workspace.exists("bunfig.toml"),
      workspace.exists("package.json"),
      workspace.exists("tsconfig.json"),
    ]);
    const isRoot = bunfigExists && packageJsonExists && tsconfigExists;
    if (!isRoot) throw new Error("Current directory is not a root workspace");
    const spinner = workspace.spinning("Initializing workspace...");
    try {
      await this.workspaceRunner.writeTopLevelEnv(workspace, devProjectId);
      await this.cloudScript.downloadEnv(workspace, devProjectId, { host });
      spinner.succeed("Workspace initialized");
    } catch (error) {
      spinner.fail("Workspace initialization failed");
      throw error;
    }
  }
}
