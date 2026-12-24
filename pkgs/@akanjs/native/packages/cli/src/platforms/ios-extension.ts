import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { execOrThrow } from "../lib/exec.ts";
import { sha } from "../lib/fingerprint.ts";
import type { ExtensionPlistInput } from "../lib/ios-extension-plist.ts";
import {
  chooseSigning,
  localProfiles,
  type ProfileKind,
  type ProvisioningProfile,
  readProfile,
} from "../lib/iossigning.ts";
import { dim, log } from "../lib/log.ts";
import type { NativePlugin } from "../lib/native-plugins.ts";
import { type PlistValue, toPlist } from "../lib/plist.ts";
import { type BuildContext, nativeAppName, SigningError } from "../lib/prepare.ts";
import type { IosManifest } from "../lib/project.ts";
import type { SigningIdentity } from "../lib/signing.ts";

export interface ExtensionInput {
  ctx: BuildContext;
  appPath: string;
  gen: string;
  obj: string;
  platformName: string;
  sdk: string;
  target: string;
  device: boolean;
  plugins: NativePlugin<IosManifest>[];
  /** The app's Info.plist base: the extension takes its build environment keys (DT*) from it. */
  appInfo: Record<string, PlistValue>;
}

/** An app extension the build adds to the app: `PlugIns/<name>.appex`, its executable the Swift module's name. */
export interface IosExtension {
  name: string;
  module: string;
  bundleId: string;
  /** What a log line and an error call it. */
  label: string;
  /** Beyond the application identifier and what the signing itself adds. */
  entitlements: Record<string, PlistValue>;
  /** The extension's own `.mobileprovision`, over the one found among Xcode's. */
  profilePath?: string;
}

export interface EmbeddedExtension {
  extension: IosExtension;
  appex: string;
}

interface CompileInput {
  input: ExtensionInput;
  extension: IosExtension;
  gen: string;
  obj: string;
  sources: string[];
  flags?: string[];
  step: string;
}

export async function compileExtension({ input, extension, gen, obj, sources, flags = [], step }: CompileInput) {
  const entitlements = join(gen, "Entitlements.plist");
  writeFileSync(entitlements, toPlist({ "application-identifier": extension.bundleId, ...extension.entitlements }));
  const all = [
    "-target",
    input.target,
    "-sdk",
    input.sdk,
    "-swift-version",
    "6",
    "-parse-as-library",
    "-application-extension",
    "-module-name",
    extension.module,
    ...(input.ctx.dev ? ["-Onone", "-g"] : ["-Osize"]),
    "-whole-module-optimization",
    ...flags,
    //? Xcode's LD_ENTRY_POINT for app extensions: from Swift's own main the process exits as soon as it starts.
    "-Xlinker",
    "-e",
    "-Xlinker",
    "_NSExtensionMain",
    ...(input.device
      ? []
      : ["-Xlinker", "-sectcreate", "-Xlinker", "__TEXT", "-Xlinker", "__entitlements", "-Xlinker", entitlements]),
  ];
  const exe = join(obj, extension.module);
  const fingerprint = sha([...all, readFileSync(entitlements), ...sources.flatMap((s) => [s, readFileSync(s)])]);
  const stamp = join(obj, "swift.sha256");
  if (!existsSync(exe) || !existsSync(stamp) || readFileSync(stamp, "utf8") !== fingerprint) {
    log.step(`swiftc: ${step}`);
    await execOrThrow(["xcrun", "-sdk", input.platformName, "swiftc", ...all, ...sources, "-o", exe], { echo: false });
    writeFileSync(stamp, fingerprint);
  } else log.info(dim(`${extension.label}: unchanged, reusing the executable`));

  const appex = join(input.appPath, "PlugIns", `${extension.name}.appex`);
  rmSync(appex, { recursive: true, force: true });
  mkdirSync(appex, { recursive: true });
  copyFileSync(exe, join(appex, extension.module));
  return appex;
}

export function extensionPlistInput(input: ExtensionInput): ExtensionPlistInput {
  const { config } = input.ctx.project;
  return {
    displayName: nativeAppName(input.ctx, "ios"),
    version: config.app.version,
    build: String(config.app.build),
    minimumOs: String(input.appInfo.MinimumOSVersion),
    device: input.device,
    buildEnvironment: Object.fromEntries(
      Object.entries(input.appInfo).filter(([k, v]) => /^(DT|BuildMachineOSBuild)/.test(k) && typeof v === "string"),
    ) as Record<string, string>,
  };
}

export async function signForSimulator(appex: string) {
  await execOrThrow(["/usr/bin/codesign", "--force", "--sign", "-", "--timestamp=none", appex], {
    echo: false,
  });
}

export interface ExtensionSigningInput extends EmbeddedExtension {
  ctx: BuildContext;
  gen: string;
  identity: SigningIdentity;
  /** The app's profile: the extension's must be of the same team and kind. */
  appProfile: ProvisioningProfile;
  kinds: ProfileKind[];
  release: boolean;
}

//? Extensions are signed before the app: the app's signature seals the nested bundles as they are then.
export async function signExtension(input: ExtensionSigningInput): Promise<ProvisioningProfile> {
  const { ctx, identity, appProfile, extension } = input;
  if (extension.profilePath && !existsSync(extension.profilePath))
    throw new SigningError(`${extension.label} provisioning profile ${extension.profilePath} not found`);
  const entitlementsFor = (profile: ProvisioningProfile): Record<string, PlistValue> => ({
    "application-identifier": `${profile.teamId}.${extension.bundleId}`,
    "com.apple.developer.team-identifier": profile.teamId,
    "get-task-allow": profile.kind === "development",
    ...(profile.entitlements["beta-reports-active"] === true ? { "beta-reports-active": true } : {}),
    ...extension.entitlements,
  });
  const { profile } = chooseSigning(
    [identity],
    extension.profilePath ? [await readProfile(extension.profilePath)] : await localProfiles(),
    {
      bundleId: extension.bundleId,
      kinds: input.kinds,
      identityKind: input.release ? "distribution" : "development",
      teamId: appProfile.teamId,
      identity: identity.hash,
      ...(ctx.ios?.target?.udid ? { device: ctx.ios.target } : {}),
      entitlementsFor,
    },
  );
  const entitlements = join(input.gen, `Entitlements.${extension.name.toLowerCase()}.device.plist`);
  writeFileSync(entitlements, toPlist(entitlementsFor(profile)));
  copyFileSync(profile.path, join(input.appex, "embedded.mobileprovision"));
  await execOrThrow(
    [
      "/usr/bin/codesign",
      "--force",
      "--sign",
      identity.hash,
      "--entitlements",
      entitlements,
      "--generate-entitlement-der",
      ...(input.release ? [] : ["--timestamp=none"]),
      input.appex,
    ],
    { echo: false },
  );
  log.info(dim(`${extension.label} signed with profile "${profile.name}" (${profile.kind}, ${profile.uuid})`));
  return profile;
}
