import path from "node:path";
import type { NativeEnv } from "@akanjs/devkit/akanConfig";
import {
  type AppBinaryDistribution,
  CloudApi,
  CloudUpdates,
  getDefaultHostConfig,
  GlobalConfig,
  PipelineSecrets,
  type RemoteEnvServerConfig,
} from "@akanjs/devkit/cloud";
import { type App, assertPromptable, CliError, runner, type Workspace } from "@akanjs/devkit/command";
import { WorkspaceVersionCheck } from "@akanjs/devkit/command/workspaceVersionCheck";
import { AppExecutor } from "@akanjs/devkit/executors";
import {
  type DesktopArch,
  type DesktopPlatform,
  type DesktopRelease,
  type DesktopSigner,
  NativeApp,
  type NativeUpdatePack,
  resolveMobileTargets,
} from "@akanjs/devkit/mobile";
import { SubspaceConfig } from "@akanjs/devkit/subspace/subspaceConfig";
import { DevEnv } from "@akanjs/devkit/workspace/devEnv";
import type { PackageJson } from "@akanjs/devkit/workspace/types";
import { TypesBunFloor } from "@akanjs/devkit/workspace/typesBunFloor";
import { confirm, input, select } from "@inquirer/prompts";
import { Logger } from "akanjs/common";
import { shellWord, tarCommand } from "akanjs/server/lifecycle/hostPlatform";
import chalk from "chalk";
import {
  akanReleasePackagesOf,
  getLatestPackageVersion,
  getNpmRegistryUrl,
  getServedReleasePeers,
  npmRegistryArgs,
  npmRegistryEnv,
} from "../npmRegistry";
import { WorkspaceInstall } from "../workspace/workspaceInstall";
import { releaseTagOf } from "./cloudOptions";
import { EnvArchive } from "./envArchive";
import { RemoteLogin } from "./remoteLogin";

interface RegistryOptions {
  registryUrl?: string;
}

/** The apps and libraries an env archive covers, when it carries a slice of the workspace rather than all of it. */
export interface EnvScope {
  apps: string[];
  libs: string[];
}

interface SelectedRemoteEnvServer {
  name: string;
  config: RemoteEnvServerConfig;
}

const addRemoteEnvServerValue = "__addRemoteEnvServer";
const removeRemoteEnvServerValue = "__removeRemoteEnvServer";

export class CloudRunner extends runner("cloud") {
  async #ask(message: string, validate?: (value: string) => boolean | string) {
    return (await input({ message, validate })).trim();
  }

  async #addRemoteEnvServer(): Promise<SelectedRemoteEnvServer> {
    const name = await this.#ask("Remote server name: ", (value) => !!value.trim() || "Remote server name is required");
    const host = await this.#ask("Remote server host: ", (value) => !!value.trim() || "Remote server host is required");
    const username = (await this.#ask("Remote server username (optional): ")) || undefined;
    const portInput = await this.#ask("Remote server SSH port (optional): ", (value) => {
      const trimmed = value.trim();
      if (!trimmed) return true;
      const port = Number(trimmed);
      return Number.isInteger(port) && port > 0 ? true : "SSH port must be a positive integer";
    });
    const config: RemoteEnvServerConfig = {
      host,
      ...(username ? { username } : {}),
      ...(portInput ? { port: Number(portInput) } : {}),
    };
    await GlobalConfig.setRemoteEnvServer(name, config);
    return { name, config };
  }

  async #selectRemoteEnvServer(): Promise<SelectedRemoteEnvServer> {
    const servers = await GlobalConfig.getRemoteEnvServers();
    const serverEntries = Object.entries(servers).sort(([nameA], [nameB]) => nameA.localeCompare(nameB));
    if (serverEntries.length === 0) {
      Logger.info("No remote env servers configured. Add the first remote server for SCP mode.");
      return await this.#addRemoteEnvServer();
    }
    const selectedName = await select<string>({
      message: "Select the remote env server",
      choices: [
        ...serverEntries.map((entry) => this.#serverChoice(entry)),
        { name: "Add new remote server", value: addRemoteEnvServerValue },
        { name: "Remove remote server", value: removeRemoteEnvServerValue },
      ],
    });
    if (selectedName === addRemoteEnvServerValue) return await this.#addRemoteEnvServer();
    if (selectedName === removeRemoteEnvServerValue) {
      await this.#removeRemoteEnvServer(serverEntries);
      return await this.#selectRemoteEnvServer();
    }
    const config = servers[selectedName];
    if (!config) throw new Error(`Remote env server is not found: ${selectedName}`);
    return { name: selectedName, config };
  }

  async #removeRemoteEnvServer(serverEntries: [string, RemoteEnvServerConfig][]) {
    const selectedName = await select<string>({
      message: "Select the remote env server to remove",
      choices: serverEntries.map((entry) => this.#serverChoice(entry)),
    });
    if (!(await confirm({ message: `Remove remote env server "${selectedName}"?`, default: false }))) return;
    await GlobalConfig.removeRemoteEnvServer(selectedName);
    Logger.info(`Removed remote env server "${selectedName}"`);
  }

  #serverChoice([name, config]: [string, RemoteEnvServerConfig]) {
    return { name: `${name} (${this.#getSshTarget(config)}${config.port ? `:${config.port}` : ""})`, value: name };
  }

  async #getRemoteEnvServerWithUsername(): Promise<SelectedRemoteEnvServer> {
    assertPromptable("The env archive goes over scp to a remote server picked here, as AKAN_WORKSPACE_ID is not set", {
      remedy: "set AKAN_WORKSPACE_ID in the workspace .env to use Akan Cloud, or run it once in a terminal",
    });
    const remoteServer = await this.#selectRemoteEnvServer();
    if (remoteServer.config.username) return remoteServer;
    const username = await this.#ask(`SSH username for ${remoteServer.config.host} (optional): `);
    return { ...remoteServer, config: { ...remoteServer.config, ...(username ? { username } : {}) } };
  }

  #getRemoteEnvArchivePath() {
    return `${this.#getRemoteEnvArchiveDir()}/env.tar`;
  }

  #getRemoteEnvArchiveDir() {
    const { repoName } = DevEnv.read();
    //? ssh hands the path to the remote login shell, so a space or `;` in a clone's folder name would split or run it.
    if (!/^[A-Za-z0-9][\w.-]*$/.test(repoName))
      throw new Error(
        `The repository name "${repoName}" cannot name the remote env folder ~/secrets/<name>: it takes letters, digits, ".", "_" and "-". Set AKAN_PUBLIC_REPO_NAME in the workspace .env to such a name.`,
      );
    return `~/secrets/${repoName}`;
  }

  #getScpTarget(config: RemoteEnvServerConfig, remotePath: string) {
    return `${this.#getSshTarget(config)}:${remotePath}`;
  }

  #getSshTarget(config: RemoteEnvServerConfig) {
    return `${config.username ? `${config.username}@` : ""}${config.host}`;
  }

  #getScpArgs(config: RemoteEnvServerConfig, source: string, target: string) {
    return [...(config.port ? ["-P", config.port.toString()] : []), source, target];
  }

  #getSshArgs(config: RemoteEnvServerConfig, command: string) {
    return [...(config.port ? ["-p", config.port.toString()] : []), this.#getSshTarget(config), command];
  }

  async login(host: string, workspace: Workspace) {
    const cloudApi = await CloudApi.fromHost(workspace, host);
    const signedIn = cloudApi.needsSignIn ? null : await cloudApi.getRemoteSelf().catch(() => null);
    if (signedIn) {
      Logger.rawLog(chalk.green(`\n✓ Already logged in akan cloud as ${signedIn.nickname}\n`));
      return true;
    }
    const self = await new RemoteLogin(cloudApi).signIn();
    Logger.rawLog(chalk.green(`\r✓ Authentication successful!`));
    if (!self) {
      Logger.rawLog(chalk.yellow("The session is saved; run akan login again to check which account it signed in.\n"));
      return true;
    }
    Logger.rawLog(chalk.green.bold(`\n✨ Welcome aboard, ${self.nickname ?? "anonymous"}!`));
    Logger.rawLog(chalk.dim("You're now ready to use Akan CLI!\n"));
    return true;
  }
  async logout(host: string) {
    const config = await GlobalConfig.getHostConfig(host);
    if (config.auth?.self || config.auth?.accessToken) {
      await GlobalConfig.setHostConfig(getDefaultHostConfig(config.host));
      Logger.rawLog(chalk.magenta.bold(`\n👋 Goodbye, ${config.auth.self?.nickname ?? "anonymous"}!`));
      Logger.rawLog(chalk.dim("───────────────────────────────────────────────\n"));
      Logger.rawLog(chalk.cyan("You have been successfully logged out."));
      Logger.rawLog(chalk.dim("Thank you for using Akan CLI. Come back soon! 🌟\n"));
    } else {
      Logger.rawLog(chalk.yellow.bold("\n⚠️  No active session found"));
      Logger.rawLog(chalk.dim("You were not logged in to begin with\n"));
    }
  }
  /** `null` for `namedTag` is the `latest` release, unless that is older than what the workspace is on. */
  async update(workspace: Workspace, namedTag: string | null = null, { registryUrl }: RegistryOptions = {}) {
    const registry = registryUrl ? getNpmRegistryUrl(registryUrl) : undefined;
    const tag = namedTag ?? "latest";
    const hasPackageJson = await workspace.exists("package.json");
    const to = hasPackageJson ? await getLatestPackageVersion("akanjs", tag, registry) : tag;
    const globalInstall = ["add", "-g", `@akanjs/cli@${to}`, ...npmRegistryArgs(registry)];
    const env = npmRegistryEnv(registry);
    if (!hasPackageJson) {
      await workspace.spawn("bun", globalInstall, { env });
      return { from: null, to };
    }
    const packageJson = await workspace.getPackageJson();
    const from = CloudRunner.#akanVersionOf(workspace, packageJson);
    if (!namedTag && from && Bun.semver.order(to, from) < 0) throw CloudRunner.#olderRelease({ from, to, tag });
    const peers = await getServedReleasePeers(to, registry, akanReleasePackagesOf(packageJson));
    const finish = `\`${["bun", ...globalInstall].map((word) => shellWord(word)).join(" ")}\``;
    await this.#pinAkanPkgs(workspace, to, peers);
    //? One after the other: a global CLI that moved beside a workspace that did not refuses to write to it.
    try {
      await new WorkspaceInstall(workspace, npmRegistryArgs(registry), { env }).update();
    } catch (cause) {
      const install = `\`${["bun", "install", ...npmRegistryArgs(registry)].join(" ")}\``;
      throw new CliError(
        "failed",
        `package.json now names akanjs ${to}, but \`bun install\` failed, and the global akan was not touched. To finish: run ${install}, then ${finish}.`,
        { cause },
      );
    }
    try {
      await workspace.spawn("bun", globalInstall, { env });
    } catch (cause) {
      throw new CliError(
        "failed",
        `This workspace is on akanjs ${to} now, but the global akan could not be moved to it. To finish: run ${finish}.`,
        { cause },
      );
    }
    return { from, to };
  }
  static #akanVersionOf(workspace: Workspace, { dependencies, devDependencies }: PackageJson) {
    const pinned = dependencies?.akanjs ?? devDependencies?.akanjs ?? "";
    return /^\d+\.\d+\.\d+(-|$)/.test(pinned)
      ? pinned
      : WorkspaceVersionCheck.installedAkanVersion(workspace.workspaceRoot);
  }
  static #olderRelease({ from, to, tag }: { from: string; to: string; tag: string }) {
    const own = releaseTagOf(from);
    const goBack = `\`akan update --tag ${tag}\` to go back to ${to}.`;
    return new CliError(
      "refused",
      [
        `This workspace is on akanjs ${from}, and the \`${tag}\` release, ${to}, is older, so nothing was changed.`,
        own ? `Run \`akan update --tag ${own}\` for the newest \`${own}\` release, or ${goBack}` : `Run ${goBack}`,
      ].join("\n"),
    );
  }
  async #pinAkanPkgs(workspace: Workspace, akanVersion: string, peers: Record<string, string>) {
    const rootPackageJson = await workspace.getPackageJson();
    if (!rootPackageJson.dependencies) throw new Error("No dependencies found in package.json");
    const pins = Object.fromEntries(akanReleasePackagesOf(rootPackageJson).map((name) => [name, akanVersion]));
    for (const peer of ["react", "react-dom", "react-server-dom-webpack"]) {
      const version = peers[peer];
      if (version) pins[peer] = version;
    }
    for (const [name, version] of Object.entries(pins)) {
      if (rootPackageJson.dependencies[name]) rootPackageJson.dependencies[name] = version;
      if (rootPackageJson.devDependencies?.[name]) rootPackageJson.devDependencies[name] = version;
    }
    TypesBunFloor.raise(rootPackageJson);
    await workspace.setPackageJson(rootPackageJson);
  }

  async downloadEnv(cloudApi: CloudApi, workspace: Workspace, workspaceId: string) {
    await workspace.mkdir("local");
    const localPath = (await cloudApi.downloadEnv(workspaceId).catch((error: unknown) => {
      throw CloudApi.refusal(
        error,
        "only the repository owner, or an owner or operator they allowed on the project's settings page, can download its env archive; sign in as one of them with `akan login`",
      );
    })) as string;
    await EnvArchive.extract(workspace, localPath);
    await workspace.remove(localPath);
  }
  async uploadEnv(cloudApi: CloudApi, workspaceId: string, filePath: string) {
    const file = new File([Bun.file(filePath)], path.basename(filePath));
    await cloudApi.uploadEnv(workspaceId, file).catch((error: unknown) => {
      throw CloudApi.refusal(error, "an env archive is uploaded by a project member signed in with `akan login`");
    });
  }
  async downloadEnvByScp(workspace: Workspace) {
    const envArchivePath = "local/env.tar";
    const remoteArchivePath = this.#getRemoteEnvArchivePath();
    const remoteServer = await this.#getRemoteEnvServerWithUsername();
    const remoteTarget = this.#getScpTarget(remoteServer.config, remoteArchivePath);
    await workspace.mkdir("local");
    await workspace.remove(envArchivePath);
    try {
      Logger.info(`Downloading env archive from remote server "${remoteServer.name}"...`);
      await workspace.spawn("scp", this.#getScpArgs(remoteServer.config, remoteTarget, envArchivePath), {
        cwd: workspace.workspaceRoot,
        stdio: "inherit",
      });
      await EnvArchive.extract(workspace, envArchivePath);
      await workspace.remove(envArchivePath);
    } catch (error) {
      throw new Error(`Failed to download env archive from remote server "${remoteServer.name}"`, { cause: error });
    }
  }
  async uploadEnvByScp(workspace: Workspace, filePath: string) {
    const remoteArchiveDir = this.#getRemoteEnvArchiveDir();
    const remoteArchivePath = this.#getRemoteEnvArchivePath();
    const remoteServer = await this.#getRemoteEnvServerWithUsername();
    const remoteTarget = this.#getScpTarget(remoteServer.config, remoteArchivePath);
    try {
      await workspace.spawn("ssh", this.#getSshArgs(remoteServer.config, `mkdir -p ${remoteArchiveDir}`), {
        cwd: workspace.workspaceRoot,
        stdio: "inherit",
      });
      Logger.info(`Uploading env archive to remote server "${remoteServer.name}"...`);
      await workspace.spawn("scp", this.#getScpArgs(remoteServer.config, filePath, remoteTarget), {
        cwd: workspace.workspaceRoot,
        stdio: "inherit",
      });
    } catch (error) {
      throw new Error(`Failed to upload env archive to remote server "${remoteServer.name}"`, { cause: error });
    }
  }

  async gatherEnvFiles(
    workspace: Workspace,
    { scope, archivePath = "local/env.tar" }: { scope?: EnvScope; archivePath?: string } = {},
  ) {
    const { envFilePattern } = EnvArchive;
    const [workspaceAppNames, workspaceLibNames] = await workspace.getExecs();
    const appNames = scope?.apps ?? workspaceAppNames;
    const libNames = scope?.libs ?? workspaceLibNames;
    const envDirs = [
      ...appNames.map((appName) => `apps/${appName}/env`),
      ...libNames.map((libName) => `libs/${libName}/env`),
    ];
    const defaultEnvFilePaths = (
      await Promise.all(
        envDirs.map(async (envDir) =>
          (await workspace.readdir(envDir))
            .filter((fileName) => envFilePattern.test(fileName))
            .map((fileName) => `${envDir}/${fileName}`),
        ),
      )
    ).flat();
    //* Every app, not the slice: the managed block is workspace-wide, so a slice would drop the others' patterns.
    await this.#syncSecretGitignore(workspace, workspaceAppNames);
    const customSecretPaths = await this.#gatherCustomSecretFiles(workspace, appNames);
    const envFilePaths = [...new Set([...defaultEnvFilePaths, ...customSecretPaths])].sort();
    await workspace.mkdir("local");
    await workspace.remove(archivePath);
    if (envFilePaths.length === 0)
      throw new Error(
        scope
          ? `No environment files found to archive for ${appNames.join(", ") || "(no apps)"}`
          : "No environment files found to archive",
      );
    await workspace.spawn(tarCommand(), ["-cf", archivePath, ...envFilePaths], { cwd: workspace.workspaceRoot });
    Logger.info(`Archived ${envFilePaths.length} environment files to ${archivePath}`);
    return { files: envFilePaths, path: archivePath };
  }

  async #gatherCustomSecretFiles(workspace: Workspace, appNames: string[]) {
    const secretPaths = await Promise.all(
      appNames.map(async (appName) => {
        const config = await AppExecutor.from(workspace, appName).getConfig();
        const secretGlobs = config.secrets ?? [];
        if (secretGlobs.length === 0) return [];
        const appDir = path.join(workspace.workspaceRoot, "apps", appName);
        return secretGlobs.flatMap((pattern) =>
          Array.from(new Bun.Glob(pattern).scanSync({ cwd: appDir, onlyFiles: true })).map(
            (match) => `apps/${appName}/${match.split(path.sep).join("/")}`,
          ),
        );
      }),
    );
    return secretPaths.flat();
  }

  /** The Akan Cloud project a call addresses: the workspace's own, or a subspace's, each with its own secrets and apps. */
  async projectOf(workspace: Workspace, subspace: string | null, appName?: string) {
    if (!subspace) {
      const workspaceId = workspace.getWorkspaceId({ allowEmpty: true });
      if (!workspaceId)
        throw new Error("AKAN_WORKSPACE_ID is not set in the workspace .env, so there is no project to address.");
      return workspaceId;
    }
    const config = await SubspaceConfig.from(workspace);
    if (!config) throw new Error("The workspace root akan.config.ts declares no `subspace`.");
    const [declaration] = config.select([subspace]);
    if (!declaration?.workspaceId)
      throw new Error(`Subspace "${subspace}" declares no workspaceId in ${SubspaceConfig.source}.`);
    if (appName && !declaration.apps.includes(appName))
      throw new Error(
        `Subspace "${subspace}" declares no app ${appName} in ${SubspaceConfig.source}; it serves ${declaration.apps.join(", ")}.`,
      );
    return declaration.workspaceId;
  }

  async readSecretValue(name: string, file: string | null) {
    return await PipelineSecrets.readValue(name, file);
  }

  async uploadSecret(
    cloudApi: CloudApi,
    devProjectId: string,
    secret: { name: string; branch: string | null; value: string },
  ) {
    await new PipelineSecrets(cloudApi, devProjectId).upload(secret);
  }

  async listSecrets(cloudApi: CloudApi, devProjectId: string, branch: string | null) {
    await new PipelineSecrets(cloudApi, devProjectId).list(branch);
  }

  async removeSecret(cloudApi: CloudApi, devProjectId: string, secret: { name: string; branch: string | null }) {
    await new PipelineSecrets(cloudApi, devProjectId).remove(secret);
  }

  async readPack(app: App, dir: string, flags: Parameters<typeof CloudUpdates.readPack>[2]) {
    return await CloudUpdates.readPack(app, dir, flags);
  }

  async pushUpdate(
    cloudApi: CloudApi,
    devProjectId: string,
    pack: NativeUpdatePack,
    options: { channel: string | null; notes: string | null },
  ) {
    return await new CloudUpdates(cloudApi, devProjectId).push(pack, options);
  }

  async readRelease(
    app: App,
    {
      platform,
      arch,
      target,
      env,
      channel,
    }: { platform: DesktopPlatform; arch: DesktopArch; target: string | null; env: NativeEnv; channel: string | null },
  ) {
    const targets = await resolveMobileTargets(app, target ?? undefined);
    const [mobileTarget] = targets;
    if (!mobileTarget || targets.length > 1)
      throw new Error("push-update uploads one native target's release at a time; pass --target <name>.");
    const { release, url, exeName } = await new NativeApp(app, mobileTarget, env).publishedRelease(platform, {
      arch,
      channel,
    });
    const { signer, unread } = await release.signer({ exeName });
    if (unread) app.logger.warn(`release.json names no signer: ${unread}.`);
    return { release, url, signer, target: mobileTarget.name };
  }

  async pushRelease(
    cloudApi: CloudApi,
    devProjectId: string,
    app: App,
    {
      release,
      url,
      signer,
      target,
      notes,
    }: { release: DesktopRelease; url: string; signer: DesktopSigner; target: string; notes: string | null },
  ) {
    return await new CloudUpdates(cloudApi, devProjectId).pushRelease(release, {
      appName: app.name,
      target,
      notes,
      signer,
      url,
    });
  }

  async registerBinary(
    cloudApi: CloudApi,
    devProjectId: string,
    app: App,
    pack: NativeUpdatePack,
    options: { distribution: AppBinaryDistribution; env: NativeEnv },
  ) {
    return await new CloudUpdates(cloudApi, devProjectId).registerBinary(app, pack, options);
  }

  async #syncSecretGitignore(workspace: Workspace, appNames: string[]) {
    const patterns = (
      await Promise.all(
        appNames.map(async (appName) => {
          const config = await AppExecutor.from(workspace, appName).getConfig();
          return (config.secrets ?? []).map((pattern) => `apps/${appName}/${pattern.replace(/^\/+/, "")}`);
        }),
      )
    ).flat();
    const uniquePatterns = [...new Set(patterns)].sort();
    const existing = (await workspace.exists(".gitignore")) ? await workspace.readFile(".gitignore") : "";
    const nextContent = this.#applySecretGitignoreBlock(existing, uniquePatterns);
    if (nextContent === existing) return;
    await workspace.writeFile(".gitignore", nextContent);
    Logger.info(
      uniquePatterns.length
        ? `Synced ${uniquePatterns.length} secret pattern(s) from akan.config.ts to .gitignore`
        : "Removed managed secret patterns from .gitignore",
    );
  }

  #applySecretGitignoreBlock(content: string, patterns: string[]) {
    const beginMarker = "# akan:secrets (managed by akan.config.ts — do not edit)";
    const endMarker = "# akan:secrets:end";
    const lines = content.split("\n");
    const beginIdx = lines.indexOf(beginMarker);
    const endIdx = lines.indexOf(endMarker);
    const stripped =
      beginIdx !== -1 && endIdx !== -1 && endIdx >= beginIdx
        ? [...lines.slice(0, beginIdx), ...lines.slice(endIdx + 1)]
        : [...lines];
    while (stripped.length && stripped[stripped.length - 1]?.trim() === "") stripped.pop();
    if (patterns.length === 0) return stripped.length ? `${stripped.join("\n")}\n` : "";
    const body = stripped.length ? `${stripped.join("\n")}\n\n` : "";
    return `${body}${[beginMarker, ...patterns, endMarker].join("\n")}\n`;
  }
}
