import type { WidgetKindConfig, WidgetsConfig } from "../config.ts";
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

export function widgetConfigProblems(widgets: WidgetsConfig | undefined): string[] {
  if (widgets === undefined) return [];
  if (!widgets || typeof widgets !== "object" || !Array.isArray(widgets.kinds))
    return ["widgets.kinds must be a list of kinds"];
  const problems: string[] = [];
  if (!widgets.kinds.length || widgets.kinds.length > MAX_WIDGET_KINDS)
    problems.push(`widgets.kinds must have 1 to ${MAX_WIDGET_KINDS} kinds (got ${widgets.kinds.length})`);
  const seen = new Set<string>();
  widgets.kinds.forEach((kind, i) => {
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
  AkanNativeWidgetKinds: widgets.kinds.map((k) => k.id),
});

export interface WidgetExtensionPlistInput {
  appId: string;
  displayName: string;
  version: string;
  build: string;
  minimumOs: string;
  device: boolean;
  buildEnvironment: Record<string, string>;
  widgets: WidgetsConfig;
}

//? App Store Connect refuses an extension whose versions differ from the app's.
export function widgetExtensionInfoPlist(input: WidgetExtensionPlistInput): Record<string, PlistValue> {
  return {
    CFBundleDevelopmentRegion: "en",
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
  const structs = widgets.kinds.map((kind, i) => {
    const families = (kind.families ?? DEFAULT_WIDGET_FAMILIES ?? []).map(swiftString).join(", ");
    return [
      `struct AkanNativeWidget${i}: Widget {`,
      "    var body: some WidgetConfiguration {",
      `        akanWidgetConfiguration(kind: ${swiftString(kind.id)}, name: ${swiftString(kind.name)}, description: ${swiftString(kind.description ?? "")}, families: [${families}])`,
      "    }",
      "}",
    ].join("\n");
  });
  return [
    "// Generated by akan-native build from the config's widgets.kinds. Do not edit.",
    "",
    "import SwiftUI",
    "import WidgetKit",
    "",
    ...structs.flatMap((s) => [s, ""]),
    "@main",
    "struct AkanNativeWidgets: WidgetBundle {",
    "    var body: some Widget {",
    ...widgets.kinds.map((_, i) => `        AkanNativeWidget${i}()`),
    "    }",
    "}",
    "",
  ].join("\n");
}
