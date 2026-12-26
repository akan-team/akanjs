// The provisioning profile of a Mac app (config desktop.provisioningProfile): macOS ends an app that claims a
// restricted entitlement unless a profile in its bundle allows it to this signer.
// https://developer.apple.com/documentation/technotes/tn3125-inside-code-signing-provisioning-profiles

import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { entitlementProblems, profileCovers, type ProvisioningProfile, readProfile } from "./iossigning.ts";
import { dim, log } from "./log.ts";
import type { ResolvedMacosIdentity } from "./macossigning.ts";
import type { PlistValue } from "./plist.ts";
import { SigningError } from "./prepare.ts";

const APP_ID = "com.apple.application-identifier";
const TEAM_ID = "com.apple.developer.team-identifier";
const SOON_DAYS = 90;

/** `kind` is how iOS tells its profiles apart. */
export type MacosProfile = Omit<ProvisioningProfile, "kind">;

/** macOS 26 ends a program that claims any of these without a profile, one it does not know too; the app id it lets pass. */
const isRestricted = (key: string) => key !== APP_ID && !key.startsWith("com.apple.security.");

export async function readMacosProfile(path: string): Promise<MacosProfile> {
  if (!existsSync(path)) throw new SigningError(`desktop.provisioningProfile: ${path} not found`);
  const profile = await readProfile(path).catch(() => {
    throw new SigningError(`desktop.provisioningProfile: ${path} is not a provisioning profile`);
  });
  const appId = profile.entitlements[APP_ID];
  if (typeof appId !== "string")
    throw new SigningError(
      `desktop.provisioningProfile: "${profile.name}" is not for macOS: make one for a Mac app (Developer ID or macOS App Development)`,
    );
  return { ...profile, appId };
}

const day = (date: Date) => date.toISOString().slice(0, 10);

/**
 * The entitlements of its own that an app signed by `identity` may claim. A signature Apple issued takes `profile` and
 * says with it who the app is, which also makes the app id its keychain group. Any other leaves out what needs one.
 */
export function claimedEntitlements(
  own: Record<string, PlistValue>,
  profile: MacosProfile | null,
  { bundleId, identity, now = new Date() }: { bundleId: string; identity: ResolvedMacosIdentity; now?: Date },
): Record<string, PlistValue> {
  const restricted = Object.entries(own).filter(([key]) => isRestricted(key));
  if (identity.kind !== "development" && identity.kind !== "distribution")
    return Object.fromEntries(Object.entries(own).filter(([key]) => !isRestricted(key)));
  if (!profile) {
    if (restricted.length)
      throw new SigningError(
        "macOS does not open an app with these entitlements unless it carries a provisioning profile that allows them (desktop.provisioningProfile)",
        restricted.map(([key]) => key),
      );
    return own;
  }
  const problems = [
    ...(profileCovers(profile, bundleId) ? [] : [`it is for ${profile.appId}, not for ${bundleId}`]),
    ...(profile.expires.getTime() > now.getTime() ? [] : [`it expired on ${day(profile.expires)}`]),
    ...(profile.certificates.includes(identity.sign)
      ? []
      : [`it does not include the certificate of "${identity.name}"`]),
    ...entitlementProblems(Object.fromEntries(restricted), profile),
  ];
  if (problems.length)
    throw new SigningError(`the provisioning profile "${profile.name}" does not fit this app`, problems);
  const prefix = profile.appId.slice(0, profile.appId.indexOf("."));
  return { ...own, [APP_ID]: `${prefix}.${bundleId}`, [TEAM_ID]: profile.teamId };
}

/** Puts the profile where macOS looks for it. Its bytes alone: a downloaded file carries a quarantine mark. */
export function embedProfile(contents: string, profile: MacosProfile, now = new Date()): void {
  writeFileSync(join(contents, "embedded.provisionprofile"), readFileSync(profile.path));
  log.info(dim(`provisioning profile "${profile.name}" (team ${profile.teamId}, until ${day(profile.expires)})`));
  if (profile.expires.getTime() - now.getTime() < SOON_DAYS * 86_400_000)
    log.warn(
      `the provisioning profile "${profile.name}" expires on ${day(profile.expires)}: installed copies stop opening then`,
    );
}
