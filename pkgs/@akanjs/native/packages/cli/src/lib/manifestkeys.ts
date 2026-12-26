import { DESKTOP_OSES } from "../../../core/src/boot.ts";
import { isPerOs } from "./desktopentry.ts";

const MANIFEST_KEYS: Record<string, readonly string[]> = {
  "": [
    "$schema",
    "description",
    "id",
    "apiVersion",
    "methods",
    "optional",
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
    "windowless",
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
    "extensions",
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
    "pageScript",
  ],
  desktop: ["methods", "events", "web", "module", "unsupported"],
  macos: ["infoPlist"],
};

/** Keys akan-native does not know, at the top and in the platform entries ("ios.bogus"). A typo would otherwise do nothing. */
export function unknownManifestKeys(manifest: object): string[] {
  const out: string[] = [];
  for (const key of Object.keys(manifest)) if (!MANIFEST_KEYS[""]!.includes(key)) out.push(key);
  const check = (entry: unknown, keys: readonly string[], at: string) => {
    if (!entry || typeof entry !== "object") return;
    for (const key of Object.keys(entry)) if (!keys.includes(key)) out.push(`${at}.${key}`);
  };
  for (const platform of ["ios", "android", "desktop", "macos"]) {
    const entry = (manifest as Record<string, unknown>)[platform];
    const keys = MANIFEST_KEYS[platform]!;
    if (platform !== "desktop" || !isPerOs(entry)) check(entry, keys, platform);
    else {
      check(entry, DESKTOP_OSES, "desktop");
      for (const os of DESKTOP_OSES) check(entry[os], keys, `desktop.${os}`);
    }
  }
  return out;
}
