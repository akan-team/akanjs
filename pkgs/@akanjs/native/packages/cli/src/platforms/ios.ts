// akan-native build ios: a simulator .app built with swiftc, no Xcode project (docs/research/ios.md §2.1):
//   swiftc (shell + plugin sources + generated registry) → flat .app (exe, Info.plist, app/,
//   boot.json, env.runtime.json, shell.json) → ad-hoc signature (harmless on the simulator)

import {
  copyFileSync,
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { appExtensionEntries, appIosEntitlements } from "../lib/app-group.ts";
import { appleDocuments, documentTypes } from "../lib/documents.ts";
import { exec, execOrThrow, type ExecResult } from "../lib/exec.ts";
import { sha, treeParts } from "../lib/fingerprint.ts";
import { writeIosAssets } from "../lib/icons.ts";
import { extensionBundleId, type IosExtension, neededAppId } from "../lib/ios-extension.ts";
import {
  embedIosLibraries,
  type IosLibraries,
  iosLicenseNotices,
  lackingSimulator,
  prepareIosLibraries,
  signFrameworks,
} from "../lib/ios-libraries.ts";
import { IOS_MIN } from "../lib/ios-min.ts";
import {
  chooseSigning,
  type ProfileKind,
  profileSource,
  type ProvisioningProfile,
  type SigningQuery,
} from "../lib/iossigning.ts";
import { type Launched, type LaunchOptions, pipeLines, printLine } from "../lib/launch.ts";
import { localNetworkPlist } from "../lib/local-network.ts";
import { CliError, dim, log } from "../lib/log.ts";
import { iosNameProblems } from "../lib/names.ts";
import {
  iosEntitlements,
  iosInfoPlist,
  iosPlugins,
  type NativePlugin,
  swiftRegistry,
  writePluginBindings,
} from "../lib/native-plugins.ts";
import { languagePlist } from "../lib/nativeconfig.ts";
import {
  notificationExtensionSources,
  NOTIFICATIONS_MODULE,
  senderEntitlements,
  senderEntries,
} from "../lib/notification-extension.ts";
import { writeAppPayload, writeLicenses } from "../lib/payload.ts";
import { permissionPlist } from "../lib/permissions.ts";
import { type PlistValue, toPlist } from "../lib/plist.ts";
import { type BuildContext, iosAppId, nativeAppName, SigningError } from "../lib/prepare.ts";
import { privacyApiProblems, privacyManifest, withLibraryPrivacy } from "../lib/privacy.ts";
import { dependencyProblems, type IosManifest } from "../lib/project.ts";
import { PACKAGE_ROOT } from "../lib/root.ts";
import { SHARE_MODULE, shareExtensionSources } from "../lib/share-extension.ts";
import { validIdentities } from "../lib/signing.ts";
import { stripSwift, symbolsFolder } from "../lib/symbols.ts";
import { usesUpdates } from "../lib/updates.ts";
import { swiftVectorData } from "../lib/vectors.ts";
import { WIDGET_MODULE, widgetCheckSources } from "../lib/widget-extension.ts";
import {
  ensureSimulator,
  phoneDevice,
  type PhysicalIosDevice,
  physicalIosDevice,
  physicalIosDevices,
  simulatorDevice,
} from "./ios-devices.ts";
import { type EmbeddedExtension, embedExtension, iosExtensions, signExtension } from "./ios-extensions.ts";

const SHELL_SRC = join(PACKAGE_ROOT, "native", "ios", "Sources");
const targetOf = (device: boolean) => `arm64-apple-ios${IOS_MIN}${device ? "" : "-simulator"}`;

/** Info.plist keys only akan-native sets: the app's native.ios.infoPlist may not change them (O5-1). */
const IOS_OWNED_KEYS = [
  "CFBundleExecutable",
  "CFBundleIdentifier",
  "CFBundleName",
  "CFBundlePackageType",
  "CFBundleShortVersionString",
  "CFBundleVersion",
  "CFBundleSupportedPlatforms",
  "CFBundleInfoDictionaryVersion",
  "DTPlatformName",
  "MinimumOSVersion",
  "LSRequiresIPhoneOS",
  "UIApplicationSceneManifest",
];

/**
 * swiftc conditions for the shell's optional parts: AKAN_NATIVE_DEV (the self-test's $host methods and
 * shared vectors) and AKAN_NATIVE_UPDATES (web bundle updates, AkanNativeUpdates.swift). AKAN_NATIVE_BIOMETRIC is the
 * same for secure-storage's guarded secrets, whose Face ID text the biometric plugin brings. Code outside a condition
 * reaches these parts only under it (architecture review stage 6; Capacitor #8436, #8580: an
 * optional part that is still referenced breaks the builds without it).
 */
export function shellFeatureFlags(features: { dev: boolean; updates: boolean; plugins: string[] }): string[] {
  return [
    ...(features.dev ? ["-D", "AKAN_NATIVE_DEV"] : []),
    ...(features.updates ? ["-D", "AKAN_NATIVE_UPDATES"] : []),
    ...(features.plugins.includes("biometric") ? ["-D", "AKAN_NATIVE_BIOMETRIC"] : []),
  ];
}

/** Module and executable name: app.fileName without punctuation, starting with a letter (a Swift identifier). */
export function moduleName(fileName: string): string {
  const name = fileName.replace(/[^A-Za-z0-9]+/g, "");
  return /^[A-Za-z]/.test(name) ? name : `App${name}`;
}

/** What the app's settings ask for beside its plugins. */
const appEntitlements = (ctx: BuildContext): Record<string, PlistValue> => ({
  ...appIosEntitlements(ctx.project.config, iosAppId(ctx)),
  ...senderEntitlements(ctx.project.config),
});

function shellJson(ctx: BuildContext): Record<string, unknown> {
  const { config } = ctx.project;
  return {
    backgroundColor: config.shell.backgroundColor,
    backgroundColorDark: config.shell.backgroundColorDark,
    devtools: ctx.dev || config.shell.devtools,
    splash: { autoHide: config.splash.autoHide, timeout: config.splash.timeout },
    // L0: schemes the app adds to what links and the opener may hand to the OS.
    externalSchemes: config.security?.shell?.externalSchemes ?? [],
    keyboardResize: config.keyboard?.resize ?? "resize",
    hideFormAccessoryBar: config.ios?.hideFormAccessoryBar ?? false,
    // akan-native dev --hmr: pages come from the dev gateway (lib/hmr.ts). Never in release builds.
    ...(ctx.dev && ctx.devServer ? { devServer: ctx.devServer } : {}),
    ...(ctx.dev && ctx.startPath ? { startPath: ctx.startPath } : {}),
  };
}

/** The folder of an Xcode SDK, which is also what tells that this computer can build for iOS. */
export async function iosSdk(platformName: string): Promise<string> {
  if (process.platform !== "darwin") throw new CliError("iOS apps can only be built on macOS");
  return (await execOrThrow(["xcrun", "--sdk", platformName, "--show-sdk-path"], { echo: false })).stdout.trim();
}

export async function buildIos(ctx: BuildContext): Promise<string> {
  await iosSdk(ctx.ios?.device ? "iphoneos" : "iphonesimulator");
  // O1-2: an iPhone build is its own target (iphoneos SDK, signed), next to the simulator's.
  const device = ctx.ios?.device === true;
  if (!device) ctx.project = withoutLacking(ctx.project);
  const { project, outDir } = ctx;
  const { config } = project;
  const release = !ctx.dev;
  const plugins = iosPlugins(project.plugins, project.config.native?.values ?? {});
  const extensions = iosExtensions(ctx, plugins);
  const libraries = await prepareIosLibraries(project.appDir, project.plugins, device);
  const module = moduleName(config.app.fileName);
  const platformName = device ? "iphoneos" : "iphonesimulator";
  const targetDir = device ? join(outDir, "device") : outDir;

  const gen = join(targetDir, "gen");
  const obj = join(targetDir, "obj");
  mkdirSync(gen, { recursive: true });
  mkdirSync(obj, { recursive: true });
  writeFileSync(join(gen, "AkanNativeGeneratedPlugins.swift"), swiftRegistry(plugins));
  // Debug builds carry the shared vectors for the self-test ($host.vectors); release builds none.
  writeFileSync(join(gen, "AkanNativeVectorData.swift"), swiftVectorData(ctx.dev));
  const bindings = writePluginBindings(plugins, "ios", join(gen, "spec"), project.appDir);
  // The Keychain refuses apps without an application-identifier entitlement (errSecMissingEntitlement).
  // Xcode embeds entitlements into the simulator binary with the linker; `codesign --entitlements`
  // makes the app fail to launch there (POSIX 162), so do what Xcode does.
  const entitlements = join(gen, "Entitlements.plist");
  writeFileSync(
    entitlements,
    toPlist(iosEntitlements(iosAppId(ctx), plugins, config.deepLinks.domains, appEntitlements(ctx))),
  );

  // 1. compile, skipped when no source changed
  const { exe, sdk, target } = await compileShell(ctx, {
    plugins,
    module,
    gen,
    obj,
    bindings,
    entitlements,
    device,
    platformName,
    libraries,
  });

  // 2. asset catalog: app icon and launch screen (CLI-8, SH-6)
  const assets = await compileAssets(ctx, gen, obj, platformName);

  // 3. assemble a flat iOS bundle
  const appPath = join(targetDir, `${module}.app`);
  rmSync(appPath, { recursive: true, force: true });
  mkdirSync(appPath, { recursive: true });
  copyFileSync(exe, join(appPath, module));
  const symbols = release ? symbolsFolder(ctx, targetDir) : null;
  if (symbols) cpSync(`${exe}.dSYM`, join(symbols, `${module}.app.dSYM`), { recursive: true });
  for (const name of readdirSync(assets.dir))
    if (name !== "partial.plist") copyFileSync(join(assets.dir, name), join(appPath, name));
  writeAppPayload(ctx, "ios", { root: appPath, data: appPath });
  const notices = iosLicenseNotices(project.appDir, project.plugins);
  if (notices) ctx.licenses = writeLicenses(ctx, notices, join(appPath, "app"), targetDir);
  writeFileSync(join(appPath, "shell.json"), JSON.stringify(shellJson(ctx)));

  const base = await iosAppInfo(ctx, module, device, platformName, assets);
  writeFileSync(
    join(appPath, "Info.plist"),
    toPlist(
      iosInfoPlist(
        plugins,
        config.usageDescriptions,
        {
          ...permissionPlist(config.permissions, "ios", config.app.name),
          ...localNetworkPlist(config.localNetwork, config.app.name),
        },
        { base, app: config.native?.ios?.infoPlist, owned: IOS_OWNED_KEYS },
      ),
    ),
  );
  // O5-3: the app's files for the bundle (sounds, fonts, …) at their logical places.
  for (const r of config.native?.resources ?? []) {
    if (!r.to.startsWith("ios/")) continue;
    const target = join(appPath, r.to.slice("ios/".length));
    mkdirSync(dirname(target), { recursive: true });
    cpSync(resolve(project.appDir, r.from), target, { recursive: true });
  }
  // O1-4: the App Store refuses a binary whose Required Reason APIs have no declared reason.
  const privacySources = plugins.map(({ plugin, native }) => ({
    who: `plugin ${plugin.manifest.id}`,
    apis: native.privacyApis,
  }));
  const privacyProblems = privacySources.flatMap(privacyApiProblems);
  if (privacyProblems.length) throw new CliError(privacyProblems.join("\n"));
  const privacy = privacyManifest(privacySources, config.privacy);
  writeFileSync(
    join(appPath, "PrivacyInfo.xcprivacy"),
    toPlist(libraries.privacy.length ? withLibraryPrivacy(privacy, libraries.privacy) : privacy),
  );
  embedIosLibraries(appPath, libraries);
  const embed = { ctx, appPath, gen, obj, platformName, sdk, target, device, appInfo: base, symbols };
  const embedded: EmbeddedExtension[] = [];
  for (const extension of extensions) embedded.push(await embedExtension(embed, extension));
  if (!device) {
    await signFrameworks(appPath, "-", false);
    await execOrThrow(["/usr/bin/codesign", "--force", "--sign", "-", "--timestamp=none", appPath], { echo: false });
    return appPath;
  }
  await signForDevice(ctx, appPath, plugins, gen, embedded);
  // O1-3: release builds for the App Store come as an .ipa too (Payload/<App>.app, zipped by ditto as Xcode does).
  if (release) await packIpa(ctx, appPath, obj, targetDir, module);
  return appPath;
}

/** A simulator build goes on without the plugins whose vendor has no part for it; the page gets UNSUPPORTED. */
function withoutLacking(project: BuildContext["project"]): BuildContext["project"] {
  const lacking = lackingSimulator(project.appDir, project.plugins);
  if (!lacking.length) return project;
  const names = lacking.map(({ manifest }) => manifest.id).join(", ");
  log.warn(`left out, since their libraries have no part for the simulator on Apple silicon: ${names}`);
  const plugins = project.plugins.map((plugin) =>
    lacking.includes(plugin) ? { ...plugin, manifest: { ...plugin.manifest, ios: undefined } } : plugin,
  );
  const needs = dependencyProblems(plugins, "ios");
  if (needs.length) throw new CliError(`plugin dependencies in the simulator:\n  - ${needs.join("\n  - ")}`);
  return { ...project, plugins };
}

async function compileShell(
  ctx: BuildContext,
  build: {
    plugins: ReturnType<typeof iosPlugins>;
    module: string;
    gen: string;
    obj: string;
    bindings: string[];
    entitlements: string;
    device: boolean;
    platformName: string;
    libraries: IosLibraries;
  },
): Promise<{ exe: string; sdk: string; target: string }> {
  const { plugins, module, gen, obj, bindings, entitlements, device, platformName, libraries } = build;
  const release = !ctx.dev;
  const { config } = ctx.project;
  const shellSources = [...new Bun.Glob("*.swift").scanSync({ cwd: SHELL_SRC, absolute: true })].sort();
  const generated = [
    join(gen, "AkanNativeGeneratedPlugins.swift"),
    join(gen, "AkanNativeVectorData.swift"),
    ...bindings,
  ];
  const sources = [...shellSources, ...plugins.flatMap((p) => p.sources), ...generated];
  // One Swift module: a clash of types or file names is an error here, not a confusing one from swiftc.
  const clashes = iosNameProblems({
    module,
    shellSources,
    plugins: plugins.map((p) => ({
      id: p.plugin.manifest.id,
      className: p.native.class,
      sources: p.sources,
      frameworks: [...(p.native.frameworks ?? []), ...libraries.names],
    })),
    generated,
  });
  if (clashes.length) throw new CliError(`names clash in the iOS app:\n  - ${clashes.join("\n  - ")}`);
  const sdk = await iosSdk(platformName);
  const target = targetOf(device);
  const flags = [
    "-target",
    target,
    "-sdk",
    sdk,
    "-swift-version",
    "6",
    "-parse-as-library",
    "-module-name",
    module,
    "-g",
    ...(release ? ["-Osize", "-whole-module-optimization"] : ["-Onone"]),
    // Optional parts of the shell, compiled only when used (architecture review stage 6).
    ...shellFeatureFlags({
      dev: ctx.dev,
      updates: usesUpdates(config, plugins),
      plugins: plugins.map(({ plugin }) => plugin.manifest.id),
    }),
    ...libraries.search,
    ...libraries.link,
    // The simulator reads entitlements from this section; a device from the code signature (below).
    ...(device
      ? []
      : ["-Xlinker", "-sectcreate", "-Xlinker", "__TEXT", "-Xlinker", "__entitlements", "-Xlinker", entitlements]),
  ];
  const exe = join(obj, module);
  const fingerprint = sha([...flags, readFileSync(entitlements), ...sources.flatMap((s) => [s, readFileSync(s)])]);
  const stamp = join(obj, "swift.sha256");
  if (!existsSync(exe) || !existsSync(stamp) || readFileSync(stamp, "utf8") !== fingerprint) {
    log.step(`swiftc: ${sources.length} files`);
    //? With `-g` a whole-module compile leaves the module's own files in the folder it runs in.
    const command = ["xcrun", "-sdk", platformName, "swiftc", ...flags, ...sources, "-o", exe];
    await execOrThrow(command, { echo: false, cwd: obj });
    if (release) await stripSwift(exe);
    writeFileSync(stamp, fingerprint);
  } else {
    log.info(dim("swift: unchanged, reusing the executable"));
  }
  return { exe, sdk, target };
}

export async function iosAppInfo(
  ctx: BuildContext,
  module: string,
  device: boolean,
  platformName: string,
  assets: Awaited<ReturnType<typeof compileAssets>>,
): Promise<Record<string, PlistValue>> {
  const { config } = ctx.project;
  // Required: CFBundleExecutable, CFBundleIdentifier (install fails without them) and
  // UILaunchScreen (without it the app runs letterboxed at 320×480). The rest is recommended.
  // The launch screen names assets in Assets.car; the shell covers the WebView with the same
  // picture until the first page load (AkanNativeViewController splash).
  return {
    ...languagePlist(config.app.locales, config.native?.ios?.infoPlist),
    CFBundleExecutable: module,
    CFBundleIdentifier: iosAppId(ctx),
    CFBundleName: module,
    CFBundleDisplayName: nativeAppName(ctx, "ios"),
    CFBundleInfoDictionaryVersion: "6.0",
    CFBundlePackageType: "APPL",
    CFBundleShortVersionString: config.app.version,
    CFBundleVersion: String(config.app.build),
    CFBundleSupportedPlatforms: [device ? "iPhoneOS" : "iPhoneSimulator"],
    DTPlatformName: platformName,
    // The SDK and Xcode that built it: App Store Connect reads these (what Xcode writes).
    ...(device ? { UIRequiredDeviceCapabilities: ["arm64"], ...(await buildEnvironmentKeys()) } : {}),
    MinimumOSVersion: IOS_MIN,
    LSRequiresIPhoneOS: true,
    UIDeviceFamily: [1, 2],
    UILaunchScreen: {
      UIColorName: "AkanNativeSplashBackground",
      ...(assets.splashImage ? { UIImageName: "AkanNativeSplash" } : {}),
    },
    // The scene delegate is set in code (AkanNativeAppDelegate.configurationForConnecting).
    UIApplicationSceneManifest: { UIApplicationSupportsMultipleScenes: false },
    UISupportedInterfaceOrientations: [
      "UIInterfaceOrientationPortrait",
      "UIInterfaceOrientationLandscapeLeft",
      "UIInterfaceOrientationLandscapeRight",
    ],
    "UISupportedInterfaceOrientations~ipad": [
      "UIInterfaceOrientationPortrait",
      "UIInterfaceOrientationPortraitUpsideDown",
      "UIInterfaceOrientationLandscapeLeft",
      "UIInterfaceOrientationLandscapeRight",
    ],
    UIViewControllerBasedStatusBarAppearance: true,
    ...(config.deepLinks.schemes.length
      ? { CFBundleURLTypes: [{ CFBundleURLName: iosAppId(ctx), CFBundleURLSchemes: config.deepLinks.schemes }] }
      : {}),
    ...appExtensionEntries(config, iosAppId(ctx)),
    ...senderEntries(config),
    ...appleDocuments(documentTypes(config.incoming?.documents), iosAppId(ctx), "ios"),
    ...assets.infoPlist, // CFBundleIcons from actool
    // O4-3: a dev build for an iPhone fetches pages from the Mac over the LAN (plain http, and the
    // local network permission). Never in release builds, and not for the loopback gateway.
    ...(ctx.dev && ctx.devServer && !/^http:\/\/(127\.0\.0\.1|localhost)[:/]/.test(ctx.devServer)
      ? {
          NSAppTransportSecurity: { NSAllowsLocalNetworking: true },
          NSLocalNetworkUsageDescription:
            "Development builds load the app from the development server on this network.",
        }
      : {}),
  };
}

async function packIpa(
  ctx: BuildContext,
  appPath: string,
  obj: string,
  targetDir: string,
  module: string,
): Promise<void> {
  const payload = join(obj, "ipa", "Payload");
  rmSync(join(obj, "ipa"), { recursive: true, force: true });
  mkdirSync(payload, { recursive: true });
  cpSync(appPath, join(payload, `${module}.app`), { recursive: true, verbatimSymlinks: true });
  const ipa = join(targetDir, `${module}.ipa`);
  rmSync(ipa, { force: true });
  await execOrThrow(["ditto", "-c", "-k", "--sequesterRsrc", "--keepParent", payload, ipa], { echo: false });
  log.info(dim(`ipa ${(statSync(ipa).size / 1024).toFixed(0)} KiB: ${ipa}`));
  ctx.artifacts.push({ kind: "ipa", path: ipa });
}

/**
 * Signs an iPhone build (O1-2): the identity and profile of the build's kind (development for debug,
 * App Store or ad hoc for release), the entitlements the app asks for checked against the profile,
 * the profile embedded, then codesign as Xcode runs it.
 */
async function signForDevice(
  ctx: BuildContext,
  appPath: string,
  plugins: NativePlugin<IosManifest>[],
  gen: string,
  extensions: EmbeddedExtension[],
): Promise<void> {
  const { config } = ctx.project;
  const release = !ctx.dev;
  const signing = ctx.ios?.signing;
  const distribution = signing?.distribution ?? "app-store";
  const kinds: ProfileKind[] = release ? [distribution] : ["development"];
  const fromApp = (file: string | undefined) => (file ? resolve(ctx.project.appDir, file) : undefined);
  const profilesOf = profileSource(fromApp(signing?.provisioningProfiles));
  const entitlementsFor = (profile: ProvisioningProfile): Record<string, PlistValue> => {
    const requested: Record<string, PlistValue> = {
      ...iosEntitlements(iosAppId(ctx), plugins, config.deepLinks.domains, appEntitlements(ctx), profile.teamId),
      "com.apple.developer.team-identifier": profile.teamId,
      "get-task-allow": profile.kind === "development",
      ...(profile.entitlements["beta-reports-active"] === true ? { "beta-reports-active": true } : {}),
    };
    // aps-environment (push plugin): what the profile carries, development or production.
    const aps = profile.entitlements["aps-environment"];
    if (requested["aps-environment"] !== undefined && typeof aps === "string") requested["aps-environment"] = aps;
    return requested;
  };
  const query: SigningQuery = {
    bundleId: iosAppId(ctx),
    kinds,
    identityKind: release ? "distribution" : "development",
    teamId: signing?.teamId,
    identity: signing?.identity,
    ...(ctx.ios?.target?.udid ? { device: ctx.ios.target } : {}),
    ...(signing?.provisioningProfiles ? { place: `in ${signing.provisioningProfiles}` } : {}),
    needs: neededAppIds(ctx, plugins, extensions),
    entitlementsFor,
  };
  const { identity, profile } = chooseSigning(
    await validIdentities(),
    await profilesOf("provisioning profile", fromApp(signing?.provisioningProfile)),
    query,
  );
  const requested = entitlementsFor(profile);
  const entitlements = join(gen, "Entitlements.device.plist");
  writeFileSync(entitlements, toPlist(requested));
  copyFileSync(profile.path, join(appPath, "embedded.mobileprovision"));
  const ownProfile = ({ id, profileSetting }: IosExtension) =>
    profilesOf(`${id} extension provisioning profile`, profileSetting && fromApp(signing?.[profileSetting.key]));
  for (const extension of extensions)
    await signExtension(extension, {
      ctx,
      gen,
      identity,
      query,
      teamId: profile.teamId,
      release,
      profilesOf: ownProfile,
    });
  try {
    await signFrameworks(appPath, identity.hash, release);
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
        appPath,
      ],
      { echo: false },
    );
  } catch (error) {
    throw new SigningError(
      `codesign with "${identity.name}" failed (allow codesign to use the key if the keychain asks): ${(error as Error).message.split("\n").slice(1).join(" ").trim()}`,
    );
  }
  ctx.signedAs = release ? "distribution" : "development";
  const expires = profile.expires.toISOString().slice(0, 10);
  ctx.iosSigning = {
    identity: identity.name,
    identitySha1: identity.hash,
    profile: profile.name,
    profileUuid: profile.uuid,
    teamId: profile.teamId,
    kind: profile.kind,
    expires,
  };
  log.info(
    dim(
      `signed with ${identity.name}, profile "${profile.name}" (${profile.kind}, ${profile.uuid}, team ${profile.teamId}, until ${expires})`,
    ),
  );
}

/** The App IDs to make on the developer site; an app without extensions has one, which the refusal names already. */
function neededAppIds(
  ctx: BuildContext,
  plugins: NativePlugin<IosManifest>[],
  extensions: EmbeddedExtension[],
): string[] {
  if (!extensions.length) return [];
  const { config } = ctx.project;
  const appId = iosAppId(ctx);
  return [
    neededAppId(appId, iosEntitlements(appId, plugins, config.deepLinks.domains, appEntitlements(ctx))),
    ...extensions.map(({ extension }) => neededAppId(extensionBundleId(appId, extension), extension.entitlements)),
  ];
}

/** DTXcode, DTSDKName and friends: the build environment App Store Connect checks. */
async function buildEnvironmentKeys(): Promise<Record<string, string>> {
  const run = async (cmd: string[]) => (await exec(cmd, { echo: false })).stdout.trim();
  const [xcode, sdkVersion, sdkBuild, osBuild] = await Promise.all([
    run(["xcodebuild", "-version"]),
    run(["xcrun", "--sdk", "iphoneos", "--show-sdk-version"]),
    run(["xcrun", "--sdk", "iphoneos", "--show-sdk-build-version"]),
    run(["sw_vers", "-buildVersion"]),
  ]);
  const version = /Xcode (\d+)\.(\d+)(?:\.(\d+))?/.exec(xcode);
  const build = /Build version (\S+)/.exec(xcode)?.[1] ?? "";
  const dtXcode = version ? `${version[1]!.padStart(2, "0")}${version[2]}${version[3] ?? "0"}` : "";
  return {
    DTPlatformVersion: sdkVersion,
    DTSDKName: `iphoneos${sdkVersion}`,
    DTSDKBuild: sdkBuild,
    DTPlatformBuild: sdkBuild,
    DTXcode: dtXcode,
    DTXcodeBuild: build,
    DTCompiler: "com.apple.compilers.llvm.clang.1_0",
    BuildMachineOSBuild: osBuild,
  };
}

/**
 * Assets.xcassets → Assets.car (+ the AppIcon PNGs actool puts next to it for older lookups) with
 * `xcrun actool`, the Xcode tool, skipped when nothing changed (it takes seconds). One 1024 universal
 * icon is enough: actool derives every size (verified with Xcode 26).
 */
async function compileAssets(
  ctx: BuildContext,
  gen: string,
  obj: string,
  platformName: string,
): Promise<{ dir: string; splashImage: boolean; infoPlist: Record<string, PlistValue> }> {
  const catalog = join(gen, "Assets.xcassets");
  rmSync(catalog, { recursive: true, force: true });
  const { appIcon, splashImage } = writeIosAssets(catalog, ctx.project.config);
  const out = join(obj, "assets");
  const partial = join(out, "partial.plist");
  const args = [
    "xcrun",
    "actool",
    catalog,
    "--compile",
    out,
    "--platform",
    platformName,
    "--minimum-deployment-target",
    IOS_MIN,
    "--target-device",
    "iphone",
    "--target-device",
    "ipad",
    ...(appIcon ? ["--app-icon", "AppIcon"] : []),
    "--output-partial-info-plist",
    partial,
    "--development-region",
    "en",
    "--enable-on-demand-resources",
    "NO",
    "--output-format",
    "human-readable-text",
    "--errors",
    "--warnings",
  ];
  const fingerprint = sha([...args, ...treeParts(catalog)]);
  const stamp = join(obj, "assets.sha256");
  if (!existsSync(partial) || !existsSync(stamp) || readFileSync(stamp, "utf8") !== fingerprint) {
    log.step(`actool: ${appIcon ? "app icon, " : ""}launch screen`);
    rmSync(out, { recursive: true, force: true });
    mkdirSync(out, { recursive: true });
    const result = await execOrThrow(args, { echo: false });
    if (/error:|warning:/.test(result.stdout)) log.warn(result.stdout.trim());
    writeFileSync(stamp, fingerprint);
  } else {
    log.info(dim("assets: unchanged, reusing Assets.car"));
  }
  const json = (await execOrThrow(["plutil", "-convert", "json", "-o", "-", partial], { echo: false })).stdout;
  return { dir: out, splashImage, infoPlist: JSON.parse(json) as Record<string, PlistValue> };
}

// ------------------------------------------------------------------ run

/** Installs and starts a device build with devicectl (O4-4); its console output is the log stream. */
async function launchOnDevice(
  ctx: BuildContext,
  appPath: string,
  device: PhysicalIosDevice,
  opts: LaunchOptions,
): Promise<Launched> {
  if (device.tunnel === "unavailable")
    throw new CliError(
      `${device.name} is not reachable: connect it with a cable or put it on the same network, and unlock it`,
    );
  const appId = iosAppId(ctx);
  log.step(`install on ${device.name} (iOS ${device.os})`);
  await execOrThrow(["xcrun", "devicectl", "device", "install", "app", "--device", device.id, appPath], {
    echo: false,
  });
  const env = Object.keys(opts.env).length ? ["--environment-variables", JSON.stringify(opts.env)] : [];
  const proc = Bun.spawn(
    [
      "xcrun",
      "devicectl",
      "device",
      "process",
      "launch",
      "--device",
      device.id,
      "--terminate-existing",
      "--console",
      ...env,
      appId,
    ],
    {
      stdin: "ignore",
      stdout: "pipe",
      stderr: "pipe",
    },
  );
  const onLine = opts.onLine ?? printLine;
  const logs = Promise.all([pipeLines(proc.stdout, onLine), pipeLines(proc.stderr, onLine)]);
  return {
    exited: proc.exited.then(async (code) => {
      await logs;
      return code;
    }),
    stop: () => proc.kill("SIGTERM"),
    device: phoneDevice(device),
  };
}

export async function launchIos(
  ctx: BuildContext,
  appPath: string,
  opts: LaunchOptions & { device?: string },
): Promise<Launched> {
  if (ctx.ios?.device) {
    const physical = opts.device ? await physicalIosDevice(opts.device) : (await physicalIosDevices())[0];
    if (!physical)
      throw new CliError(
        opts.device
          ? `no paired iPhone called ${opts.device} (xcrun devicectl list devices)`
          : "no paired iPhone (pair it in Xcode's Devices window first)",
      );
    return launchOnDevice(ctx, appPath, physical, opts);
  }
  const sim = await ensureSimulator(opts.device, opts.headless);
  const udid = sim.udid;
  const appId = iosAppId(ctx);
  log.step(`install on ${udid}`);
  await execOrThrow(["xcrun", "simctl", "install", udid, appPath], { echo: false });
  // simctl passes SIMCTL_CHILD_* to the app without the prefix; dev builds read AKAN_NATIVE_PUBLIC_*.
  const childEnv: Record<string, string> = {};
  for (const [key, value] of Object.entries(opts.env)) childEnv[`SIMCTL_CHILD_${key}`] = value;
  // --console-pty: the app's stdout/stderr (native and forwarded page console, WV-3). Ending it ends the app.
  const proc = Bun.spawn(["xcrun", "simctl", "launch", "--console-pty", "--terminate-running-process", udid, appId], {
    env: { ...process.env, ...childEnv },
    stdin: "ignore",
    stdout: "pipe",
    stderr: "pipe",
  });
  const onLine = opts.onLine ?? printLine;
  const logs = Promise.all([pipeLines(proc.stdout, onLine), pipeLines(proc.stderr, onLine)]);
  return {
    exited: proc.exited.then(async (code) => {
      await logs;
      return code;
    }),
    stop: () => {
      proc.kill("SIGTERM");
      void exec(["xcrun", "simctl", "terminate", udid, appId], { echo: false });
    },
    device: simulatorDevice(sim),
  };
}

/**
 * `akan-native plugin compile ios`: compiles the shell, these plugins and their generated bindings with a registry of
 * just them, and the extension a plugin may bring into the app, in a fresh temporary folder (so several checks can
 * run at once). As far as SIL, where the compiler finds a missing return and what `-typecheck` lets through; nothing is
 * linked.
 */
export async function compileIosPlugins(plugins: NativePlugin<IosManifest>[], appDir: string): Promise<ExecResult> {
  const dir = mkdtempSync(join(tmpdir(), "akan-native-compile-ios-"));
  const resolved = plugins.map(({ plugin }) => plugin);
  const device = lackingSimulator(appDir, resolved).length > 0;
  const platformName = device ? "iphoneos" : "iphonesimulator";
  const { search } = await prepareIosLibraries(appDir, resolved, device);
  try {
    writeFileSync(join(dir, "AkanNativeGeneratedPlugins.swift"), swiftRegistry(plugins));
    writeFileSync(join(dir, "AkanNativeVectorData.swift"), swiftVectorData(false));
    const bindings = writePluginBindings(plugins, "ios", join(dir, "spec"), appDir);
    const sdk = await iosSdk(platformName);
    const compile = (module: string, args: string[]) =>
      exec(
        [
          "xcrun",
          "-sdk",
          platformName,
          "swiftc",
          "-emit-sil",
          "-o",
          "/dev/null",
          "-whole-module-optimization",
          "-target",
          targetOf(device),
          "-sdk",
          sdk,
          "-swift-version",
          "6",
          "-parse-as-library",
          "-module-name",
          module,
          ...args,
        ],
        { echo: false },
      );
    const shell = await compile("AkanNativeCheck", [
      ...shellFeatureFlags({ dev: true, updates: true, plugins: resolved.map((plugin) => plugin.manifest.id) }),
      ...search,
      ...[...new Bun.Glob("*.swift").scanSync({ cwd: SHELL_SRC, absolute: true })].sort(),
      ...plugins.flatMap((p) => p.sources),
      join(dir, "AkanNativeGeneratedPlugins.swift"),
      join(dir, "AkanNativeVectorData.swift"),
      ...bindings,
    ]);
    const has = (...ids: string[]) => plugins.some(({ plugin }) => ids.includes(plugin.manifest.id));
    let result = shell;
    for (const [module, sources] of [
      ...(has("widget", "live-activity") ? [[WIDGET_MODULE, widgetCheckSources(dir)] as const] : []),
      ...(has("incoming") ? [[SHARE_MODULE, shareExtensionSources()] as const] : []),
      ...(has("push") ? [[NOTIFICATIONS_MODULE, notificationExtensionSources()] as const] : []),
    ]) {
      if (result.code !== 0) break;
      const extension = await compile(module, ["-application-extension", ...sources]);
      result = { ...extension, stderr: `${result.stderr}${extension.stderr}` };
    }
    return result;
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
