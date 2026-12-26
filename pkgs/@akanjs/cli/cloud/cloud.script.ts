import type { NativeEnv } from "@akanjs/devkit/akanConfig";
import {
  type AppBinaryDistribution,
  CloudApi,
  CloudUpdates,
  GlobalConfig,
  PipelineSecrets,
} from "@akanjs/devkit/cloud";
import { type App, script, type Workspace } from "@akanjs/devkit/command";
import {
  type DesktopArch,
  type DesktopPlatform,
  type MobilePlatform,
  NativeApp,
  NativePublicEnv,
  UpdatePackFolder,
} from "@akanjs/devkit/mobile";
import { Logger } from "akanjs/common";
import { LibraryRunner } from "../library/library.runner";
import { PackageScript } from "../package/package.script";
import { UpdateScript } from "../update/update.script";
import { CloudRunner, type EnvScope } from "./cloud.runner";

export class CloudScript extends script("cloud", [CloudRunner, LibraryRunner, UpdateScript, PackageScript]) {
  async login(workspace: Workspace, host?: string | null) {
    await this.cloudRunner.login(await GlobalConfig.hostFor(workspace, host), workspace);
  }
  async logout(workspace: Workspace, host?: string | null) {
    await this.cloudRunner.logout(await GlobalConfig.hostFor(workspace, host));
  }
  async #cloudApi(workspace: Workspace, given?: string | null) {
    const host = await GlobalConfig.hostFor(workspace, given);
    await this.login(workspace, host);
    return await CloudApi.fromHost(workspace, host);
  }
  async downloadEnv(
    workspace: Workspace,
    workspaceId = workspace.getWorkspaceId({ allowEmpty: true }),
    { host: given }: { host?: string | null } = {},
  ) {
    if (workspaceId) {
      await this.cloudRunner.downloadEnv(await this.#cloudApi(workspace, given), workspace, workspaceId);
      return;
    }
    await this.cloudRunner.downloadEnvByScp(workspace);
  }
  async uploadEnv(
    workspace: Workspace,
    {
      host: given,
      workspaceId = workspace.getWorkspaceId({ allowEmpty: true }),
      scope,
      archivePath,
    }: { host?: string | null; workspaceId?: string; scope?: EnvScope; archivePath?: string } = {},
  ) {
    //* The scp target is one path per repo, so a slice archive would replace the workspace's values with a subset.
    if (scope && !workspaceId)
      throw new Error("A scoped env upload needs a cloud workspace id — the scp target is workspace-wide.");
    const { files, path } = await this.cloudRunner.gatherEnvFiles(workspace, { scope, archivePath });
    if (workspaceId) {
      await this.cloudRunner.uploadEnv(await this.#cloudApi(workspace, given), workspaceId, path);
      return { workspaceId, files };
    }
    await this.cloudRunner.uploadEnvByScp(workspace, path);
    return { workspaceId: null, files };
  }

  async uploadSecret(
    workspace: Workspace,
    {
      name,
      branch,
      file,
      subspace,
      host: given,
    }: { name: string; branch: string | null; file: string | null; subspace: string | null; host?: string | null },
  ) {
    PipelineSecrets.assertName(name);
    PipelineSecrets.assertBranch(branch);
    const devProjectId = await this.cloudRunner.projectOf(workspace, subspace);
    const value = await this.cloudRunner.readSecretValue(name, file);
    await this.cloudRunner.uploadSecret(await this.#cloudApi(workspace, given), devProjectId, { name, branch, value });
  }
  async listSecrets(
    workspace: Workspace,
    { branch, subspace, host: given }: { branch: string | null; subspace: string | null; host?: string | null },
  ) {
    PipelineSecrets.assertBranch(branch);
    const devProjectId = await this.cloudRunner.projectOf(workspace, subspace);
    await this.cloudRunner.listSecrets(await this.#cloudApi(workspace, given), devProjectId, branch);
  }
  async removeSecret(
    workspace: Workspace,
    {
      name,
      branch,
      subspace,
      host: given,
    }: { name: string; branch: string | null; subspace: string | null; host?: string | null },
  ) {
    PipelineSecrets.assertName(name);
    PipelineSecrets.assertBranch(branch);
    const devProjectId = await this.cloudRunner.projectOf(workspace, subspace);
    await this.cloudRunner.removeSecret(await this.#cloudApi(workspace, given), devProjectId, { name, branch });
  }

  async pushUpdate(
    workspace: Workspace,
    app: App,
    {
      platform,
      arch = null,
      target,
      env,
      channel,
      notes,
      subspace,
      host: given,
      write,
      allowLocalRelease,
      pack: packDir,
      publicEnv,
    }: {
      platform: MobilePlatform | DesktopPlatform | "desktop" | null;
      arch?: DesktopArch | null;
      target: string | null;
      env: NativeEnv | null;
      channel: string | null;
      notes: string | null;
      subspace: string | null;
      host?: string | null;
      write: boolean;
      allowLocalRelease: boolean;
      pack: string | null;
      publicEnv?: string | null;
    },
  ) {
    if (platform && platform !== "ios" && platform !== "android") {
      if (packDir || publicEnv)
        throw new Error(
          "--pack and --public-env take a phone's web bundle; a desktop release goes up as `akan publish-update` wrote it.",
        );
      return await this.#pushRelease(workspace, app, platform, {
        arch,
        target,
        env: env ?? "main",
        channel,
        notes,
        subspace,
        given,
        allowLocalRelease,
      });
    }
    if (arch) throw new Error("--arch picks a desktop release's CPU; a phone's update is its web bundle.");
    if (packDir && publicEnv)
      throw new Error("--public-env picks what a pack is built with, and --pack uploads one already built: give one.");
    const devProjectId = await this.cloudRunner.projectOf(workspace, subspace, app.name);
    const pack = await this.#packToPush(app, { platform, target, env, write, allowLocalRelease, packDir, publicEnv });
    const verdict = UpdatePackFolder.storeBuildVerdict(pack);
    if (verdict) throw verdict;
    return await this.cloudRunner.pushUpdate(await this.#cloudApi(workspace, given), devProjectId, pack, {
      channel,
      notes,
    });
  }
  async #pushRelease(
    workspace: Workspace,
    app: App,
    platform: DesktopPlatform | "desktop",
    {
      arch,
      target,
      env,
      channel,
      notes,
      subspace,
      given,
      allowLocalRelease,
    }: {
      arch: DesktopArch | null;
      target: string | null;
      env: NativeEnv;
      channel: string | null;
      notes: string | null;
      subspace: string | null;
      given?: string | null;
      allowLocalRelease: boolean;
    },
  ) {
    const hostArch = process.arch === "arm64" || process.arch === "x64" ? process.arch : null;
    const cpu = arch ?? hostArch;
    if (!cpu) throw new Error(`This computer's CPU is ${process.arch}: name the release's with --arch arm64 or x64.`);
    if (env === "local" && !allowLocalRelease)
      throw new Error(
        "A release with --env local is blocked. Pass --allow-local-release only for explicit local release testing.",
      );
    const devProjectId = await this.cloudRunner.projectOf(workspace, subspace, app.name);
    const read = await this.cloudRunner.readRelease(app, {
      platform: platform === "desktop" ? NativeApp.desktopPlatform() : platform,
      arch: cpu,
      target,
      env,
      channel,
    });
    return await this.cloudRunner.pushRelease(await this.#cloudApi(workspace, given), devProjectId, app, {
      ...read,
      notes,
    });
  }
  async #packToPush(
    app: App,
    {
      platform,
      target,
      env,
      write,
      allowLocalRelease,
      packDir,
      publicEnv,
    }: {
      platform: MobilePlatform | null;
      target: string | null;
      env: NativeEnv | null;
      write: boolean;
      allowLocalRelease: boolean;
      packDir: string | null;
      publicEnv?: string | null;
    },
  ) {
    if (packDir) return await this.cloudRunner.readPack(app, packDir, { platform, target, env, allowLocalRelease });
    if (!platform)
      throw new Error(
        "push-update needs --platform ios or android to pack, or --pack <dir> to upload what `akan pack-update` wrote, or --platform desktop for the release `akan publish-update` wrote.",
      );
    return await this.updateScript.packUpdate(app, platform, {
      target: target ?? undefined,
      env: env ?? "main",
      write,
      allowLocalRelease,
      publicEnv: publicEnv ?? undefined,
    });
  }
  async registerBinary(
    workspace: Workspace,
    app: App,
    {
      platform,
      distribution,
      target,
      env,
      subspace,
      host: given,
      write,
      allowLocalRelease,
      publicEnv,
    }: {
      platform: MobilePlatform;
      distribution: AppBinaryDistribution;
      target?: string;
      env: NativeEnv;
      subspace: string | null;
      host?: string | null;
      write: boolean;
      allowLocalRelease: boolean;
      publicEnv?: string | null;
    },
  ) {
    const devProjectId = await this.cloudRunner.projectOf(workspace, subspace, app.name);
    //* The pack is the binary's embedded bundle, so it inlines what the store build recorded unless told otherwise.
    const storeBundle = await CloudUpdates.storeBundlePath(app, target, platform);
    const recorded = !publicEnv && (await NativePublicEnv.recordedIn(storeBundle));
    const pack = await this.updateScript.packUpdate(app, platform, {
      target,
      env,
      write,
      allowLocalRelease,
      publicEnv: publicEnv ?? (recorded ? storeBundle : undefined),
    });
    return await this.cloudRunner.registerBinary(await this.#cloudApi(workspace, given), devProjectId, app, pack, {
      distribution,
      env,
    });
  }

  async update(workspace: Workspace, tag: string | null = null, { registryUrl }: { registryUrl?: string } = {}) {
    const spinner = workspace.spinning("Updating Akan.js packages and CLI...");
    const { from, to } = await this.cloudRunner.update(workspace, tag, { registryUrl });
    spinner.succeed(
      `akanjs ${from ? `${from} → ` : ""}${to}, in this workspace and the global CLI, whose version is below. Run \`akan agent install\` next: it brings the agent guide to this release.`,
    );
    Logger.raw("> Akan version: ");
    await workspace.spawn("akan", ["--version"], { stdio: "inherit" });
    if (from) await this.#nameLibrariesBehind(workspace, to);
  }
  async #nameLibrariesBehind(workspace: Workspace, to: string) {
    //? The packages have moved by now, so a tag list that cannot be read is no failure of the update.
    const behind = await this.libraryRunner.librariesBehind(workspace, to).catch(() => []);
    if (!behind.length) return;
    const names = behind.map(({ name, version }) => `libs/${name} (${version})`).join(" and ");
    const commands = behind.map(({ name }) => `\`akan update-library ${name}\``).join(", then ");
    Logger.rawLog(
      `Still of an older release: ${names}. To merge this one in, commit your work, then run ${commands}, then \`akan verify\`; your edits stay.`,
    );
  }
}
