// An extension is signed before the app: the app's signature seals the nested bundle as it is then.

import { copyFileSync, cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { appGroupOf } from "../lib/app-group.ts";
import { execOrThrow } from "../lib/exec.ts";
import { sha } from "../lib/fingerprint.ts";
import { extensionBundleId, extensionInfoPlist, type IosExtension } from "../lib/ios-extension.ts";
import { chooseSigning, type ProvisioningProfile, type SigningQuery } from "../lib/iossigning.ts";
import { CliError, dim, log } from "../lib/log.ts";
import type { NativePlugin } from "../lib/native-plugins.ts";
import { languagePlist } from "../lib/nativeconfig.ts";
import { drawsSender, notificationExtension } from "../lib/notification-extension.ts";
import { type PlistValue, toPlist } from "../lib/plist.ts";
import { type BuildContext, iosAppId, nativeAppName } from "../lib/prepare.ts";
import { privacyManifest } from "../lib/privacy.ts";
import type { IosManifest } from "../lib/project.ts";
import { shareExtension } from "../lib/share-extension.ts";
import type { SigningIdentity } from "../lib/signing.ts";
import { stripSwift } from "../lib/symbols.ts";
import { widgetExtension } from "../lib/widget-extension.ts";

//? What Xcode passes as -const-gather-protocols-file: the conformances whose constant values App Intents reads.
const INTENT_PROTOCOLS = [
  "AppIntent",
  "SetValueIntent",
  "AppEntity",
  "TransientEntity",
  "AppEnum",
  "EntityQuery",
  "DynamicOptionsProvider",
  "AppShortcutsProvider",
  "AppIntentsPackage",
  "ControlConfigurationIntent",
  "WidgetConfigurationIntent",
];

/** The extensions this app's settings ask for. */
export function iosExtensions(ctx: BuildContext, plugins: NativePlugin<IosManifest>[]): IosExtension[] {
  const { config, appDir } = ctx.project;
  const pluginIds = new Set(plugins.map((p) => p.plugin.manifest.id));
  const appGroup = appGroupOf(config, iosAppId(ctx));
  const share = config.incoming?.share;
  if (share && !pluginIds.has("incoming"))
    throw new CliError('incoming.share needs the incoming plugin: add "incoming" to plugins');
  return [
    ...(config.widgets ? [widgetExtension(config.widgets, { appGroup, appDir, pluginIds })] : []),
    ...(share ? [shareExtension(share, appGroup)] : []),
    ...(drawsSender(config) ? [notificationExtension(pluginIds)] : []),
  ];
}

export interface ExtensionBuild {
  ctx: BuildContext;
  appPath: string;
  gen: string;
  obj: string;
  platformName: string;
  sdk: string;
  target: string;
  device: boolean;
  /** The app's Info.plist base: the extension takes its build environment keys (DT*) from it. */
  appInfo: Record<string, PlistValue>;
  /** Where a release keeps its debug symbols. */
  symbols: string | null;
}

export interface EmbeddedExtension {
  extension: IosExtension;
  /** The bundle in the app's PlugIns. */
  path: string;
}

export async function embedExtension(build: ExtensionBuild, extension: IosExtension): Promise<EmbeddedExtension> {
  const { ctx, device } = build;
  const { config } = ctx.project;
  const label = `${extension.id} extension`;
  const gen = join(build.gen, `${extension.id}-extension`);
  const obj = join(build.obj, `${extension.id}-extension`);
  mkdirSync(gen, { recursive: true });
  mkdirSync(obj, { recursive: true });
  const generated = Object.entries(extension.generated).map(([name, text]) => {
    writeFileSync(join(gen, name), text);
    return join(gen, name);
  });
  const entitlements = join(gen, "Entitlements.plist");
  writeFileSync(
    entitlements,
    toPlist({ "application-identifier": extensionBundleId(iosAppId(ctx), extension), ...extension.entitlements }),
  );
  const sources = [...extension.sources, ...generated];
  const constValues = join(obj, `${extension.module}.swiftconstvalues`);
  const flags = [
    "-target",
    build.target,
    "-sdk",
    build.sdk,
    "-swift-version",
    "6",
    "-parse-as-library",
    "-application-extension",
    "-module-name",
    extension.module,
    "-g",
    ctx.dev ? "-Onone" : "-Osize",
    "-whole-module-optimization",
    ...(extension.appIntents ? constValueFlags(gen, constValues) : []),
    //? Xcode's LD_ENTRY_POINT for app extensions: from Swift's own main the process exits as soon as it starts.
    "-Xlinker",
    "-e",
    "-Xlinker",
    "_NSExtensionMain",
    ...(device
      ? []
      : ["-Xlinker", "-sectcreate", "-Xlinker", "__TEXT", "-Xlinker", "__entitlements", "-Xlinker", entitlements]),
  ];
  const exe = join(obj, extension.module);
  const fingerprint = sha([...flags, readFileSync(entitlements), ...sources.flatMap((s) => [s, readFileSync(s)])]);
  const stamp = join(obj, "swift.sha256");
  if (!existsSync(exe) || !existsSync(stamp) || readFileSync(stamp, "utf8") !== fingerprint) {
    log.step(`swiftc: ${label}, ${extension.summary}`);
    await execOrThrow(["xcrun", "-sdk", build.platformName, "swiftc", ...flags, ...sources, "-o", exe], {
      echo: false,
      cwd: obj,
    });
    if (!ctx.dev) await stripSwift(exe);
    writeFileSync(stamp, fingerprint);
  } else log.info(dim(`${label}: unchanged, reusing the executable`));

  const path = join(build.appPath, "PlugIns", `${extension.name}.appex`);
  rmSync(path, { recursive: true, force: true });
  mkdirSync(path, { recursive: true });
  copyFileSync(exe, join(path, extension.module));
  if (build.symbols) cpSync(`${exe}.dSYM`, join(build.symbols, `${extension.name}.appex.dSYM`), { recursive: true });
  const buildEnvironment = Object.fromEntries(
    Object.entries(build.appInfo).filter(([k, v]) => /^(DT|BuildMachineOSBuild)/.test(k) && typeof v === "string"),
  ) as Record<string, string>;
  const info = {
    appId: iosAppId(ctx),
    displayName: nativeAppName(ctx, "ios"),
    version: config.app.version,
    build: String(config.app.build),
    languages: languagePlist(config.app.locales, config.native?.ios?.infoPlist),
    minimumOs: String(build.appInfo.MinimumOSVersion),
    device,
    buildEnvironment,
  };
  writeFileSync(join(path, "Info.plist"), toPlist(extensionInfoPlist(info, extension)));
  if (extension.appIntents) await intentsMetadata({ ...build, extension, appex: path, gen, sources, constValues });
  writeFileSync(
    join(path, "PrivacyInfo.xcprivacy"),
    toPlist(privacyManifest([{ who: `the ${label}`, apis: extension.privacyApis }])),
  );
  for (const [name, source] of Object.entries(extension.resources)) copyFileSync(source, join(path, name));
  if (!device)
    await execOrThrow(["/usr/bin/codesign", "--force", "--sign", "-", "--timestamp=none", path], { echo: false });
  return { extension, path };
}

function constValueFlags(gen: string, constValues: string): string[] {
  const protocols = join(gen, "const_extract_protocols.json");
  writeFileSync(protocols, JSON.stringify(INTENT_PROTOCOLS));
  return [
    "-emit-const-values-path",
    constValues,
    "-Xfrontend",
    "-const-gather-protocols-file",
    "-Xfrontend",
    protocols,
  ];
}

//? Without Metadata.appintents in the extension the system cannot run a button's or a control's intent: Xcode
//? writes it with this tool from the compiler's constant values, and so does this build.
async function intentsMetadata(
  input: ExtensionBuild & { extension: IosExtension; appex: string; sources: string[]; constValues: string },
) {
  const sourceList = join(input.gen, "sources.txt");
  const constList = join(input.gen, "constvalues.txt");
  writeFileSync(sourceList, `${input.sources.join("\n")}\n`);
  writeFileSync(constList, `${input.constValues}\n`);
  const swiftc = (await execOrThrow(["xcrun", "--find", "swiftc"], { echo: false })).stdout.trim();
  const toolchain = swiftc.replace(/\/usr\/bin\/swiftc$/, "");
  const xcodeBuild =
    typeof input.appInfo.DTXcodeBuild === "string"
      ? input.appInfo.DTXcodeBuild
      : (/Build version (\S+)/.exec((await execOrThrow(["xcodebuild", "-version"], { echo: false })).stdout)?.[1] ??
        "");
  await execOrThrow(
    [
      "xcrun",
      "appintentsmetadataprocessor",
      "--output",
      input.appex,
      "--toolchain-dir",
      toolchain,
      "--module-name",
      input.extension.module,
      "--sdk-root",
      input.sdk,
      "--xcode-version",
      xcodeBuild,
      "--platform-family",
      "iOS",
      "--deployment-target",
      String(input.appInfo.MinimumOSVersion),
      "--target-triple",
      input.target,
      "--binary-file",
      join(input.appex, input.extension.module),
      "--source-file-list",
      sourceList,
      "--swift-const-vals-list",
      constList,
      "--compile-time-extraction",
      "--deployment-aware-processing",
      "--no-app-shortcuts-localization",
    ],
    { echo: false },
  );
}

export interface ExtensionSigning {
  ctx: BuildContext;
  gen: string;
  identity: SigningIdentity;
  /** What the app's own profile was chosen by; the extension's must be of the same team and kind. */
  query: SigningQuery;
  teamId: string;
  release: boolean;
  /** The profile a setting names for this extension, or all of the place searched. */
  profilesOf(extension: IosExtension): Promise<ProvisioningProfile[]>;
}

export async function signExtension(
  { extension, path }: EmbeddedExtension,
  signing: ExtensionSigning,
): Promise<ProvisioningProfile> {
  const { identity, release } = signing;
  const bundleId = extensionBundleId(iosAppId(signing.ctx), extension);
  const entitlementsFor = (profile: ProvisioningProfile): Record<string, PlistValue> => ({
    "application-identifier": `${profile.teamId}.${bundleId}`,
    "com.apple.developer.team-identifier": profile.teamId,
    "get-task-allow": profile.kind === "development",
    ...(profile.entitlements["beta-reports-active"] === true ? { "beta-reports-active": true } : {}),
    ...extension.entitlements,
  });
  const own = extension.profileSetting;
  const { profile } = chooseSigning([identity], await signing.profilesOf(extension), {
    ...signing.query,
    bundleId,
    teamId: signing.teamId,
    identity: identity.hash,
    giveOne: own
      ? `name one in ${own.env} (signing.${own.key})`
      : "put one in the folder AKAN_NATIVE_IOS_PROFILES names (signing.provisioningProfiles)",
    entitlementsFor,
  });
  const entitlements = join(signing.gen, `Entitlements.${extension.suffix}.device.plist`);
  writeFileSync(entitlements, toPlist(entitlementsFor(profile)));
  copyFileSync(profile.path, join(path, "embedded.mobileprovision"));
  await execOrThrow(
    [
      "/usr/bin/codesign",
      "--force",
      "--sign",
      identity.hash,
      "--entitlements",
      entitlements,
      "--generate-entitlement-der",
      ...(release ? [] : ["--timestamp=none"]),
      path,
    ],
    { echo: false },
  );
  log.info(dim(`${extension.id} extension signed with profile "${profile.name}" (${profile.kind}, ${profile.uuid})`));
  return profile;
}
