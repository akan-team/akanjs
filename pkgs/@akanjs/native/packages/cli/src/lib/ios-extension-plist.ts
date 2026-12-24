import type { PlistValue } from "./plist.ts";

export interface ExtensionPlistInput {
  displayName: string;
  version: string;
  build: string;
  minimumOs: string;
  device: boolean;
  buildEnvironment: Record<string, string>;
}

//? App Store Connect refuses an extension whose versions differ from the app's.
export function extensionInfoPlist(
  input: ExtensionPlistInput,
  extension: { module: string; bundleId: string },
): Record<string, PlistValue> {
  return {
    CFBundleDevelopmentRegion: "en",
    CFBundleExecutable: extension.module,
    CFBundleIdentifier: extension.bundleId,
    CFBundleName: extension.module,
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
  };
}
