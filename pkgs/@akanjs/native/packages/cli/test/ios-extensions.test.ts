import { afterEach, beforeEach, describe, expect, spyOn, test } from "bun:test";
import { createHash } from "node:crypto";
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { WidgetsConfig } from "../src/config.ts";
import { type IosExtension, neededAppId } from "../src/lib/ios-extension.ts";
import { chooseSigning, iosSigningFromEnv, profileSource, type SigningQuery } from "../src/lib/iossigning.ts";
import { withLogSink } from "../src/lib/log.ts";
import { parsePlist } from "../src/lib/plist.ts";
import { type BuildContext, SigningError } from "../src/lib/prepare.ts";
import { widgetExtension } from "../src/lib/widget-extension.ts";
import { embedExtension, type ExtensionBuild, signExtensions } from "../src/platforms/ios-extensions.ts";

const appId = "com.akanjs.w";
const team = "ABCDE12345";
const certificate = Buffer.from("a certificate");
const identity = {
  hash: createHash("sha1").update(certificate).digest("hex").toUpperCase(),
  name: `Apple Distribution: Example (${team})`,
};

const profileXml = (bundleId: string, groups: string[] = []) => `<plist version="1.0"><dict>
<key>Name</key><string>For ${bundleId}</string><key>UUID</key><string>uuid-${bundleId}</string>
<key>TeamIdentifier</key><array><string>${team}</string></array>
<key>ExpirationDate</key><date>2040-01-01T00:00:00Z</date>
<key>DeveloperCertificates</key><array><data>${certificate.toString("base64")}</data></array>
<key>Entitlements</key><dict>
<key>application-identifier</key><string>${team}.${bundleId}</string>
${groups.length ? `<key>com.apple.security.application-groups</key><array>${groups.map((g) => `<string>${g}</string>`).join("")}</array>` : ""}
</dict></dict></plist>`;

describe("the extensions of an iOS app", () => {
  let root = "";
  let commands: string[][] = [];
  let spawn: { mockRestore: () => void };

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), "akan-extensions-"));
    commands = [];
    const run = (command: string[]) => {
      commands.push(command);
      const after = (flag: string) => command[command.indexOf(flag) + 1] ?? "";
      if (command.includes("swiftc") && command.includes("-o")) {
        writeFileSync(after("-o"), "executable");
        mkdirSync(`${after("-o")}.dSYM`, { recursive: true });
      }
      if (command[0] === "security") copyFileSync(after("-i"), after("-o"));
      const stdout = command.includes("--find") ? "/Xcode/Toolchain/usr/bin/swiftc\n" : "";
      return { stdout: new Response(stdout).body, stderr: new Response("").body, exited: Promise.resolve(0) };
    };
    spawn = spyOn(Bun, "spawn").mockImplementation(run as unknown as typeof Bun.spawn);
  });
  afterEach(() => {
    spawn.mockRestore();
    rmSync(root, { recursive: true, force: true });
  });

  const context = (dev = false) =>
    ({
      dev,
      project: {
        appDir: root,
        config: { app: { id: appId, name: "W", version: "1.2.0", build: 7, locales: ["en", "ko"] } },
      },
    }) as unknown as BuildContext;
  const build = (over: Partial<ExtensionBuild> = {}): ExtensionBuild => ({
    ctx: context(),
    appPath: join(root, "W.app"),
    gen: join(root, "gen"),
    obj: join(root, "obj"),
    platformName: "iphoneos",
    sdk: "/sdk",
    target: "arm64-apple-ios18.4",
    device: true,
    appInfo: { MinimumOSVersion: "18.4", DTXcodeBuild: "17F113", CFBundleName: "W" },
    symbols: join(root, "symbols"),
    ...over,
  });
  const widgets = (config: WidgetsConfig) =>
    widgetExtension(config, {
      appGroup: `group.${appId}`,
      appDir: root,
      pluginIds: new Set(["widget", "live-activity"]),
    });
  const plain = (): IosExtension => {
    writeFileSync(join(root, "Share.swift"), "class Share {}");
    writeFileSync(join(root, "logo.png"), "png");
    return {
      id: "share",
      name: "Share",
      module: "ShareSheet",
      suffix: "share",
      summary: "1 file",
      sources: [join(root, "Share.swift")],
      generated: {},
      infoPlist: { NSExtension: { NSExtensionPointIdentifier: "com.apple.share-services" } },
      entitlements: { "com.apple.security.application-groups": [`group.${appId}`] },
      privacyApis: {},
      resources: { "Logo.png": join(root, "logo.png") },
      appIntents: false,
    };
  };
  const named = (tool: string) => commands.filter((command) => command.some((part) => part.endsWith(tool)));
  const plist = (path: string) => parsePlist(readFileSync(path, "utf8"));

  test("the widgets keep their bundle, their App Intents metadata and their debug symbols", async () => {
    const { path } = await embedExtension(build(), widgets({ kinds: [{ id: "order", name: "Order" }] }));
    expect(path).toBe(join(root, "W.app/PlugIns/Widgets.appex"));
    expect(readdirSync(path).sort()).toEqual(["Info.plist", "PrivacyInfo.xcprivacy", "Widgets"]);
    expect(plist(join(path, "Info.plist"))).toEqual({
      CFBundleDevelopmentRegion: "en",
      CFBundleLocalizations: ["en", "ko"],
      CFBundleExecutable: "Widgets",
      CFBundleIdentifier: "com.akanjs.w.widgets",
      CFBundleName: "AkanNativeWidgets",
      CFBundleDisplayName: "W",
      CFBundleInfoDictionaryVersion: "6.0",
      CFBundlePackageType: "XPC!",
      CFBundleShortVersionString: "1.2.0",
      CFBundleVersion: "7",
      CFBundleSupportedPlatforms: ["iPhoneOS"],
      DTPlatformName: "iphoneos",
      DTXcodeBuild: "17F113",
      MinimumOSVersion: "18.4",
      UIDeviceFamily: [1, 2],
      UIRequiredDeviceCapabilities: ["arm64"],
      NSExtension: { NSExtensionPointIdentifier: "com.apple.widgetkit-extension" },
      AkanNativeAppGroup: "group.com.akanjs.w",
    });
    expect(plist(join(path, "PrivacyInfo.xcprivacy"))).toMatchObject({
      NSPrivacyAccessedAPITypes: [
        {
          NSPrivacyAccessedAPIType: "NSPrivacyAccessedAPICategoryUserDefaults",
          NSPrivacyAccessedAPITypeReasons: ["1C8F.1"],
        },
      ],
    });
    expect(plist(join(root, "gen/widget-extension/Entitlements.plist"))).toEqual({
      "application-identifier": "com.akanjs.w.widgets",
      "com.apple.security.application-groups": ["group.com.akanjs.w"],
    });
    const [compile] = named("swiftc").filter((command) => command.includes("-o"));
    expect(compile).toContain("-application-extension");
    expect(compile).toContain("_NSExtensionMain");
    expect(compile).toContain("-const-gather-protocols-file");
    const [metadata, ...more] = named("appintentsmetadataprocessor");
    expect(more).toEqual([]);
    expect(metadata).toEqual(expect.arrayContaining(["--binary-file", join(path, "Widgets")]));
    expect(existsSync(join(root, "symbols/Widgets.appex.dSYM"))).toBe(true);
  });

  test("an extension without App Intents asks for no metadata, and has its own names and files", async () => {
    const { path } = await embedExtension(
      build({ device: false, platformName: "iphonesimulator", ctx: context(true), symbols: null }),
      plain(),
    );
    expect(readdirSync(path).sort()).toEqual(["Info.plist", "Logo.png", "PrivacyInfo.xcprivacy", "Share"]);
    expect(plist(join(path, "Info.plist"))).toMatchObject({
      CFBundleIdentifier: "com.akanjs.w.share",
      CFBundleExecutable: "Share",
      NSExtension: { NSExtensionPointIdentifier: "com.apple.share-services" },
    });
    expect(named("appintentsmetadataprocessor")).toEqual([]);
    const [compile] = named("swiftc");
    expect(compile).not.toContain("-emit-const-values-path");
    expect(compile).toContain("__entitlements");
    expect(named("codesign")).toEqual([
      ["/usr/bin/codesign", "--force", "--sign", "-", "--timestamp=none", join(root, "W.app/PlugIns/Share.appex")],
    ]);
  });

  test("two extensions stay apart, and an unchanged one is not compiled again", async () => {
    const both = async () => {
      await embedExtension(build(), widgets({ kinds: [{ id: "order", name: "Order" }] }));
      await embedExtension(build(), plain());
    };
    await both();
    expect(readdirSync(join(root, "W.app/PlugIns")).sort()).toEqual(["Share.appex", "Widgets.appex"]);
    commands = [];
    await both();
    expect(named("swiftc").filter((command) => command.includes("-o"))).toEqual([]);
  });

  test("a widget image that is not there, and a widget without its plugin, are named before anything is built", () => {
    expect(() => widgets({ kinds: [{ id: "a", name: "A" }], images: { logo: "logo.png" } })).toThrow(
      `widgets.images.logo: ${join(root, "logo.png")} not found`,
    );
    expect(() =>
      widgetExtension(
        { kinds: [{ id: "a", name: "A" }] },
        { appGroup: `group.${appId}`, appDir: root, pluginIds: new Set() },
      ),
    ).toThrow('add "widget" to plugins');
  });

  describe("their profiles", () => {
    const query = (over: Partial<SigningQuery> = {}): SigningQuery => ({
      bundleId: appId,
      kinds: ["app-store"],
      identityKind: "distribution",
      entitlementsFor: () => ({}),
      ...over,
    });
    const sign = async (extension: IosExtension, folder: string, over: Partial<SigningQuery> = {}) => {
      const embedded = await embedExtension(build(), extension);
      commands = [];
      const profiles = profileSource(folder);
      const [profile] = await signExtensions([embedded], {
        ctx: context(),
        gen: join(root, "gen"),
        identity,
        query: query(over),
        teamId: team,
        release: true,
        profilesOf: () => profiles("share extension provisioning profile", undefined),
      });
      return profile;
    };
    const folderOf = (...profiles: [string, string[]][]) => {
      const folder = join(root, "profiles");
      mkdirSync(folder, { recursive: true });
      for (const [bundleId, groups] of profiles)
        writeFileSync(join(folder, `${bundleId}.mobileprovision`), profileXml(bundleId, groups));
      writeFileSync(join(folder, "notes.txt"), "not a profile");
      return folder;
    };

    test("one folder holds the profile of the app and of every extension, each found by its bundle id", async () => {
      const group = [`group.${appId}`];
      const folder = folderOf([appId, group], [`${appId}.share`, group], [`${appId}.widgets`, group]);
      const profiles = await profileSource(folder)("provisioning profile", undefined);
      expect(chooseSigning([identity], profiles, query()).profile.uuid).toBe("uuid-com.akanjs.w");

      expect((await sign(plain(), folder))?.uuid).toBe("uuid-com.akanjs.w.share");
      const appex = join(root, "W.app/PlugIns/Share.appex");
      expect(readFileSync(join(appex, "embedded.mobileprovision"), "utf8")).toBe(profileXml(`${appId}.share`, group));
      const entitlements = join(root, "gen/Entitlements.share.device.plist");
      expect(plist(entitlements)).toEqual({
        "application-identifier": `${team}.com.akanjs.w.share`,
        "com.apple.developer.team-identifier": team,
        "get-task-allow": false,
        "com.apple.security.application-groups": group,
      });
      expect(named("codesign")).toEqual([
        [
          "/usr/bin/codesign",
          "--force",
          "--sign",
          identity.hash,
          "--entitlements",
          entitlements,
          "--generate-entitlement-der",
          appex,
        ],
      ]);
    });

    test("one of a plugin is signed with the entitlements it names, the team's own prefix in them", async () => {
      mkdirSync(join(root, "ko.lproj"));
      writeFileSync(join(root, "ko.lproj/InfoPlist.strings"), "");
      const own: IosExtension = {
        ...plain(),
        id: "preview",
        name: "Preview",
        module: "PreviewExtension",
        suffix: "preview",
        entitlements: {
          "keychain-access-groups": ["$(AppIdentifierPrefix)com.akanjs.shared", "$(PRODUCT_BUNDLE_IDENTIFIER)"],
        },
        frameworks: ["QuickLook"],
        resources: { "ko.lproj": join(root, "ko.lproj") },
      };
      const groups = `<key>keychain-access-groups</key><array><string>${team}.*</string><string>${appId}.preview</string></array>`;
      const folder = folderOf([appId, []]);
      const profile = profileXml(`${appId}.preview`).replace("</dict></dict>", `${groups}</dict></dict>`);
      writeFileSync(join(folder, "preview.mobileprovision"), profile);
      expect((await sign(own, folder))?.uuid).toBe("uuid-com.akanjs.w.preview");
      expect(plist(join(root, "gen/Entitlements.preview.device.plist"))).toEqual({
        "application-identifier": `${team}.com.akanjs.w.preview`,
        "com.apple.developer.team-identifier": team,
        "get-task-allow": false,
        "keychain-access-groups": [`${team}.com.akanjs.shared`, "com.akanjs.w.preview"],
      });
      expect(plist(join(root, "gen/preview-extension/Entitlements.plist"))).toMatchObject({
        "keychain-access-groups": ["com.akanjs.shared", "com.akanjs.w.preview"],
      });
      expect(existsSync(join(root, "W.app/PlugIns/Preview.appex/ko.lproj/InfoPlist.strings"))).toBe(true);

      commands = [];
      await embedExtension(build({ obj: join(root, "obj2") }), own);
      const [compile = []] = named("swiftc").filter((command) => command.includes("-o"));
      expect(compile[compile.indexOf("-framework") + 1]).toBe("QuickLook");
    });

    test("a missing one is refused with every App ID the app needs, and where a profile goes", async () => {
      const needs = [
        neededAppId(appId, {
          "aps-environment": "production",
          "keychain-access-groups": ["x"],
          "com.example.own": true,
        }),
        neededAppId(`${appId}.share`, plain().entitlements),
      ];
      const refused = await sign(plain(), folderOf([appId, []]), { needs, place: "in secrets/profiles" }).catch(
        (error: unknown) => error,
      );
      expect(refused).toBeInstanceOf(SigningError);
      expect((refused as SigningError).message).toContain(
        "no app-store provisioning profile fits com.akanjs.w.share (none in secrets/profiles covers it)",
      );
      expect((refused as SigningError).message).toContain("put one in the folder AKAN_NATIVE_IOS_PROFILES names");
      expect((refused as SigningError).problems).toEqual([
        "needs the App ID com.akanjs.w with Push Notifications, com.example.own",
        "needs the App ID com.akanjs.w.share with App Groups (group.com.akanjs.w)",
      ]);
    });

    test("one the app did not ask for is left out of the build with a warning, not refused", async () => {
      const said: string[] = [];
      const appex = join(root, "W.app/PlugIns/Share.appex");
      const optional = () => ({ ...plain(), without: "nothing is shared" });
      await withLogSink(
        ({ level, message }) => void (level === "warn" && said.push(message)),
        async () => {
          await sign(optional(), folderOf([appId, []]));
          expect(existsSync(appex)).toBe(false);
          expect(named("codesign")).toEqual([]);
          expect(said).toHaveLength(1);
          expect(said[0]).toStartWith("nothing is shared: no app-store provisioning profile fits com.akanjs.w.share");
          expect(said[0]).toContain("The build goes on without com.akanjs.w.share");
          await sign(optional(), folderOf([`${appId}.share`, [`group.${appId}`]]));
        },
      );
      expect(existsSync(join(appex, "embedded.mobileprovision"))).toBe(true);
      expect(said).toHaveLength(1);
    });

    test("the widgets' own variable still names one file, and the folder has a variable of its own", async () => {
      const refused = await sign(widgets({ kinds: [{ id: "a", name: "A" }] }), folderOf()).catch(
        (error: unknown) => error,
      );
      expect((refused as SigningError).message).toContain(
        "name one in AKAN_NATIVE_IOS_WIDGETS_PROFILE (signing.widgetsProvisioningProfile)",
      );
      expect(
        iosSigningFromEnv({
          AKAN_NATIVE_IOS_WIDGETS_PROFILE: "w.mobileprovision",
          AKAN_NATIVE_IOS_PROFILES: "secrets",
        }),
      ).toEqual({ widgetsProvisioningProfile: "w.mobileprovision", provisioningProfiles: "secrets" });
      const file = join(root, "one.mobileprovision");
      writeFileSync(file, profileXml(`${appId}.widgets`));
      const [one, ...others] = await profileSource("/nowhere")("widget extension provisioning profile", file);
      expect([one?.appId, others]).toEqual([`${team}.com.akanjs.w.widgets`, []]);
      await expect(profileSource("/nowhere")("provisioning profile", undefined)).rejects.toThrow(
        "provisioning profile folder /nowhere not found",
      );
      await expect(profileSource()("widget extension provisioning profile", "/no.mobileprovision")).rejects.toThrow(
        "widget extension provisioning profile /no.mobileprovision not found",
      );
    });
  });
});
