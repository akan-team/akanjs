const MANIFEST_KEYS: Record<string, readonly string[]> = {
  "": [
    "$schema",
    "description",
    "id",
    "apiVersion",
    "methods",
    "events",
    "coalesce",
    "codegen",
    "web",
    "desktop",
    "macos",
    "ios",
    "android",
    "defaultPermissions",
    "permissionSets",
    "scope",
    "defaultScope",
    "dependencies",
  ],
  ios: [
    "methods",
    "events",
    "unsupported",
    "web",
    "sources",
    "class",
    "frameworks",
    "swiftPackages",
    "xcframeworks",
    "infoPlist",
    "privacyApis",
    "entitlements",
  ],
  android: [
    "methods",
    "events",
    "unsupported",
    "web",
    "sources",
    "class",
    "permissions",
    "applicationXml",
    "manifestXml",
    "proguard",
    "maven",
    "mavenRepositories",
    "minSdk",
    "launched",
    "res",
  ],
  desktop: ["methods", "events", "web", "module", "unsupported"],
  macos: ["infoPlist"],
};

/** Keys akan-native does not know, at the top and in the platform entries ("ios.bogus"). A typo would otherwise do nothing. */
export function unknownManifestKeys(manifest: object): string[] {
  const out: string[] = [];
  for (const key of Object.keys(manifest)) if (!MANIFEST_KEYS[""]!.includes(key)) out.push(key);
  for (const platform of ["ios", "android", "desktop", "macos"]) {
    const entry = (manifest as Record<string, unknown>)[platform];
    if (!entry || typeof entry !== "object") continue;
    for (const key of Object.keys(entry)) if (!MANIFEST_KEYS[platform]!.includes(key)) out.push(`${platform}.${key}`);
  }
  return out;
}
