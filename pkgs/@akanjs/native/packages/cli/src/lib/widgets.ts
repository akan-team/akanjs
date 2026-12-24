import type { LiveActivitiesConfig, WidgetControlConfig, WidgetKindConfig, WidgetsConfig } from "../config.ts";
import { languagePlist } from "./nativeconfig.ts";
import type { PlistValue } from "./plist.ts";

export const WIDGET_FAMILIES = ["small", "medium", "large", "circular", "rectangular", "inline"] as const;
export const DEFAULT_WIDGET_FAMILIES: WidgetKindConfig["families"] = [
  "small",
  "medium",
  "circular",
  "rectangular",
  "inline",
];
//? WidgetBundleBuilder takes at most ten widgets in one body.
export const MAX_WIDGET_KINDS = 10;
export const WIDGET_EXTENSION = { name: "Widgets", module: "AkanNativeWidgets" } as const;
const KIND_ID = /^[A-Za-z][A-Za-z0-9_-]{0,63}$/;
const APP_GROUP = /^group\.[A-Za-z0-9-]+(\.[A-Za-z0-9-]+)+$/;

const MAX_ACTIVITY_KINDS = 32;

function kindProblems(kinds: WidgetKindConfig[]): string[] {
  const problems: string[] = [];
  const seen = new Set<string>();
  kinds.forEach((kind, i) => {
    const at = `widgets.kinds[${i}]`;
    if (!kind || typeof kind.id !== "string" || !KIND_ID.test(kind.id))
      problems.push(`${at}.id must be a letter, then letters, digits, "-" or "_" (got ${JSON.stringify(kind?.id)})`);
    else if (seen.has(kind.id)) problems.push(`${at}.id ${kind.id} is declared twice`);
    else seen.add(kind.id);
    if (typeof kind?.name !== "string" || !kind.name.trim()) problems.push(`${at}.name is required`);
    if (kind?.description !== undefined && typeof kind.description !== "string")
      problems.push(`${at}.description must be text`);
    const families = kind?.families;
    if (families !== undefined) {
      if (!Array.isArray(families) || !families.length) problems.push(`${at}.families must be a non-empty list`);
      else
        for (const family of families)
          if (!(WIDGET_FAMILIES as readonly string[]).includes(family))
            problems.push(`${at}.families: ${JSON.stringify(family)} is not one of ${WIDGET_FAMILIES.join(", ")}`);
    }
  });
  return problems;
}

function activityProblems(activities: LiveActivitiesConfig): string[] {
  const at = "widgets.liveActivities";
  if (!activities || typeof activities !== "object" || !Array.isArray(activities.kinds))
    return [`${at}.kinds must be a list of kind ids`];
  const problems: string[] = [];
  if (!activities.kinds.length || activities.kinds.length > MAX_ACTIVITY_KINDS)
    problems.push(`${at}.kinds must have 1 to ${MAX_ACTIVITY_KINDS} kinds (got ${activities.kinds.length})`);
  const seen = new Set<string>();
  activities.kinds.forEach((kind, i) => {
    if (typeof kind !== "string" || !KIND_ID.test(kind))
      problems.push(
        `${at}.kinds[${i}] must be a letter, then letters, digits, "-" or "_" (got ${JSON.stringify(kind)})`,
      );
    else if (seen.has(kind)) problems.push(`${at}.kinds[${i}] ${kind} is declared twice`);
    else seen.add(kind);
  });
  if (activities.frequentUpdates !== undefined && typeof activities.frequentUpdates !== "boolean")
    problems.push(`${at}.frequentUpdates must be true or false`);
  return problems;
}

function controlProblems(controls: WidgetControlConfig[]): string[] {
  if (!Array.isArray(controls)) return ["widgets.controls must be a list of controls"];
  const problems: string[] = [];
  const seen = new Set<string>();
  controls.forEach((control, i) => {
    const at = `widgets.controls[${i}]`;
    if (!control || typeof control.id !== "string" || !KIND_ID.test(control.id))
      problems.push(`${at}.id must be a letter, then letters, digits, "-" or "_" (got ${JSON.stringify(control?.id)})`);
    else if (seen.has(control.id)) problems.push(`${at}.id ${control.id} is declared twice`);
    else seen.add(control.id);
    for (const key of ["name", "symbol"] as const)
      if (typeof control?.[key] !== "string" || !control[key].trim()) problems.push(`${at}.${key} is required`);
    if (control?.toggle !== undefined && typeof control.toggle !== "boolean")
      problems.push(`${at}.toggle must be true or false`);
    if (control?.url !== undefined && (typeof control.url !== "string" || !/^[a-z][a-z0-9+.-]*:/i.test(control.url)))
      problems.push(`${at}.url must be a URL such as "myapp://scan"`);
    if (control?.toggle && control.url !== undefined) problems.push(`${at}: a toggle cannot open a url`);
  });
  return problems;
}

const IMAGE_NAME = /^[A-Za-z0-9_-]+$/;

function imageProblems(images: unknown): string[] {
  if (!images || typeof images !== "object" || Array.isArray(images))
    return ["widgets.images must map a name to a .png path"];
  return Object.entries(images).flatMap(([name, path]) => [
    ...(IMAGE_NAME.test(name) ? [] : [`widgets.images: ${JSON.stringify(name)} takes letters, digits, - and _ only`]),
    ...(typeof path === "string" && path.toLowerCase().endsWith(".png")
      ? []
      : [`widgets.images.${name} must be a path to a .png file (got ${JSON.stringify(path)})`]),
  ]);
}

export function widgetConfigProblems(widgets: WidgetsConfig | undefined): string[] {
  if (widgets === undefined) return [];
  if (!widgets || typeof widgets !== "object") return ["widgets must be an object"];
  const problems: string[] = [];
  if (widgets.kinds !== undefined && !Array.isArray(widgets.kinds))
    problems.push("widgets.kinds must be a list of kinds");
  const kinds = Array.isArray(widgets.kinds) ? widgets.kinds : [];
  const controls = Array.isArray(widgets.controls) ? widgets.controls : [];
  if (!kinds.length && !widgets.liveActivities && !controls.length)
    problems.push("widgets needs kinds, liveActivities or controls: none is declared");
  //? The Live Activity and each control take one of the bundle's ten places.
  const places = kinds.length + (widgets.liveActivities ? 1 : 0) + controls.length;
  if (places > MAX_WIDGET_KINDS)
    problems.push(
      `widgets declares ${places} widgets (kinds, controls and the Live Activity), more than the ${MAX_WIDGET_KINDS} one extension holds`,
    );
  problems.push(...kindProblems(kinds));
  if (widgets.liveActivities !== undefined) problems.push(...activityProblems(widgets.liveActivities));
  if (widgets.controls !== undefined) problems.push(...controlProblems(widgets.controls));
  const kindIds = new Set(kinds.map((kind) => kind?.id));
  for (const control of controls)
    if (kindIds.has(control?.id))
      problems.push(
        `widgets.controls: ${control.id} is also a widget kind, and the page could not tell their taps apart`,
      );
  if (widgets.images !== undefined) problems.push(...imageProblems(widgets.images));
  if (widgets.appGroup !== undefined && (typeof widgets.appGroup !== "string" || !APP_GROUP.test(widgets.appGroup)))
    problems.push(`widgets.appGroup must look like "group.com.example.app" (got ${JSON.stringify(widgets.appGroup)})`);
  return problems;
}

export const widgetExtensionId = (appId: string) => `${appId}.widgets`;

export const widgetAppGroup = (widgets: WidgetsConfig, appId: string) => widgets.appGroup ?? `group.${appId}`;

export const widgetGroupEntitlements = (group: string): Record<string, PlistValue> => ({
  "com.apple.security.application-groups": [group],
});

export const appWidgetInfoPlist = (widgets: WidgetsConfig, appId: string): Record<string, PlistValue> => ({
  AkanNativeAppGroup: widgetAppGroup(widgets, appId),
  AkanNativeWidgetKinds: (widgets.kinds ?? []).map((k) => k.id),
  ...(widgets.controls?.length ? { AkanNativeControls: widgets.controls.map((c) => c.id) } : {}),
  ...(widgets.liveActivities
    ? {
        AkanNativeActivityKinds: widgets.liveActivities.kinds,
        NSSupportsLiveActivities: true,
        ...(widgets.liveActivities.frequentUpdates ? { NSSupportsLiveActivitiesFrequentUpdates: true } : {}),
      }
    : {}),
});

export interface WidgetExtensionPlistInput {
  appId: string;
  displayName: string;
  version: string;
  build: string;
  locales: string[];
  minimumOs: string;
  device: boolean;
  buildEnvironment: Record<string, string>;
  widgets: WidgetsConfig;
}

//? App Store Connect refuses an extension whose versions differ from the app's.
export function widgetExtensionInfoPlist(input: WidgetExtensionPlistInput): Record<string, PlistValue> {
  return {
    ...languagePlist(input.locales),
    CFBundleExecutable: WIDGET_EXTENSION.module,
    CFBundleIdentifier: widgetExtensionId(input.appId),
    CFBundleName: WIDGET_EXTENSION.module,
    CFBundleDisplayName: input.displayName,
    CFBundleInfoDictionaryVersion: "6.0",
    CFBundlePackageType: "XPC!",
    CFBundleShortVersionString: input.version,
    CFBundleVersion: input.build,
    CFBundleSupportedPlatforms: [input.device ? "iPhoneOS" : "iPhoneSimulator"],
    DTPlatformName: input.device ? "iphoneos" : "iphonesimulator",
    ...input.buildEnvironment,
    MinimumOSVersion: input.minimumOs,
    UIDeviceFamily: [1, 2],
    NSExtension: { NSExtensionPointIdentifier: "com.apple.widgetkit-extension" },
    AkanNativeAppGroup: widgetAppGroup(input.widgets, input.appId),
  };
}

/** A Swift string literal (JSON's \u escapes are not Swift's). */
export function swiftString(text: string): string {
  let out = '"';
  for (const ch of text) {
    const code = ch.codePointAt(0) ?? 0;
    if (ch === '"' || ch === "\\") out += `\\${ch}`;
    else if (ch === "\n") out += "\\n";
    else if (ch === "\r") out += "\\r";
    else if (ch === "\t") out += "\\t";
    else if (code < 0x20 || code === 0x7f) out += `\\u{${code.toString(16)}}`;
    else out += ch;
  }
  return `${out}"`;
}

export function swiftWidgetBundle(widgets: WidgetsConfig): string {
  const kinds = widgets.kinds ?? [];
  const structs = kinds.map((kind, i) => {
    const families = (kind.families ?? DEFAULT_WIDGET_FAMILIES ?? []).map(swiftString).join(", ");
    return [
      `struct AkanNativeWidget${i}: Widget {`,
      "    var body: some WidgetConfiguration {",
      `        akanWidgetConfiguration(kind: ${swiftString(kind.id)}, name: ${swiftString(kind.name)}, description: ${swiftString(kind.description ?? "")}, families: [${families}])`,
      "    }",
      "}",
    ].join("\n");
  });
  const controls = (widgets.controls ?? []).map((control, i) => {
    const common = `id: ${swiftString(control.id)}, name: ${swiftString(control.name)}, symbol: ${swiftString(control.symbol)}`;
    const call = control.toggle
      ? `akanControlToggle(${common})`
      : control.url
        ? `akanControlLink(${common}, url: ${swiftString(control.url)})`
        : `akanControlButton(${common})`;
    return [
      `struct AkanNativeControl${i}: ControlWidget {`,
      "    var body: some ControlWidgetConfiguration {",
      `        ${call}`,
      "    }",
      "}",
    ].join("\n");
  });
  return [
    "// Generated by akan-native build from the config's widgets. Do not edit.",
    "",
    "import SwiftUI",
    "import WidgetKit",
    "",
    ...structs.flatMap((s) => [s, ""]),
    ...controls.flatMap((s) => [s, ""]),
    "@main",
    "struct AkanNativeWidgets: WidgetBundle {",
    "    var body: some Widget {",
    ...kinds.map((_, i) => `        AkanNativeWidget${i}()`),
    ...(widgets.liveActivities ? ["        AkanLiveActivityWidget()"] : []),
    ...(widgets.controls ?? []).map((_, i) => `        AkanNativeControl${i}()`),
    "    }",
    "}",
    "",
  ].join("\n");
}
