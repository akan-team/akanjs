import type { PlistValue } from "./plist.ts";

/** One extension in an iOS app's PlugIns: what the build compiles, writes beside it and signs before the app. */
export interface IosExtension {
  /** In messages and the build folder: `widget` is the "widget extension". */
  id: string;
  /** The bundle in PlugIns, without `.appex`, and the executable in it. */
  name: string;
  /** The Swift module. */
  module: string;
  /** Its bundle id is the app's with this behind it. */
  suffix: string;
  /** What the log says is being compiled. */
  summary: string;
  /** Absolute paths. */
  sources: string[];
  /** The Swift the build writes for this app, by file name. */
  generated: Record<string, string>;
  /** Linked beside those its Swift imports. */
  frameworks?: string[];
  /** `NSExtension` and what its own code reads; the build sets the rest. */
  infoPlist: Record<string, PlistValue>;
  /** What it asks for beside its identifier. */
  entitlements: Record<string, PlistValue>;
  /** Required Reason APIs, as a plugin's manifest lists them. */
  privacyApis: Record<string, string[]>;
  /** Files copied into the bundle, by their name there. */
  resources: Record<string, string>;
  /** Its Swift declares App Intents, which the system finds only through metadata written into the bundle. */
  appIntents: boolean;
  /** The signing setting that names its profile alone; the others' are found by their bundle id. */
  profileSetting?: { key: "widgetsProvisioningProfile"; env: string };
  /** What a build without it lacks. An app that did not ask for it is built without, when no profile fits. */
  without?: string;
}

export const extensionBundleId = (appId: string, extension: IosExtension) => `${appId}.${extension.suffix}`;

interface ExtensionOf {
  appId: string;
  displayName: string;
  version: string;
  build: string;
  languages: Record<string, PlistValue>;
  minimumOs: string;
}

export interface ExtensionPlistInput extends ExtensionOf {
  device: boolean;
  buildEnvironment: Record<string, string>;
}

//? App Store Connect refuses an extension whose versions differ from the app's.
const bundleOf = (input: ExtensionOf, extension: IosExtension): Record<string, PlistValue> => ({
  ...input.languages,
  //? App Store Connect refuses an extension whose executable is not named as its bundle (90362).
  CFBundleExecutable: extension.name,
  CFBundleIdentifier: extensionBundleId(input.appId, extension),
  CFBundleName: extension.module,
  CFBundleDisplayName: input.displayName,
  CFBundleInfoDictionaryVersion: "6.0",
  CFBundlePackageType: "XPC!",
  CFBundleShortVersionString: input.version,
  CFBundleVersion: input.build,
});

export const macosExtensionInfoPlist = (input: ExtensionOf, extension: IosExtension): Record<string, PlistValue> => ({
  ...bundleOf(input, extension),
  CFBundleSupportedPlatforms: ["MacOSX"],
  LSMinimumSystemVersion: input.minimumOs,
  ...extension.infoPlist,
});

export function extensionInfoPlist(input: ExtensionPlistInput, extension: IosExtension): Record<string, PlistValue> {
  return {
    ...bundleOf(input, extension),
    CFBundleSupportedPlatforms: [input.device ? "iPhoneOS" : "iPhoneSimulator"],
    DTPlatformName: input.device ? "iphoneos" : "iphonesimulator",
    ...input.buildEnvironment,
    MinimumOSVersion: input.minimumOs,
    UIDeviceFamily: [1, 2],
    //? App Store Connect asks it of an extension of arm64 alone, as of the app (90502).
    ...(input.device ? { UIRequiredDeviceCapabilities: ["arm64"] } : {}),
    ...extension.infoPlist,
  };
}

export interface ExtensionTarget {
  /** For swiftc, such as `arm64-apple-ios18.4`. */
  target: string;
  sdk: string;
  dev: boolean;
}

/** What swiftc takes for every extension, beside its sources. */
export const extensionFlags = (extension: IosExtension, { target, sdk, dev }: ExtensionTarget): string[] => [
  "-target",
  target,
  "-sdk",
  sdk,
  "-swift-version",
  "6",
  "-parse-as-library",
  "-application-extension",
  "-module-name",
  extension.module,
  "-g",
  dev ? "-Onone" : "-Osize",
  "-whole-module-optimization",
  ...(extension.frameworks ?? []).flatMap((name) => ["-framework", name]),
  //? Xcode's LD_ENTRY_POINT for app extensions: from Swift's own main the process exits as soon as it starts.
  "-Xlinker",
  "-e",
  "-Xlinker",
  "_NSExtensionMain",
];

const CAPABILITIES: Record<string, string> = {
  "aps-environment": "Push Notifications",
  "com.apple.developer.associated-domains": "Associated Domains",
  "com.apple.developer.healthkit": "HealthKit",
  "com.apple.developer.nfc.readersession.formats": "NFC Tag Reading",
  "com.apple.developer.usernotifications.communication": "Communication Notifications",
  "com.apple.security.application-groups": "App Groups",
};
//? Every App ID has these without a capability.
const FREE_ENTITLEMENTS = [
  "application-identifier",
  "com.apple.developer.team-identifier",
  "get-task-allow",
  "keychain-access-groups",
];

/** An App ID the developer site must have, with the capabilities these entitlements need. */
export function neededAppId(bundleId: string, entitlements: Record<string, PlistValue>): string {
  const capabilities = Object.entries(entitlements)
    .filter(([key]) => !FREE_ENTITLEMENTS.includes(key))
    .map(([key, value]) => {
      const name = CAPABILITIES[key] ?? key;
      return key === "com.apple.security.application-groups" && Array.isArray(value)
        ? `${name} (${value.join(", ")})`
        : name;
    });
  return `needs the App ID ${bundleId}${capabilities.length ? ` with ${capabilities.join(", ")}` : ""}`;
}
