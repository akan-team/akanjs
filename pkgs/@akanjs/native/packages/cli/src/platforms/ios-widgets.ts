import { copyFileSync, existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { execOrThrow } from "../lib/exec.ts";
import { CliError } from "../lib/log.ts";
import { type PlistValue, toPlist } from "../lib/plist.ts";
import { iosAppId } from "../lib/prepare.ts";
import { privacyManifest } from "../lib/privacy.ts";
import type { ResolvedConfig } from "../lib/project.ts";
import { PACKAGE_ROOT } from "../lib/root.ts";
import {
  appWidgetInfoPlist,
  swiftWidgetBundle,
  WIDGET_EXTENSION,
  widgetAppGroup,
  widgetExtensionId,
  widgetExtensionInfoPlist,
  widgetGroupEntitlements,
} from "../lib/widgets.ts";
import {
  compileExtension,
  type EmbeddedExtension,
  type ExtensionInput,
  extensionPlistInput,
  type IosExtension,
  signForSimulator,
} from "./ios-extension.ts";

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

export async function embedWidgetExtension(input: ExtensionInput): Promise<EmbeddedExtension | null> {
  const { ctx, device } = input;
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
  const profilePath = ctx.ios?.signing?.widgetsProvisioningProfile;
  const extension: IosExtension = {
    ...WIDGET_EXTENSION,
    bundleId: widgetExtensionId(appId),
    label: "widget extension",
    entitlements: widgetGroupEntitlements(widgetAppGroup(widgets, appId)),
    ...(profilePath ? { profilePath } : {}),
  };
  const sources = [...[...new Bun.Glob("*.swift").scanSync({ cwd: WIDGETS_SRC, absolute: true })].sort(), generated];
  const protocols = join(gen, "const_extract_protocols.json");
  writeFileSync(protocols, JSON.stringify(INTENT_PROTOCOLS));
  const constValues = join(obj, `${WIDGET_EXTENSION.module}.swiftconstvalues`);
  const appex = await compileExtension({
    input,
    extension,
    gen,
    obj,
    sources,
    flags: [
      "-emit-const-values-path",
      constValues,
      "-Xfrontend",
      "-const-gather-protocols-file",
      "-Xfrontend",
      protocols,
    ],
    step: `widget extension, ${widgets.kinds?.length ?? 0} widget kind(s)${widgets.liveActivities ? " and Live Activities" : ""}`,
  });
  writeFileSync(
    join(appex, "Info.plist"),
    toPlist(widgetExtensionInfoPlist({ ...extensionPlistInput(input), appId, widgets })),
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
  if (!device) await signForSimulator(appex);
  return { extension, appex };
}

//? Without Metadata.appintents in the extension the system cannot run a button's or a control's intent: Xcode
//? writes it with this tool from the compiler's constant values, and so does this build.
async function intentsMetadata(input: ExtensionInput & { appex: string; sources: string[]; constValues: string }) {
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
