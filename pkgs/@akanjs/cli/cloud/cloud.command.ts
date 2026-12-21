import { App, command, type CommandBuilderContext, Workspace } from "@akanjs/devkit/command";
import { PlatformTestRun } from "@akanjs/devkit/platformTest/PlatformTestRun";
import {
  allowLocalOption,
  hostOption,
  oneNativeTargetOption,
  publicEnvOption,
  releaseEnvOption,
  subspaceOption,
  writeOption,
} from "../application/commandOptions";
import { AkanReleaseScript } from "../maintainer/akanRelease.script";
import { npmRegistryFromEnv, warnIgnoredNpmRegistry } from "../npmRegistry";
import { CloudScript } from "./cloud.script";
import {
  deployPlatformsOption,
  deployRegistryOption,
  packToOption,
  prereleaseOption,
  pushAllowLocalReleaseOption,
  pushArchOption,
  pushChannelOption,
  pushEnvOption,
  pushNotesOption,
  pushPackOption,
  pushPlatformOption,
  pushTargetOption,
  registerDistributionOption,
  registerPlatformOption,
  secretFileOption,
  secretListBranchOption,
  secretRemoveBranchOption,
  secretUploadBranchOption,
  testPkgsOption,
  testPlatformsOption,
  updateRegistryOption,
  updateTagOption,
} from "./cloudOptions";

const localRegistryUrl = () => npmRegistryFromEnv() ?? "http://127.0.0.1:4873";
const resolveRegistryUrl = (registry: "npm" | "local") => {
  warnIgnoredNpmRegistry();
  return registry === "local" ? localRegistryUrl() : undefined;
};
const pushUpdateDesc =
  "Pack an over-the-air update of a phone's web bundle, or take the folder `akan pack-update` wrote, and upload it to the Akan Cloud project, which signs and publishes it; or upload the desktop release `akan publish-update` signed, as it is. Exits 2 when the pack needs a new store build or the project rejects it, 1 on any other failure";
const registerBinaryDesc =
  "Register the store build of a phone app with the Akan Cloud project, with a pack of the same commit as its embedded bundle. Exits 2 when the store build differs natively from this commit's pack, 1 on any other failure";
const uploadSecretDesc =
  "Upload a named pipeline secret to the Akan Cloud project; write-only, it can never be read back";
const listSecretsDesc = "List the pipeline secrets of the Akan Cloud project: names and scopes, never values";

type CloudDeps = [typeof CloudScript, typeof AkanReleaseScript];
type CloudTarget = CommandBuilderContext<CloudDeps>["public"];

const updateTargets = (target: CloudTarget) => ({
  pushUpdate: target({ desc: pushUpdateDesc, usageExitCode: 1 })
    .with(App)
    .option("platform", String, pushPlatformOption)
    .option("arch", String, pushArchOption)
    .option("target", String, pushTargetOption)
    .option("env", String, pushEnvOption)
    .option("channel", String, pushChannelOption)
    .option("notes", String, pushNotesOption)
    .option("subspace", String, subspaceOption("gets it"))
    .option("host", String, hostOption)
    .option("write", Boolean, writeOption)
    .option("allowLocalRelease", Boolean, pushAllowLocalReleaseOption)
    .option("pack", String, pushPackOption)
    .option("publicEnv", String, publicEnvOption("the update"))
    .with(Workspace)
    .exec(
      async function (
        app,
        platform,
        arch,
        target,
        env,
        channel,
        notes,
        subspace,
        host,
        write,
        allowLocalRelease,
        pack,
        publicEnv,
        workspace,
      ) {
        await this.cloudScript.pushUpdate(workspace, app, {
          platform,
          arch,
          target,
          env,
          channel,
          notes,
          subspace,
          host,
          write,
          allowLocalRelease,
          pack,
          publicEnv,
        });
      },
    ),
  registerBinary: target({ desc: registerBinaryDesc, usageExitCode: 1 })
    .with(App)
    .option("platform", String, registerPlatformOption)
    .option("distribution", String, registerDistributionOption)
    .option("target", String, oneNativeTargetOption)
    .option("env", String, releaseEnvOption)
    .option("subspace", String, subspaceOption("gets it"))
    .option("host", String, hostOption)
    .option("write", Boolean, writeOption)
    .option("allowLocalRelease", Boolean, allowLocalOption("packing"))
    .option("publicEnv", String, publicEnvOption("the pack (default: what the store build recorded)"))
    .with(Workspace)
    .exec(
      async function (
        app,
        platform,
        distribution,
        target,
        env,
        subspace,
        host,
        write,
        allowLocalRelease,
        publicEnv,
        workspace,
      ) {
        await this.cloudScript.registerBinary(workspace, app, {
          platform,
          distribution,
          target,
          env,
          subspace,
          host,
          write,
          allowLocalRelease,
          publicEnv,
        });
      },
    ),
});

const secretTargets = (target: CloudTarget) => ({
  uploadSecret: target({ desc: uploadSecretDesc, readOnly: true })
    .arg("name", String, { desc: "secret name, e.g. DISCORD_WEBHOOK" })
    .option("branch", String, secretUploadBranchOption)
    .option("file", String, secretFileOption)
    .option("subspace", String, subspaceOption("gets it"))
    .option("host", String, hostOption)
    .with(Workspace)
    .exec(async function (name, branch, file, subspace, host, workspace) {
      await this.cloudScript.uploadSecret(workspace, { name, branch, file, subspace, host });
    }),
  listSecrets: target({ desc: listSecretsDesc, readOnly: true })
    .option("branch", String, secretListBranchOption)
    .option("subspace", String, subspaceOption("to list"))
    .option("host", String, hostOption)
    .with(Workspace)
    .exec(async function (branch, subspace, host, workspace) {
      await this.cloudScript.listSecrets(workspace, { branch, subspace, host });
    }),
  removeSecret: target({ desc: "Remove a named pipeline secret from the Akan Cloud project", readOnly: true })
    .arg("name", String, { desc: "secret name" })
    .option("branch", String, secretRemoveBranchOption)
    .option("subspace", String, subspaceOption("holds it"))
    .option("host", String, hostOption)
    .with(Workspace)
    .exec(async function (name, branch, subspace, host, workspace) {
      await this.cloudScript.removeSecret(workspace, { name, branch, subspace, host });
    }),
});

export class CloudCommand extends command("cloud", [CloudScript, AkanReleaseScript], ({ public: target }) => ({
  login: target({ desc: "Login to Akan Cloud services", readOnly: true })
    .option("host", String, hostOption)
    .with(Workspace)
    .exec(async function (host, workspace) {
      await this.cloudScript.login(workspace, host);
    }),
  logout: target({ desc: "Logout from Akan Cloud services", readOnly: true })
    .option("host", String, hostOption)
    .with(Workspace)
    .exec(async function (host, workspace) {
      await this.cloudScript.logout(workspace, host);
    }),
  deployAkan: target({
    devOnly: true,
    desc: "Build and verify the Akan.js packages, then publish them to a local registry or, with --pack-to, pack what the npm-publish workflow publishes (internal use)",
  })
    .option("test", Boolean, { desc: "test the deployment", default: true })
    .option("registry", String, deployRegistryOption)
    .option("platforms", String, deployPlatformsOption)
    .option("prerelease", String, prereleaseOption)
    .option("yes", Boolean, { desc: "publish without the confirmation", default: false })
    .option("packTo", String, packToOption)
    .with(Workspace)
    .exec(async function (test, registry, platforms, prerelease, yes, packTo, workspace) {
      await this.akanReleaseScript.deployAkan(workspace, {
        test,
        registryUrl: resolveRegistryUrl(registry),
        platforms: PlatformTestRun.parsePlatforms(platforms),
        prerelease,
        yes,
        packTo,
      });
    }),
  testPlatforms: target({
    devOnly: true,
    desc: "Run the Akan package suites on Linux (Docker) and Windows (SSH) against a snapshot of this tree",
  })
    .option("platforms", String, testPlatformsOption)
    .option("pkgs", String, testPkgsOption)
    .with(Workspace)
    .exec(async function (platforms, pkgs, workspace) {
      await this.akanReleaseScript.testPlatforms(workspace, {
        platforms: PlatformTestRun.parsePlatforms(platforms),
        pkgs: pkgs
          ?.split(",")
          .map((pkg) => pkg.trim())
          .filter(Boolean),
      });
    }),
  update: target({ desc: "Update Akan.js framework to the latest version" })
    .with(Workspace)
    .option("tag", String, updateTagOption)
    .option("registry", String, updateRegistryOption)
    .exec(async function (workspace, tag, registry) {
      await this.cloudScript.update(workspace, tag, { registryUrl: resolveRegistryUrl(registry) });
    }),
  ...updateTargets(target),
  ...secretTargets(target),
  downloadEnv: target({ desc: "Download environment variables from cloud or SCP server" })
    .option("host", String, hostOption)
    .with(Workspace)
    .exec(async function (host, workspace) {
      await this.cloudScript.downloadEnv(workspace, undefined, { host });
    }),
  uploadEnv: target({ desc: "Upload environment variables to cloud or SCP server" })
    .option("host", String, hostOption)
    .with(Workspace)
    .exec(async function (host, workspace) {
      await this.cloudScript.uploadEnv(workspace, { host });
    }),
})) {}
