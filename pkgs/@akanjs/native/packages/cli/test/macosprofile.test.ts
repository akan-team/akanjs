import { afterAll, describe, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { validateConfig } from "../src/api.ts";
import { execOrThrow } from "../src/lib/exec.ts";
import { claimedEntitlements, embedProfile, type MacosProfile, readMacosProfile } from "../src/lib/macosprofile.ts";
import { codesign, type ResolvedMacosIdentity, writeEntitlements } from "../src/lib/macossigning.ts";
import { parsePlist, type PlistValue } from "../src/lib/plist.ts";
import { SigningError } from "../src/lib/prepare.ts";

// A Mac app's provisioning profile (desktop.provisioningProfile): what fits, what the app may claim with it, and
// where it goes. No file here is Apple's, so an app signed with one is looked at and never opened.

const dir = mkdtempSync(join(tmpdir(), "akan-native-macos-profile-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

const now = new Date("2026-12-27T00:00:00Z");
const bundleId = "com.example.app";
const identity: ResolvedMacosIdentity = {
  sign: "A".repeat(40),
  name: "Developer ID Application: Example Co (ABCDE12345)",
  kind: "distribution",
};
const adhoc: ResolvedMacosIdentity = { sign: "-", name: "ad-hoc", kind: "adhoc" };

const profile = (over: Partial<MacosProfile> = {}): MacosProfile => ({
  path: "/p.provisionprofile",
  name: "Example Developer ID",
  uuid: "1111",
  teamId: "ABCDE12345",
  appId: `ABCDE12345.${bundleId}`,
  entitlements: {
    "com.apple.application-identifier": `ABCDE12345.${bundleId}`,
    "com.apple.developer.team-identifier": "ABCDE12345",
    "com.apple.developer.aps-environment": "production",
    "keychain-access-groups": ["ABCDE12345.*"],
  },
  expires: new Date("2044-01-01T00:00:00Z"),
  devices: [],
  certificates: [identity.sign],
  ...over,
});
const claims = (
  own: Record<string, PlistValue>,
  given: MacosProfile | null,
  by: ResolvedMacosIdentity = identity,
): Record<string, PlistValue> => claimedEntitlements(own, given, { bundleId, identity: by, now });

const refusal = (run: () => unknown): string[] => {
  try {
    run();
  } catch (error) {
    if (error instanceof SigningError) return [error.message.split("\n")[0] ?? "", ...error.problems];
    throw error;
  }
  return [];
};

describe("the entitlements an app claims with its profile", () => {
  test("the app says who it is, and keeps its own that the profile allows", () => {
    const own = {
      "com.apple.security.cs.disable-library-validation": true,
      "com.apple.developer.aps-environment": "production",
    };
    expect(claims(own, profile())).toEqual({
      ...own,
      "com.apple.application-identifier": `ABCDE12345.${bundleId}`,
      "com.apple.developer.team-identifier": "ABCDE12345",
    });
  });

  test("a profile for every app of the team fits, and an older App ID keeps its own prefix", () => {
    expect(claims({}, profile({ appId: "OLDPREFIX1.*" }))["com.apple.application-identifier"]).toBe(
      `OLDPREFIX1.${bundleId}`,
    );
  });

  test("a profile that does not fit is refused with every reason at once", () => {
    const wrong = profile({ appId: "ABCDE12345.com.example.other", certificates: [], expires: new Date("2026-01-02") });
    expect(refusal(() => claims({ "com.apple.developer.associated-domains": ["applinks:a.example"] }, wrong))).toEqual([
      'the provisioning profile "Example Developer ID" does not fit this app',
      "it is for ABCDE12345.com.example.other, not for com.example.app",
      "it expired on 2026-01-02",
      'it does not include the certificate of "Developer ID Application: Example Co (ABCDE12345)"',
      "com.apple.developer.associated-domains: the profile's App ID does not have this capability",
    ]);
  });

  test("without a profile an entitlement that needs one stops a signed build, and nothing else changes", () => {
    const plain = { "com.apple.security.device.serial": true };
    expect(claims(plain, null)).toEqual(plain);
    const [message, ...problems] = refusal(() => claims({ ...plain, "keychain-access-groups": ["X.y"] }, null));
    expect(message).toContain("desktop.provisioningProfile");
    expect(problems).toEqual(["keychain-access-groups"]);
  });

  test("a build no Apple certificate signs leaves the profile and what needs it out", () => {
    const own = { "com.apple.security.device.serial": true, "keychain-access-groups": ["X.y"] };
    for (const kind of ["adhoc", "identity"] as const)
      expect(claims(own, profile(), { ...adhoc, kind })).toEqual({ "com.apple.security.device.serial": true });
  });
});

describe("desktop.provisioningProfile", () => {
  const base = { app: { id: bundleId, name: "Example", version: "1.0.0" }, web: { dir: "web" } };

  test("is a path, which only a signed Mac build looks for", () => {
    const missing = { ...base, desktop: { provisioningProfile: "secrets/none.provisionprofile" } };
    expect(validateConfig(missing, { appDir: dir })).toEqual([]);
    expect(validateConfig({ ...base, desktop: { provisioningProfile: "" } }, { appDir: dir })).toEqual([
      'desktop.provisioningProfile must be a path in the app folder (got "")',
    ]);
  });
});

describe.if(process.platform === "darwin")("a profile on a Mac", () => {
  const openssl = (...args: string[]) => execOrThrow(["/usr/bin/openssl", ...args], { echo: false });

  /** A profile as Apple's site hands it out, signed by a certificate made here. */
  const profileFile = async (name: string, appIdKey: string) => {
    const file = (suffix: string) => join(dir, `${name}.${suffix}`);
    await openssl(
      ...["req", "-x509", "-newkey", "rsa:2048", "-nodes", "-days", "2", "-subj", "/CN=Akan test"],
      ...["-keyout", file("key"), "-out", file("pem")],
    );
    await openssl("x509", "-in", file("pem"), "-outform", "der", "-out", file("der"));
    const der = Buffer.from(await Bun.file(file("der")).arrayBuffer());
    writeFileSync(
      file("plist"),
      `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
<key>Name</key><string>${name}</string><key>UUID</key><string>1</string>
<key>TeamIdentifier</key><array><string>ABCDE12345</string></array>
<key>ExpirationDate</key><date>2044-01-01T00:00:00Z</date><key>ProvisionsAllDevices</key><true/>
<key>DeveloperCertificates</key><array><data>${der.toString("base64")}</data></array>
<key>Entitlements</key><dict>
<key>${appIdKey}</key><string>ABCDE12345.${bundleId}</string>
<key>com.apple.developer.team-identifier</key><string>ABCDE12345</string>
</dict></dict></plist>`,
    );
    await openssl(
      ...["smime", "-sign", "-binary", "-nodetach", "-outform", "der", "-in", file("plist")],
      ...["-signer", file("pem"), "-inkey", file("key"), "-out", file("provisionprofile")],
    );
    return { path: file("provisionprofile"), sha1: createHash("sha1").update(der).digest("hex").toUpperCase() };
  };

  test("is read from its signed file, and an iPhone's or any other file is refused by name", async () => {
    const mac = await profileFile("mac", "com.apple.application-identifier");
    expect(await readMacosProfile(mac.path)).toMatchObject({
      name: "mac",
      appId: `ABCDE12345.${bundleId}`,
      teamId: "ABCDE12345",
      certificates: [mac.sha1],
      expires: new Date("2044-01-01T00:00:00Z"),
    });
    const phone = await profileFile("phone", "application-identifier");
    await expect(readMacosProfile(phone.path)).rejects.toThrow('"phone" is not for macOS');
    const text = join(dir, "text.provisionprofile");
    writeFileSync(text, "not a profile");
    await expect(readMacosProfile(text)).rejects.toThrow("is not a provisioning profile");
    await expect(readMacosProfile(join(dir, "none"))).rejects.toThrow("not found");
  });

  test("lies in the signed bundle, whose signature holds with it and claims what it allows", async () => {
    const { path, sha1 } = await profileFile("bundle", "com.apple.application-identifier");
    const read = await readMacosProfile(path);
    const contents = join(dir, "Example.app", "Contents");
    mkdirSync(join(contents, "MacOS"), { recursive: true });
    copyFileSync("/usr/bin/true", join(contents, "MacOS", "example"));
    writeFileSync(
      join(contents, "Info.plist"),
      `<?xml version="1.0" encoding="UTF-8"?><plist version="1.0"><dict><key>CFBundleExecutable</key><string>example</string><key>CFBundleIdentifier</key><string>${bundleId}</string><key>CFBundlePackageType</key><string>APPL</string></dict></plist>`,
    );
    const wanted = claims({}, read, { ...identity, sign: sha1 });
    embedProfile(contents, read, now);
    const app = join(dir, "Example.app");
    await codesign(adhoc, app, { hardened: false, entitlements: writeEntitlements(join(dir, "gen"), wanted) });
    await execOrThrow(["/usr/bin/codesign", "--verify", "--deep", "--strict", app], { echo: false });
    const signed = await execOrThrow(["/usr/bin/codesign", "-d", "--entitlements", "-", "--xml", app], { echo: false });
    expect(parsePlist(signed.stdout)).toEqual(wanted);
    expect(existsSync(join(contents, "embedded.provisionprofile"))).toBe(true);
  });
});
