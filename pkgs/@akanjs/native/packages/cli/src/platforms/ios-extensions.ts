// An extension is signed before the app: the app's signature seals the nested bundle as it is then.

import { copyFileSync, cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { appGroupOf } from "../lib/app-group.ts";
import { execOrThrow } from "../lib/exec.ts";
import { sha } from "../lib/fingerprint.ts";
import { extensionBundleId, extensionFlags, extensionInfoPlist, type IosExtension } from "../lib/ios-extension.ts";
import { chooseSigning, type ProvisioningProfile, type SigningQuery } from "../lib/iossigning.ts";
import { CliError, dim, log } from "../lib/log.ts";
import { type NativePlugin, withXcodeNames } from "../lib/native-plugins.ts";
import { languagePlist } from "../lib/nativeconfig.ts";
import { hasNotificationExtension, notificationExtension } from "../lib/notification-extension.ts";
import { type PlistValue, toPlist } from "../lib/plist.ts";
import { pluginExtensions, withoutClashes } from "../lib/plugin-extensions.ts";
import { type BuildContext, iosAppId, nativeAppName, SigningError } from "../lib/prepare.ts";
import { privacyManifest } from "../lib/privacy.ts";
import type { IosManifest } from "../lib/project.ts";
import { shareExtension } from "../lib/share-extension.ts";
import type { SigningIdentity } from "../lib/signing.ts";
import { stripSwift } from "../lib/symbols.ts";
import { widgetExtension } from "../lib/widget-extension.ts";
import { constValueFlags, intentsMetadata } from "./ios-intents.ts";

/** The extensions this app's settings and plugins ask for. */
export function iosExtensions(ctx: BuildContext, plugins: NativePlugin<IosManifest>[]): IosExtension[] {
  const { config, appDir } = ctx.project;
  const pluginIds = new Set(plugins.map((p) => p.plugin.manifest.id));
  const appGroup = appGroupOf(config, iosAppId(ctx));
  const share = config.incoming?.share;
  if (share && !pluginIds.has("incoming"))
    throw new CliError('incoming.share needs the incoming plugin: add "incoming" to plugins');
  const extensions = [
    ...(config.widgets ? [widgetExtension(config.widgets, { appGroup, appDir, pluginIds })] : []),
    ...(share ? [shareExtension(share, appGroup)] : []),
    ...(hasNotificationExtension(config, pluginIds) ? [notificationExtension(config, pluginIds)] : []),
    ...pluginExtensions(
      plugins.map(({ plugin }) => plugin),
      appGroup,
      config.native?.values ?? {},
    ),
  ];
  return withoutClashes(extensions, { id: config.app.id, debugSuffix: config.ios?.debugAppIdSuffix });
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
  const bundleId = extensionBundleId(iosAppId(ctx), extension);
  writeFileSync(
    entitlements,
    toPlist({ "application-identifier": bundleId, ...withXcodeNames(extension.entitlements, bundleId) }),
  );
  const sources = [...extension.sources, ...generated];
  const constValues = join(obj, `${extension.module}.swiftconstvalues`);
  const flags = [
    ...extensionFlags(extension, { target: build.target, sdk: build.sdk, dev: ctx.dev }),
    ...(extension.appIntents ? constValueFlags(gen, constValues) : []),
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
  copyFileSync(exe, join(path, extension.name));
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
  if (extension.appIntents)
    await intentsMetadata({
      ...build,
      module: extension.module,
      bundle: path,
      executable: extension.name,
      gen,
      sources,
      constValues,
    });
  writeFileSync(
    join(path, "PrivacyInfo.xcprivacy"),
    toPlist(privacyManifest([{ who: `the ${label}`, apis: extension.privacyApis }])),
  );
  for (const [name, source] of Object.entries(extension.resources)) {
    mkdirSync(dirname(join(path, name)), { recursive: true });
    cpSync(source, join(path, name), { recursive: true });
  }
  if (!device)
    await execOrThrow(["/usr/bin/codesign", "--force", "--sign", "-", "--timestamp=none", path], { echo: false });
  return { extension, path };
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

/** Before the app: its signature seals what is in it by then, so an extension without a profile is out of it already. */
export async function signExtensions(
  extensions: EmbeddedExtension[],
  signing: ExtensionSigning,
): Promise<ProvisioningProfile[]> {
  const profiles: ProvisioningProfile[] = [];
  for (const embedded of extensions) {
    const { without } = embedded.extension;
    try {
      profiles.push(await signExtension(embedded, signing));
    } catch (error) {
      if (!without || !(error instanceof SigningError)) throw error;
      rmSync(embedded.path, { recursive: true, force: true });
      const bundleId = extensionBundleId(iosAppId(signing.ctx), embedded.extension);
      log.warn(
        `${without}: ${error.message}\nThe build goes on without ${bundleId}; from 5.0 on it stops here. push.ios.pictures: false says the app wants no pictures.`,
      );
    }
  }
  return profiles;
}

async function signExtension(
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
    ...withXcodeNames(extension.entitlements, bundleId, profile.teamId),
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
