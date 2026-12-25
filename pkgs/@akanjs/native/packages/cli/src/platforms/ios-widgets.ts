// The widget extension is signed before the app: the app's signature seals the nested bundle as it is then.

import { copyFileSync, cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { execOrThrow } from "../lib/exec.ts";
import { sha } from "../lib/fingerprint.ts";
import {
  chooseSigning,
  localProfiles,
  type ProfileKind,
  type ProvisioningProfile,
  readProfile,
} from "../lib/iossigning.ts";
import { CliError, dim, log } from "../lib/log.ts";
import type { NativePlugin } from "../lib/native-plugins.ts";
import { languagePlist } from "../lib/nativeconfig.ts";
import { type PlistValue, toPlist } from "../lib/plist.ts";
import { type BuildContext, iosAppId, nativeAppName, SigningError } from "../lib/prepare.ts";
import { privacyManifest } from "../lib/privacy.ts";
import type { IosManifest, ResolvedConfig } from "../lib/project.ts";
import { PACKAGE_ROOT } from "../lib/root.ts";
import type { SigningIdentity } from "../lib/signing.ts";
import { stripSwift } from "../lib/symbols.ts";
import {
  appWidgetInfoPlist,
  swiftWidgetBundle,
  WIDGET_EXTENSION,
  widgetAppGroup,
  widgetExtensionId,
  widgetExtensionInfoPlist,
  widgetGroupEntitlements,
} from "../lib/widgets.ts";

const WIDGETS_SRC = join(PACKAGE_ROOT, "native", "ios", "Widgets");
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
const GROUPS = "com.apple.security.application-groups";

export function appIosEntitlements(config: ResolvedConfig, appId: string): Record<string, PlistValue> | undefined {
  const own = config.native?.ios?.entitlements as Record<string, PlistValue> | undefined;
  if (!config.widgets) return own;
  const group = widgetAppGroup(config.widgets, appId);
  const listed = Array.isArray(own?.[GROUPS]) ? (own[GROUPS] as PlistValue[]) : [];
  return { ...own, [GROUPS]: [...new Set([...listed, group])] };
}

export const appWidgetEntries = (config: ResolvedConfig, appId: string): Record<string, PlistValue> =>
  config.widgets ? appWidgetInfoPlist(config.widgets, appId) : {};

const extensionSources = () => [...new Bun.Glob("*.swift").scanSync({ cwd: WIDGETS_SRC, absolute: true })].sort();

/** The extension's sources with a bundle of one of each thing it can hold, for a compile that builds no app. */
export function widgetCheckSources(dir: string): string[] {
  const generated = join(dir, "AkanNativeGeneratedWidgets.swift");
  const control = { name: "Control", symbol: "lightbulb" };
  writeFileSync(
    generated,
    swiftWidgetBundle({
      kinds: [{ id: "kind", name: "Kind", description: "Kind" }],
      liveActivities: { kinds: ["activity"] },
      controls: [
        { ...control, id: "button" },
        { ...control, id: "toggle", toggle: true },
        { ...control, id: "link", url: "app://link" },
      ],
    }),
  );
  return [...extensionSources(), generated];
}

export interface WidgetExtensionInput {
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
  /** Where a release keeps its debug symbols. */
  symbols: string | null;
}

export async function embedWidgetExtension(input: WidgetExtensionInput): Promise<string | null> {
  const { ctx, appPath, device } = input;
  const { config } = ctx.project;
  const widgets = config.widgets;
  if (!widgets) return null;
  const pluginIds = new Set(input.plugins.map((p) => p.plugin.manifest.id));
  if ((widgets.kinds?.length || widgets.controls?.length) && !pluginIds.has("widget"))
    throw new CliError('widgets.kinds and widgets.controls need the widget plugin: add "widget" to plugins');
  if (widgets.liveActivities && !pluginIds.has("live-activity"))
    throw new CliError('widgets.liveActivities needs the live-activity plugin: add "live-activity" to plugins');
  const appId = iosAppId(ctx);
  const gen = join(input.gen, "widget-extension");
  const obj = join(input.obj, "widget-extension");
  mkdirSync(gen, { recursive: true });
  mkdirSync(obj, { recursive: true });
  const generated = join(gen, "AkanNativeGeneratedWidgets.swift");
  writeFileSync(generated, swiftWidgetBundle(widgets));
  const entitlements = join(gen, "Entitlements.plist");
  writeFileSync(
    entitlements,
    toPlist({
      "application-identifier": widgetExtensionId(appId),
      ...widgetGroupEntitlements(widgetAppGroup(widgets, appId)),
    }),
  );
  const sources = [...extensionSources(), generated];
  const protocols = join(gen, "const_extract_protocols.json");
  writeFileSync(protocols, JSON.stringify(INTENT_PROTOCOLS));
  const constValues = join(obj, `${WIDGET_EXTENSION.module}.swiftconstvalues`);
  const flags = [
    "-target",
    input.target,
    "-sdk",
    input.sdk,
    "-swift-version",
    "6",
    "-parse-as-library",
    "-application-extension",
    "-module-name",
    WIDGET_EXTENSION.module,
    "-g",
    ctx.dev ? "-Onone" : "-Osize",
    "-whole-module-optimization",
    "-emit-const-values-path",
    constValues,
    "-Xfrontend",
    "-const-gather-protocols-file",
    "-Xfrontend",
    protocols,
    //? Xcode's LD_ENTRY_POINT for app extensions: from Swift's own main the process exits as soon as it starts.
    "-Xlinker",
    "-e",
    "-Xlinker",
    "_NSExtensionMain",
    ...(device
      ? []
      : ["-Xlinker", "-sectcreate", "-Xlinker", "__TEXT", "-Xlinker", "__entitlements", "-Xlinker", entitlements]),
  ];
  const exe = join(obj, WIDGET_EXTENSION.module);
  const fingerprint = sha([...flags, readFileSync(entitlements), ...sources.flatMap((s) => [s, readFileSync(s)])]);
  const stamp = join(obj, "swift.sha256");
  if (!existsSync(exe) || !existsSync(stamp) || readFileSync(stamp, "utf8") !== fingerprint) {
    log.step(
      `swiftc: widget extension, ${widgets.kinds?.length ?? 0} widget kind(s)${widgets.liveActivities ? " and Live Activities" : ""}`,
    );
    await execOrThrow(["xcrun", "-sdk", input.platformName, "swiftc", ...flags, ...sources, "-o", exe], {
      echo: false,
      cwd: obj,
    });
    if (!ctx.dev) await stripSwift(exe);
    writeFileSync(stamp, fingerprint);
  } else log.info(dim("widget extension: unchanged, reusing the executable"));

  const appex = join(appPath, "PlugIns", `${WIDGET_EXTENSION.name}.appex`);
  rmSync(appex, { recursive: true, force: true });
  mkdirSync(appex, { recursive: true });
  copyFileSync(exe, join(appex, WIDGET_EXTENSION.module));
  if (input.symbols)
    cpSync(`${exe}.dSYM`, join(input.symbols, `${WIDGET_EXTENSION.name}.appex.dSYM`), { recursive: true });
  const buildEnvironment = Object.fromEntries(
    Object.entries(input.appInfo).filter(([k, v]) => /^(DT|BuildMachineOSBuild)/.test(k) && typeof v === "string"),
  ) as Record<string, string>;
  writeFileSync(
    join(appex, "Info.plist"),
    toPlist(
      widgetExtensionInfoPlist({
        appId,
        displayName: nativeAppName(ctx, "ios"),
        version: config.app.version,
        build: String(config.app.build),
        languages: languagePlist(config.app.locales, config.native?.ios?.infoPlist),
        minimumOs: String(input.appInfo.MinimumOSVersion),
        device,
        buildEnvironment,
        widgets,
      }),
    ),
  );
  await intentsMetadata({ ...input, appex, gen, sources, constValues });
  writeFileSync(
    join(appex, "PrivacyInfo.xcprivacy"),
    toPlist(privacyManifest([{ who: "the widget extension", apis: { UserDefaults: ["1C8F.1"] } }])),
  );
  for (const [name, path] of Object.entries(widgets.images ?? {})) {
    const source = resolve(ctx.project.appDir, path);
    if (!existsSync(source)) throw new CliError(`widgets.images.${name}: ${source} not found`);
    copyFileSync(source, join(appex, `${name}.png`));
  }
  if (!device)
    await execOrThrow(["/usr/bin/codesign", "--force", "--sign", "-", "--timestamp=none", appex], { echo: false });
  return appex;
}

//? Without Metadata.appintents in the extension the system cannot run a button's or a control's intent: Xcode
//? writes it with this tool from the compiler's constant values, and so does this build.
async function intentsMetadata(
  input: WidgetExtensionInput & { appex: string; sources: string[]; constValues: string },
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
      WIDGET_EXTENSION.module,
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
      join(input.appex, WIDGET_EXTENSION.module),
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

export interface WidgetSigningInput {
  ctx: BuildContext;
  appex: string;
  gen: string;
  identity: SigningIdentity;
  /** The app's profile: the extension's must be of the same team and kind. */
  appProfile: ProvisioningProfile;
  kinds: ProfileKind[];
  release: boolean;
  profilePath?: string;
}

export async function signWidgetExtension(input: WidgetSigningInput): Promise<ProvisioningProfile> {
  const { ctx, identity, appProfile } = input;
  const widgets = ctx.project.config.widgets;
  if (!widgets) throw new CliError("signWidgetExtension without widgets");
  const appId = iosAppId(ctx);
  const bundleId = widgetExtensionId(appId);
  if (input.profilePath && !existsSync(input.profilePath))
    throw new SigningError(`widget extension provisioning profile ${input.profilePath} not found`);
  const entitlementsFor = (profile: ProvisioningProfile): Record<string, PlistValue> => ({
    "application-identifier": `${profile.teamId}.${bundleId}`,
    "com.apple.developer.team-identifier": profile.teamId,
    "get-task-allow": profile.kind === "development",
    ...(profile.entitlements["beta-reports-active"] === true ? { "beta-reports-active": true } : {}),
    ...widgetGroupEntitlements(widgetAppGroup(widgets, appId)),
  });
  const { profile } = chooseSigning(
    [identity],
    input.profilePath ? [await readProfile(input.profilePath)] : await localProfiles(),
    {
      bundleId,
      kinds: input.kinds,
      identityKind: input.release ? "distribution" : "development",
      teamId: appProfile.teamId,
      identity: identity.hash,
      ...(ctx.ios?.target?.udid ? { device: ctx.ios.target } : {}),
      entitlementsFor,
    },
  );
  const entitlements = join(input.gen, "Entitlements.widgets.device.plist");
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
  log.info(dim(`widget extension signed with profile "${profile.name}" (${profile.kind}, ${profile.uuid})`));
  return profile;
}
