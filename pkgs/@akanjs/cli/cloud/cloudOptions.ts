import { MOBILE_ENVS } from "@akanjs/devkit/mobile";

export const deployRegistryOption = {
  desc: "registry target for publishing Akan packages",
  ask: "Select a registry target",
  enum: [
    { label: "local", value: "local" },
    { label: "npm", value: "npm" },
  ],
} as const;

export const deployPlatformsOption = {
  desc: "platforms to test on besides this machine, comma-separated: linux, windows (none to skip)",
  default: "linux,windows",
} as const;

export const prereleaseOption = {
  flag: "P",
  desc: "publish the next <version>-<prerelease>.N under that dist-tag, whatever the packages carry (example: rc)",
  nullable: true,
} as const;

export const packToOption = {
  flag: "o",
  desc: "pack the versioned tarballs and a publish.json (version, dist-tag, publish order) into this directory instead of publishing",
  nullable: true,
} as const;

export const testPlatformsOption = {
  desc: "platforms to test on, comma-separated: linux, windows",
  default: "linux,windows",
} as const;

export const testPkgsOption = {
  flag: "k",
  desc: "packages to test, comma-separated (default: every Akan package)",
  nullable: true,
} as const;

const releaseTags = ["latest", "dev", "canary", "beta", "rc", "alpha"] as const;

/** The release tag a prerelease version came from: `rc` for `4.0.1-rc.10`. */
export const releaseTagOf = (version: string) =>
  releaseTags.find((tag) => version.split("-")[1]?.split(".")[0] === tag) ?? null;

export const updateTagOption = {
  desc: "release tag to move to; only a tag named here goes to an older release (default: latest)",
  nullable: true,
  enum: releaseTags,
} as const;

export const updateRegistryOption = {
  desc: "registry target for resolving Akan packages",
  ask: "Select a registry target",
  enum: [
    { label: "npm", value: "npm" },
    { label: "local", value: "local" },
  ],
  default: process.env.USE_AKANJS_PKGS === "true" ? undefined : "npm",
} as const;

export const pushPlatformOption = {
  enum: ["ios", "android", "desktop", "macos", "windows", "linux"],
  desc: "the app it updates; desktop is this computer's OS (with --pack, default: the pack's)",
  nullable: true,
} as const;

export const pushArchOption = {
  desc: "desktop: the CPU of the release, arm64 or x64 (default this computer's)",
  enum: ["arm64", "x64"],
  nullable: true,
} as const;

export const pushTargetOption = {
  desc: "native target name, a key of native.targets (default: the only one; with --pack, the pack's)",
  nullable: true,
} as const;

export const pushEnvOption = {
  enum: MOBILE_ENVS,
  desc: "backend environment (default: main; with --pack, the pack's)",
  nullable: true,
} as const;

export const pushChannelOption = {
  desc: "the channel (default: the target's updates.channel)",
  nullable: true,
} as const;

export const pushNotesOption = { desc: "release notes shown in the project", nullable: true } as const;

export const pushAllowLocalReleaseOption = {
  flag: "l",
  desc: "allow packing, or uploading a pack made, with --env local",
  default: false,
} as const;

export const pushPackOption = {
  flag: "d",
  desc: "a folder `akan pack-update` wrote, uploaded instead of packing; --platform, --target and --env must match it",
  nullable: true,
} as const;

export const registerPlatformOption = { enum: ["ios", "android"], desc: "the store build to register" } as const;

export const registerDistributionOption = {
  enum: ["appStore", "testFlight", "playStore", "playTesting", "direct"],
  desc: "where the binary ships",
} as const;

export const secretUploadBranchOption = {
  desc: "only builds of this branch use it: debug, develop or main (default: every branch)",
  nullable: true,
} as const;

export const secretFileOption = {
  desc: "read the value from this file instead of stdin or a hidden prompt",
  nullable: true,
} as const;

export const secretListBranchOption = {
  desc: "only the secrets builds of this branch use: debug, develop or main",
  nullable: true,
} as const;

export const secretRemoveBranchOption = {
  desc: "the branch override to remove: debug, develop or main (default: the every-branch value)",
  nullable: true,
} as const;
