import type { PlistValue } from "./plist.ts";
import { privacyApiProblems } from "./privacy.ts";
import type { IosManifest, ResolvedPlugin } from "./project.ts";
import { iosOf, type SwiftNeeds, swiftProblems } from "./swift-needs.ts";

/** An iOS extension in Swift that a plugin puts into the app's PlugIns. It has no page and no bridge. */
export interface ExtensionNeed {
  /** Its bundle there: `Preview` for `Preview.appex`. */
  name: string;
  /** Its bundle id is the app's with this behind it. */
  suffix: string;
  /** What it extends, in Apple's name for it, e.g. `com.apple.quicklook.preview`. */
  point: string;
  /** The Swift class iOS starts. */
  principalClass: string;
  /** Swift files, relative to the plugin folder. Globs allowed. */
  sources: string[];
  frameworks?: string[];
  /** It shares files with the app: both get the app's App Group, whose name their Info.plist holds as AkanNativeAppGroup. */
  appGroup?: boolean;
  /** Joined with what the build writes, e.g. `{ "NSExtension": { "NSExtensionAttributes": … } }`. */
  infoPlist?: Record<string, PlistValue>;
  entitlements?: Record<string, PlistValue>;
  /** Required Reason APIs its code calls, as in the plugin's own `privacyApis`. */
  privacyApis?: Record<string, string[]>;
  /** Files and folders of the plugin by their place in the bundle, e.g. `{ "ko.lproj": "ios/preview/ko.lproj" }`. */
  resources?: Record<string, string>;
}

/** @internal What a plugin's `ios` entry brings beside its class. */
export interface IosNeeds extends SwiftNeeds {
  extensions?: ExtensionNeed[];
}

const KEYS = [
  "name",
  "suffix",
  "point",
  "principalClass",
  "sources",
  "frameworks",
  "appGroup",
  "infoPlist",
  "entitlements",
  "privacyApis",
  "resources",
];

//? What App Store Connect compares with the app, or the build knows alone.
const OWNED_INFO = [
  "CFBundleExecutable",
  "CFBundleIdentifier",
  "CFBundleName",
  "CFBundleInfoDictionaryVersion",
  "CFBundlePackageType",
  "CFBundleShortVersionString",
  "CFBundleVersion",
  "CFBundleSupportedPlatforms",
  "DTPlatformName",
  "MinimumOSVersion",
  "AkanNativeAppGroup",
];
const OWNED_ENTITLEMENTS = [
  "application-identifier",
  "com.apple.developer.team-identifier",
  "get-task-allow",
  "beta-reports-active",
];
const OWNED_FILES = ["Info.plist", "PrivacyInfo.xcprivacy", "embedded.mobileprovision", "_CodeSignature"];

const isDict = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === "object" && !Array.isArray(value);
const isTexts = (value: unknown): value is string[] =>
  Array.isArray(value) && value.every((text) => typeof text === "string" && text);

function namingProblems({ name, suffix, point, principalClass }: Record<string, unknown>): string[] {
  const texts: [string, unknown, RegExp, string][] = [
    ["name", name, /^[A-Za-z][A-Za-z0-9]*$/, 'letters and digits, such as "Preview"'],
    //? App Store Connect refuses an extension whose bundle id has more than one part behind the app's (ITMS-90347).
    ["suffix", suffix, /^[A-Za-z][A-Za-z0-9-]*$/, 'letters, digits and "-", such as "preview"'],
    ["point", point, /^[A-Za-z][\w-]*(\.[\w-]+)+$/, 'an extension point, such as "com.apple.quicklook.preview"'],
    ["principalClass", principalClass, /^[A-Za-z_]\w*$/, "the Swift class iOS starts"],
  ];
  return texts.flatMap(([key, value, pattern, what]) =>
    typeof value === "string" && pattern.test(value) ? [] : `${key} must be ${what} (got ${JSON.stringify(value)})`,
  );
}

function plistProblems(infoPlist: unknown, entitlements: unknown): string[] {
  const taken = (what: string, values: unknown, owned: string[]) => {
    if (values === undefined) return [];
    if (!isDict(values)) return [`${what} must be an object of plist values`];
    return Object.keys(values).flatMap((key) => (owned.includes(key) ? `${what}.${key} is set by the build` : []));
  };
  const problems = [
    ...taken("infoPlist", infoPlist, OWNED_INFO),
    ...taken("entitlements", entitlements, OWNED_ENTITLEMENTS),
  ];
  const { NSExtension: own, EXAppExtensionAttributes: newer } = isDict(infoPlist) ? infoPlist : {};
  if (isDict(own) && own.NSExtensionMainStoryboard !== undefined)
    problems.push("a storyboard is not compiled: build the view in principalClass");
  if (newer !== undefined) problems.push("ExtensionKit's kinds (EXAppExtensionAttributes) are not built");
  return problems;
}

function resourceProblems(resources: unknown): string[] {
  if (resources === undefined) return [];
  if (!isDict(resources)) return ["resources must map a place in the bundle to a file or folder of the plugin"];
  return Object.entries(resources).flatMap(([place, file]) => {
    const parts = place.split("/");
    if (parts.some((part) => !part || part === "." || part === ".."))
      return `resources: ${JSON.stringify(place)} must be a relative path without "." and ".."`;
    if (OWNED_FILES.includes(parts[0] ?? "")) return `resources: ${place} is written by the build`;
    return typeof file === "string" && file ? [] : `resources: ${place} needs the path it comes from`;
  });
}

function extensionProblems(extension: unknown): string[] {
  if (!isDict(extension)) return ["must be an object"];
  const { sources, frameworks = [], appGroup = false, infoPlist, entitlements, privacyApis, resources } = extension;
  const unknown = Object.keys(extension).filter((key) => !KEYS.includes(key));
  if (extension.point === "com.apple.widgetkit-extension")
    return ["a widget has no principal class: list it in the app's widgets"];
  return [
    ...(unknown.length ? [`unknown keys ${unknown.join(", ")}`] : []),
    ...namingProblems(extension),
    ...(isTexts(sources) && sources.length ? [] : ["sources must list its Swift files"]),
    ...(isTexts(frameworks) && frameworks.every((name) => /^\w+$/.test(name))
      ? []
      : ['frameworks must be a list of names, such as "QuickLook"']),
    ...(typeof appGroup === "boolean" ? [] : ["appGroup must be true or false"]),
    ...plistProblems(infoPlist, entitlements),
    ...privacyApiProblems({ who: "privacyApis", apis: privacyApis as ExtensionNeed["privacyApis"] }),
    ...resourceProblems(resources),
  ];
}

/** What is wrong with a plugin's `ios`: its class, its libraries, and the extensions, which it may bring alone. */
export function iosEntryProblems(entry: IosManifest): string[] {
  const { sources, class: className, extensions } = entry;
  const isWhole = className === undefined ? sources === undefined && extensions !== undefined : sources !== undefined;
  const problems = [
    ...(isWhole ? [] : ["ios needs both sources and class, or extensions alone"]),
    ...swiftProblems(entry),
  ];
  if (extensions === undefined) return problems;
  if (!Array.isArray(extensions)) return [...problems, "ios.extensions must be a list"];
  return [
    ...problems,
    ...extensions.flatMap((extension: unknown, index) => {
      const name = isDict(extension) && typeof extension.name === "string" ? extension.name : index;
      return extensionProblems(extension).map((problem) => `ios.extensions ${name}: ${problem}`);
    }),
  ];
}

export const extensionsOf = (plugin: ResolvedPlugin) => iosOf(plugin).extensions ?? [];
