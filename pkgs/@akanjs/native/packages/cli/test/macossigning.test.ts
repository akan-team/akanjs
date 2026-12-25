import { describe, expect, test } from "bun:test";
import {
  appEntitlements,
  certificateIdentity,
  codesignArgs,
  gatekeeperArgs,
  identityKind,
  installerIdentity,
  macosDistributionFromEnv,
  notaryLogIssues,
  notarytoolAuth,
  parseSubmission,
  RUNTIME_ENTITLEMENTS,
} from "../src/lib/macossigning.ts";
import { SigningError } from "../src/lib/prepare.ts";

// CLI-9: Developer ID signing, the hardened runtime and notarization on macOS.

const developerId = { hash: "A".repeat(40), name: "Developer ID Application: Example Co (ABCDE12345)" };
const development = { hash: "B".repeat(40), name: "Apple Development: dev@example.com (FGHIJ67890)" };

describe("macOS distribution signing", () => {
  test("a certificate's kind and team come from its name", () => {
    expect(identityKind(developerId.name)).toEqual({ kind: "distribution", teamId: "ABCDE12345" });
    expect(identityKind(development.name)).toEqual({ kind: "development" });
    expect(identityKind("akan-native dev: someone")).toEqual({ kind: "identity" });
  });

  test("the hardened app gets the runtime's entitlements, the usage texts' and the app's own last", () => {
    expect(
      appEntitlements(
        { NSCameraUsageDescription: "Scan.", NSMicrophoneUsageDescription: "Talk.", CFBundleName: "x" },
        { "com.apple.security.cs.disable-library-validation": true },
      ),
    ).toEqual({
      ...RUNTIME_ENTITLEMENTS,
      "com.apple.security.device.camera": true,
      "com.apple.security.device.audio-input": true,
      "com.apple.security.cs.disable-library-validation": true,
    });
    expect(appEntitlements({}, { "com.apple.security.cs.allow-jit": false })["com.apple.security.cs.allow-jit"]).toBe(
      false,
    );
  });

  test("a team signature takes the runtime and a timestamp; ad hoc and a disk image do not run hardened", () => {
    const team = { sign: developerId.hash, name: developerId.name, kind: "distribution" as const, keychain: "/k" };
    expect(codesignArgs(team, "/a.app", { hardened: true, entitlements: "/e.plist" })).toEqual([
      "/usr/bin/codesign",
      "--force",
      "--sign",
      developerId.hash,
      "--keychain",
      "/k",
      "--timestamp",
      "--options",
      "runtime",
      "--entitlements",
      "/e.plist",
      "/a.app",
    ]);
    expect(codesignArgs(team, "/a.dmg", { hardened: false, timestamp: true })).toEqual([
      "/usr/bin/codesign",
      "--force",
      "--sign",
      developerId.hash,
      "--keychain",
      "/k",
      "--timestamp",
      "/a.dmg",
    ]);
    expect(codesignArgs({ sign: "-", name: "ad-hoc", kind: "adhoc" }, "/a.app", { hardened: true })).toEqual([
      "/usr/bin/codesign",
      "--force",
      "--sign",
      "-",
      "/a.app",
    ]);
  });

  test("a .pkg takes the installer certificate a file holds or the env names, and never the app's", () => {
    const installer = { hash: "C".repeat(40), name: "Developer ID Installer: Example Co (ABCDE12345)" };
    const own = { hash: "D".repeat(40), name: "Test installer" };
    const certificate = { path: "/both.p12", password: "" };
    //? `security` lists the app's certificates again among all valid ones.
    const valid = [developerId, own, installer];
    const signsAsApple = { sign: installer.hash, name: installer.name, kind: "distribution" as const };
    expect(installerIdentity({ certificate }, [developerId], valid, "/k")).toEqual({ ...signsAsApple, keychain: "/k" });
    expect(installerIdentity({ identity: installer.name }, [developerId], valid)).toEqual(signsAsApple);
    expect(installerIdentity({ certificate }, [], [own], "/k")).toEqual({
      sign: own.hash,
      name: own.name,
      kind: "identity",
      keychain: "/k",
    });
    expect(() => installerIdentity({ certificate }, [developerId], [developerId], "/k")).toThrow(
      "/both.p12 holds no certificate",
    );
    for (const identity of [developerId.name, developerId.hash.toLowerCase()])
      expect(() => installerIdentity({ identity }, [developerId], valid)).toThrow("signs apps");
  });

  test("an app takes the Developer ID of a certificate file, or the one it is told, and never signs with none", () => {
    const certificate = { path: "/app.p12", password: "" };
    const both = [development, developerId];
    expect(certificateIdentity({ certificate }, both, "/k")).toEqual({
      sign: developerId.hash,
      name: developerId.name,
      kind: "distribution",
      teamId: "ABCDE12345",
      keychain: "/k",
    });
    expect(certificateIdentity({ certificate, identity: development.name }, both, "/k")).toMatchObject({
      sign: development.hash,
      kind: "development",
    });
    expect(certificateIdentity({ certificate }, [development], "/k").sign).toBe(development.hash);
    expect(() => certificateIdentity({ certificate }, [], "/k")).toThrow(
      "/app.p12 holds no valid code-signing identity",
    );
    expect(() => certificateIdentity({ certificate, identity: "Somebody else" }, both, "/k")).toThrow("Somebody else");
  });

  test("Gatekeeper judges a disk image by its own signature, and an app and a package by what they are for", () => {
    expect(gatekeeperArgs("/a.dmg", "open").join(" ")).toBe(
      "spctl --assess --type open --context context:primary-signature -vv /a.dmg",
    );
    expect(gatekeeperArgs("/A.app", "execute").join(" ")).toBe("spctl --assess --type execute -vv /A.app");
    expect(gatekeeperArgs("/a.pkg", "install").join(" ")).toBe("spctl --assess --type install -vv /a.pkg");
  });

  test("notarytool authenticates with an API key or a keychain profile, and refuses neither", () => {
    expect(notarytoolAuth({ key: "/AuthKey_X.p8", keyId: "X", issuer: "I" })).toEqual([
      "--key",
      "/AuthKey_X.p8",
      "--key-id",
      "X",
      "--issuer",
      "I",
    ]);
    expect(notarytoolAuth({ profile: "akan" })).toEqual(["--keychain-profile", "akan"]);
    expect(() => notarytoolAuth({ key: "/AuthKey_X.p8" })).toThrow(SigningError);
  });

  test("a notarytool verdict and the issues of its log are read from their JSON", () => {
    expect(parseSubmission('{"id":"1","status":"Invalid","message":"Processing complete"}')).toEqual({
      id: "1",
      status: "Invalid",
      message: "Processing complete",
    });
    expect(parseSubmission("not json")).toEqual({});
    expect(
      notaryLogIssues(
        JSON.stringify({
          issues: [
            {
              path: "a.zip/A.app/Contents/MacOS/a",
              message: "The binary is not signed with a valid Developer ID certificate.",
            },
          ],
        }),
      ),
    ).toEqual(["a.zip/A.app/Contents/MacOS/a: The binary is not signed with a valid Developer ID certificate."]);
    expect(notaryLogIssues('{"issues":null}')).toEqual([]);
  });

  test("the command line's settings come from AKAN_NATIVE_MACOS_*", () => {
    expect(macosDistributionFromEnv({})).toEqual({});
    expect(
      macosDistributionFromEnv({
        AKAN_NATIVE_MACOS_CERTIFICATE: "/cert.p12",
        AKAN_NATIVE_MACOS_CERTIFICATE_PASSWORD: "secret",
        AKAN_NATIVE_MACOS_NOTARY_KEY: "/AuthKey_X.p8",
        AKAN_NATIVE_MACOS_NOTARY_KEY_ID: "X",
        AKAN_NATIVE_MACOS_NOTARY_ISSUER: "I",
      }),
    ).toEqual({
      signing: { certificate: { path: "/cert.p12", password: "secret" } },
      notarize: { key: "/AuthKey_X.p8", keyId: "X", issuer: "I" },
    });
    expect(
      macosDistributionFromEnv({ AKAN_NATIVE_MACOS_IDENTITY: developerId.name, AKAN_NATIVE_MACOS_NOTARY_PROFILE: "p" }),
    ).toEqual({ signing: { identity: developerId.name }, notarize: { profile: "p" } });
    expect(macosDistributionFromEnv({ AKAN_NATIVE_MACOS_INSTALLER_IDENTITY: "Developer ID Installer: x" })).toEqual({
      pkgSigning: { identity: "Developer ID Installer: x" },
    });
    expect(() => macosDistributionFromEnv({ AKAN_NATIVE_MACOS_CERTIFICATE: "/cert.p12" })).toThrow(/PASSWORD/);
    expect(() => macosDistributionFromEnv({ AKAN_NATIVE_MACOS_INSTALLER_CERTIFICATE: "/i.p12" })).toThrow(
      /INSTALLER_CERTIFICATE_PASSWORD/,
    );
    expect(() => macosDistributionFromEnv({ AKAN_NATIVE_MACOS_NOTARY_KEY: "/k.p8" })).toThrow(/KEY_ID/);
  });
});
