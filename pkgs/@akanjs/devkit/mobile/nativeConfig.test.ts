import { describe, expect, test } from "bun:test";
import { generateKeyPairSync } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { APP_CSP, BASE_PLUGINS } from "akanjs/native/config";
import { resolveAcl } from "../../native/packages/cli/src/lib/acl";
import { buildCsp, cspHash, parseCsp } from "../../native/packages/cli/src/lib/csp";
import { rewriteDevHtml } from "../../native/packages/cli/src/lib/hmr";
import { aclCheck } from "../../native/packages/core/src/acl";
import externalViewManifest from "../../native/plugins/external-view/native-plugin.json";
import printManifest from "../../native/plugins/print/native-plugin.json";
import type { AkanNativeTarget, NativeEnv } from "../akanConfig";
import { tempDirs } from "../test/testHelpers";
import { NativeApi } from "./nativeApi";
import { NativeConfig } from "./nativeConfig";

const makeTempRoot = tempDirs("akan-native-config-");
const repoApp = path.resolve(import.meta.dir, "../../../../apps/minimal");

const minimalTarget: AkanNativeTarget = {
  name: "default",
  indexPath: "/explore",
  appName: "minimal",
  appId: "com.minimal.dev.app",
  version: "0.0.1",
  buildNum: 1,
  permissions: ["push"],
  deepLinks: { schemes: ["minimal"], domains: ["example.com"] },
  ios: { teamId: "TEAMID" },
  android: { googleServices: "secrets/google-services.json", sha256CertFingerprints: ["00:11"] },
};

const adminTarget: AkanNativeTarget = {
  name: "admin",
  basePath: "admin",
  appName: "Portal Admin",
  appId: "com.portal.admin",
  fileName: "portal-admin",
  version: "2.1.0",
  buildNum: 42,
  icon: "assets/icon.png",
  splash: "assets/splash.png",
  permissions: ["camera", "location", "contacts", "speech"],
  deepLinks: { domains: ["portal.example"] },
  plugins: ["iap"],
  ios: { infoPlist: { ITSAppUsesNonExemptEncryption: false } },
  android: {
    manifest: ['<queries><package android:name="com.kakao.talk" /></queries>'],
    files: { "res/raw/chime.mp3": "assets/chime.mp3" },
  },
};

const cloudEnv = { AKAN_PUBLIC_APP_NAME: "minimal", AKAN_PUBLIC_ENV: "main", AKAN_PUBLIC_SERVE_DOMAIN: "example.com" };
const policy = (extra: Record<string, string[]> = {}) =>
  Object.fromEntries(
    Object.entries(APP_CSP).map(([directive, sources]) => [directive, [...sources, ...(extra[directive] ?? [])]]),
  );
const permissionOf = (id: string) =>
  id === "opener"
    ? { identifier: "opener:default", allow: NativeConfig.defaultOpenUrls.map((url) => ({ url })) }
    : `${id}:default`;

const ed25519Key = () =>
  generateKeyPairSync("ed25519").publicKey.export({ format: "der", type: "spki" }).subarray(12).toString("base64");
const updatesKey = ed25519Key();

describe("NativeConfig.build", () => {
  test("hands the dmg window over with its pictures resolved against the app folder", () => {
    const build = (dmg: NonNullable<AkanNativeTarget["desktop"]>["dmg"]) =>
      NativeConfig.build({
        appPath: "/repo/apps/minimal",
        target: { ...minimalTarget, desktop: { dmg } },
        webDir: "/repo/dist/native/minimal/default/web",
        contributions: [],
        locales: ["en"],
        platform: "macos",
      }).config.desktop?.dmg;

    expect(build({ background: "assets/dmg.png", background2x: "assets/dmg@2x.png", app: { x: 150, y: 190 } })).toEqual(
      {
        background: path.resolve("/repo/apps/minimal", "assets/dmg.png"),
        background2x: path.resolve("/repo/apps/minimal", "assets/dmg@2x.png"),
        app: { x: 150, y: 190 },
      },
    );
    expect(build({ background: false, iconSize: 96 })).toEqual({ background: false, iconSize: 96 });
    expect(build(undefined)).toBeUndefined();
  });

  test("hands a Mac app's provisioning profile over by its place in the app folder", () => {
    const build = (desktop: AkanNativeTarget["desktop"]) =>
      NativeConfig.build({
        appPath: "/repo/apps/minimal",
        target: { ...minimalTarget, desktop },
        webDir: "/repo/dist/native/minimal/default/web",
        contributions: [],
        locales: ["en"],
        platform: "macos",
      }).config.desktop;

    expect(build({ provisioningProfile: "native/minimal.provisionprofile" })?.provisioningProfile).toBe(
      path.resolve("/repo/apps/minimal", "native/minimal.provisionprofile"),
    );
    expect(build(undefined)?.provisioningProfile).toBeUndefined();
  });

  test("paints the window before its page with backgroundColor, and names the Windows publisher", () => {
    const build = (target: Partial<AkanNativeTarget>) =>
      NativeConfig.build({
        appPath: "/repo/apps/minimal",
        target: { ...minimalTarget, ...target },
        webDir: "/repo/dist/native/minimal/default/web",
        contributions: [],
        locales: ["en"],
        platform: "windows",
      }).config;

    expect(build({ backgroundColor: "#000000" }).shell).toEqual({ backgroundColor: "#000000" });
    expect(build({ backgroundColor: { light: "#fafafa", dark: "#111111" } }).shell).toEqual({
      backgroundColor: "#fafafa",
      backgroundColorDark: "#111111",
    });
    expect(build({}).shell).toBeUndefined();
    expect(build({ backgroundColor: "#000000", devtools: true }).shell).toEqual({
      backgroundColor: "#000000",
      devtools: true,
    });
    const msix = { identity: "LeadingFlight.Board", publisher: "CN=Leading Flight" };
    expect(build({ desktop: { publisher: "Leading Flight", msix } }).desktop).toMatchObject({
      publisher: "Leading Flight",
      msix,
    });
  });

  test("names the servers of the app: the one its page calls and those the environment allows beside it", () => {
    const desktopServer = { dir: "/srv", entry: "main.js", env: {} };
    const originsOf = (env: NativeEnv | undefined, carries = false) =>
      NativeConfig.build({
        appPath: "/repo/apps/minimal",
        target: {
          ...minimalTarget,
          allowedServerOrigins: { main: ["https://*.Acme.example"], debug: ["https://acme-debug.example"] },
        },
        webDir: "/repo/dist/native/minimal/default/web",
        contributions: [],
        locales: ["en"],
        platform: "macos",
        publicEnv: { ...cloudEnv, AKAN_PUBLIC_SERVER_URL: "https://minimal.example.com" },
        ...(env ? { env } : {}),
        ...(carries ? { desktopServer } : {}),
      }).config.desktop?.serverOrigins;
    expect(originsOf(undefined)).toEqual(["https://minimal.example.com", "https://*.acme.example"]);
    expect(originsOf("debug")).toEqual(["https://minimal.example.com", "https://acme-debug.example"]);
    expect(originsOf("local")).toEqual(["https://minimal.example.com"]);
    expect(originsOf("main", true)).toEqual(["https://*.acme.example"]);
  });

  test("turns the minimal app's push target into the runtime's config, single-instance carrying its link scheme", () => {
    const { config, warnings } = NativeConfig.build({
      appPath: "/repo/apps/minimal",
      target: minimalTarget,
      webDir: "/repo/dist/native/minimal/default/web",
      contributions: [{ permission: "push", plugins: ["push"] }],
      locales: ["en", "ko"],
      platform: "android",
      publicEnv: cloudEnv,
    });

    expect(warnings).toEqual([]);
    expect(config).toEqual({
      app: {
        id: "com.minimal.dev.app",
        name: "minimal",
        fileName: "minimal",
        version: "0.0.1",
        build: 1,
        locales: ["en", "ko"],
      },
      web: { dir: "/repo/dist/native/minimal/default/web" },
      plugins: [...BASE_PLUGINS, "single-instance", "push"],
      capabilities: [
        {
          identifier: "app",
          description: "The plugins minimal ships, each with its default permissions",
          permissions: [...BASE_PLUGINS, "single-instance", "push"].map(permissionOf),
        },
      ],
      security: { csp: policy() },
      deepLinks: { schemes: ["minimal"], domains: ["example.com"] },
      ios: { debugAppIdSuffix: ".debug", debugAppNameSuffix: " Dev" },
      android: {
        debugAppIdSuffix: ".debug",
        debugAppNameSuffix: " Dev",
        googleServices: path.resolve("/repo/apps/minimal", "secrets/google-services.json"),
      },
      keyboard: { resize: "none" },
      splash: { autoHide: false },
    });
  });

  test('background "audio" brings the media session, the iOS mode beside the app\'s own, and lets the next track play', () => {
    const build = (target: Partial<AkanNativeTarget>) =>
      NativeConfig.build({
        appPath: "/repo/apps/minimal",
        target: { ...minimalTarget, permissions: [], deepLinks: undefined, android: undefined, ...target },
        webDir: "/repo/dist/native/minimal/default/web",
        contributions: [],
        locales: ["en"],
        platform: "ios",
      }).config;

    const audio = build({ background: ["audio"], ios: { infoPlist: { UIBackgroundModes: ["voip", "audio"] } } });
    expect(audio.plugins).toEqual([...BASE_PLUGINS, "media-session"]);
    expect(audio.capabilities?.[0]?.permissions).toContain("media-session:default");
    expect(audio.native?.ios?.infoPlist).toEqual({ UIBackgroundModes: ["voip", "audio"] });
    expect(audio.android?.autoplay).toBe(true);
    expect(build({ background: ["audio"], android: { autoplay: false } }).android?.autoplay).toBeUndefined();

    const plain = build({});
    expect(plain.plugins).toEqual([...BASE_PLUGINS]);
    expect(plain.native).toBeUndefined();
    expect(plain.android?.autoplay).toBeUndefined();
    expect(() => build({ background: ["sound" as "audio"] })).toThrow(
      `Native target 'default': native.background holds "sound"; it takes audio, bluetooth, location, places, recording, schedule, transfers.`,
    );
  });

  test('background "transfers" reaches the servers the page may fetch from, and no other', () => {
    const urls = (csp?: AkanNativeTarget["csp"]) =>
      NativeConfig.build({
        appPath: "/repo/apps/minimal",
        target: { ...minimalTarget, permissions: [], deepLinks: undefined, background: ["transfers"], csp },
        webDir: "/web",
        contributions: [],
        locales: ["en"],
        platform: "ios",
        publicEnv: { AKAN_PUBLIC_ENV: "local" },
      }).config;

    const config = urls();
    expect(config.plugins).toEqual([...BASE_PLUGINS, "http", "filesystem", "account", "transfers"]);
    expect(config.native).toBeUndefined();
    const allowed = (csp?: AkanNativeTarget["csp"]) =>
      urls(csp).capabilities?.[0]?.permissions.flatMap((permission) =>
        typeof permission !== "string" && permission.identifier === "transfers:default"
          ? (permission.allow ?? []).map(({ url }) => url)
          : [],
      );
    expect(allowed()).toEqual(["https://*:*", "http://localhost:*"]);
    expect(allowed(false)).toEqual(["https://*:*", "http://*:*"]);
    expect(allowed("strict")).toEqual([]);
    expect(
      allowed("connect-src 'self' wss://a.test https://a.test:8443 *.b.test https://c.test/files/ https://c.test/one"),
    ).toEqual(["https://a.test:8443", "https://*.b.test", "https://c.test/files/*", "https://c.test/one"]);
  });

  test("an app with a background.ts ships its page's plugin, and hears of a handler nothing calls", () => {
    const build = (target: Partial<AkanNativeTarget>) =>
      NativeConfig.build({
        appPath: "/repo/apps/minimal",
        target: { ...minimalTarget, permissions: [], deepLinks: undefined, ...target },
        webDir: "/web",
        contributions: [],
        locales: ["en"],
        platform: "ios",
        backgroundHandlers: ["push", "transfer"],
      });
    const all = build({ permissions: ["push"], background: ["transfers"] });
    expect(all.config.plugins).toEqual([
      ...BASE_PLUGINS,
      "push",
      "http",
      "filesystem",
      "account",
      "transfers",
      "background",
    ]);
    expect(all.warnings).toEqual([]);
    expect(build({}).warnings).toEqual([
      'background.ts has a `push` handler, which nothing calls without `native.permissions: ["push"]`',
      'background.ts has a `transfer` handler, which nothing calls without `native.background: ["transfers"]`',
    ]);
  });

  test('background "schedule" brings the clock, and a desktop app may outlive its last window', () => {
    const { config, warnings } = NativeConfig.build({
      appPath: "/repo/apps/minimal",
      target: {
        ...minimalTarget,
        permissions: [],
        deepLinks: undefined,
        background: ["schedule"],
        desktop: { quitOnLastWindowClosed: false },
      },
      webDir: "/web",
      contributions: [],
      locales: ["en"],
      platform: "macos",
      backgroundHandlers: ["schedule"],
    });
    expect(config.plugins).toEqual([...BASE_PLUGINS, "account", "background", "schedule"]);
    expect(config.desktop?.quitOnLastWindowClosed).toBe(false);
    expect(warnings).toEqual([]);
  });

  test('background "location" stands on the permission the page asks for', () => {
    const build = (permissions: AkanNativeTarget["permissions"]) =>
      NativeConfig.build({
        appPath: "/repo/apps/minimal",
        target: { ...minimalTarget, permissions, deepLinks: undefined, background: ["location"] },
        webDir: "/web",
        contributions: [],
        locales: ["en"],
        platform: "ios",
      });
    expect(build(["location"]).config.plugins).toEqual([...BASE_PLUGINS, "geolocation", "account", "track"]);
    expect(() => build([])).toThrow('native.background "location" needs native.permissions: ["location"]');
  });

  test('background "bluetooth" stands on the permission as well, and brings its handler\'s page with it', () => {
    const build = (permissions: AkanNativeTarget["permissions"], background?: AkanNativeTarget["background"]) =>
      NativeConfig.build({
        appPath: "/repo/apps/minimal",
        target: { ...minimalTarget, permissions, deepLinks: undefined, background },
        webDir: "/web",
        contributions: [],
        locales: ["en"],
        platform: "android",
        backgroundHandlers: ["device"],
      });
    const { config, warnings } = build(["bluetooth"], ["bluetooth"]);
    const shipped = ["bluetooth", "account", "bluetooth-background", "background"];
    expect(config.plugins).toEqual([...BASE_PLUGINS, ...shipped]);
    expect(warnings).toEqual([]);
    expect(() => build([], ["bluetooth"])).toThrow(
      'native.background "bluetooth" needs native.permissions: ["bluetooth"]',
    );
    expect(build(["bluetooth"]).warnings).toEqual([
      'background.ts has a `device` handler, which nothing calls without `native.background: ["bluetooth"]`',
    ]);
  });

  test('background "recording" brings the audio mode, and the microphone is asked for by name', () => {
    const build = (permissions: AkanNativeTarget["permissions"]) =>
      NativeConfig.build({
        appPath: "/repo/apps/minimal",
        target: { ...minimalTarget, permissions, deepLinks: undefined, background: ["audio", "recording"] },
        webDir: "/web",
        contributions: [],
        locales: ["en"],
        platform: "ios",
      });
    const { config } = build(["microphone"]);
    expect(config.plugins).toEqual([...BASE_PLUGINS, "media-session", "recording"]);
    expect(config.native?.ios?.infoPlist).toMatchObject({ UIBackgroundModes: ["audio"] });
    expect(() => build([])).toThrow('native.background "recording" needs native.permissions: ["microphone"]');
  });

  test('background "places" wants the app\'s own words for "always"', () => {
    const NSLocationAlwaysAndWhenInUseUsageDescription = "Tells you about your order at the shop.";
    const build = (infoPlist: Record<string, string>) =>
      NativeConfig.build({
        appPath: "/repo/apps/minimal",
        target: {
          ...minimalTarget,
          permissions: ["location"],
          deepLinks: undefined,
          background: ["places"],
          ios: { infoPlist },
        },
        webDir: "/web",
        contributions: [],
        locales: ["en"],
        platform: "ios",
      });
    expect(() => build({})).toThrow("native.ios.infoPlist.NSLocationAlwaysAndWhenInUseUsageDescription");
    const { config } = build({ NSLocationAlwaysAndWhenInUseUsageDescription });
    expect(config.plugins).toEqual([...BASE_PLUGINS, "geolocation", "account", "background", "places"]);
    expect(config.native?.ios?.infoPlist).toMatchObject({ NSLocationAlwaysAndWhenInUseUsageDescription });
  });

  test("a release names what the stores ask of its background work, on the phones alone", () => {
    const target: AkanNativeTarget = { ...minimalTarget, background: ["audio"] };
    expect(NativeConfig.storeDuties(target, "ios")).toEqual([expect.stringContaining("App Review")]);
    expect(NativeConfig.storeDuties(target, "android")).toEqual([expect.stringContaining("Play Console")]);
    expect(NativeConfig.storeDuties(target, "macos")).toEqual([]);
    expect(NativeConfig.storeDuties(minimalTarget, "ios")).toEqual([]);
  });

  test("falls back to the builtin permission plugins, names the app in their texts, and lists basePath links per locale", () => {
    const { config, warnings } = NativeConfig.build({
      appPath: "/repo/apps/portal",
      target: adminTarget,
      webDir: "/repo/dist/native/portal/admin/web",
      contributions: [],
      locales: ["en", "ko"],
      platform: "android",
    });

    expect(warnings).toEqual([]);
    expect(config).toEqual({
      app: {
        id: "com.portal.admin",
        name: "Portal Admin",
        fileName: "portal-admin",
        version: "2.1.0",
        build: 42,
        locales: ["en", "ko"],
      },
      web: { dir: "/repo/dist/native/portal/admin/web" },
      plugins: [...BASE_PLUGINS, "camera", "geolocation", "contacts", "iap"],
      capabilities: [
        {
          identifier: "app",
          description: "The plugins Portal Admin ships, each with its default permissions",
          permissions: [...BASE_PLUGINS, "camera", "geolocation", "contacts", "iap"].map(permissionOf),
        },
      ],
      security: { csp: policy() },
      usageDescriptions: {
        NSCameraUsageDescription: "Portal Admin requires access to the camera to take photos.",
        NSPhotoLibraryAddUsageDescription: "Portal Admin requires access to the photo library to take photos.",
        NSPhotoLibraryUsageDescription: "Portal Admin requires access to the photo library to take photos.",
        NSLocationAlwaysAndWhenInUseUsageDescription:
          "Portal Admin requires access to the location to get the user's location.",
        NSLocationAlwaysUsageDescription: "Portal Admin requires access to the location to get the user's location.",
        NSLocationWhenInUseUsageDescription: "Portal Admin requires access to the location to get the user's location.",
        NSLocationUsageDescription: "Portal Admin requires access to the location to get the user's location.",
        NSContactsUsageDescription: "Portal Admin requires access to the contacts to find people you know.",
        NSMicrophoneUsageDescription: "Portal Admin requires access to the microphone to recognize speech.",
        NSSpeechRecognitionUsageDescription: "Portal Admin requires speech recognition to turn speech into text.",
      },
      permissions: { microphone: true, speech: true },
      deepLinks: { domains: [{ host: "portal.example", pathPrefixes: ["/en/admin", "/ko/admin"] }] },
      native: {
        ios: { infoPlist: { ITSAppUsesNonExemptEncryption: false } },
        android: { manifest: ['<queries><package android:name="com.kakao.talk" /></queries>'] },
        resources: [{ from: path.resolve("/repo/apps/portal", "assets/chime.mp3"), to: "android/res/raw/chime.mp3" }],
      },
      ios: { debugAppIdSuffix: ".debug", debugAppNameSuffix: " Dev" },
      android: { debugAppIdSuffix: ".debug", debugAppNameSuffix: " Dev" },
      keyboard: { resize: "none" },
      icon: path.resolve("/repo/apps/portal", "assets/icon.png"),
      splash: { image: path.resolve("/repo/apps/portal", "assets/splash.png"), autoHide: false },
    });
  });

  test('lists a basePath link with no locale segment for the default locale under localePrefix "as-needed"', () => {
    const { config } = NativeConfig.build({
      appPath: "/repo/apps/portal",
      target: adminTarget,
      webDir: "/web",
      contributions: [],
      locales: ["en", "ko"],
      i18n: { defaultLocale: "en", localePrefix: "as-needed" },
      platform: "android",
    });

    expect(config.deepLinks).toEqual({
      domains: [{ host: "portal.example", pathPrefixes: ["/admin", "/en/admin", "/ko/admin"] }],
    });
  });

  test("the app says which languages it has, its default first", () => {
    const { config } = NativeConfig.build({
      appPath: "/repo/apps/portal",
      target: adminTarget,
      webDir: "/web",
      contributions: [],
      locales: ["en", "ko", "ja"],
      i18n: { defaultLocale: "ko" },
      platform: "ios",
    });

    expect(config.app.locales).toEqual(["ko", "en", "ja"]);
  });

  test("a plugin that claims a permission replaces the builtin one and adds its Android entries", () => {
    const { config } = NativeConfig.build({
      appPath: "/repo/apps/portal",
      target: {
        ...adminTarget,
        permissions: ["camera"],
        plugins: undefined,
        ios: undefined,
        android: undefined,
        icon: undefined,
        splash: undefined,
      },
      webDir: "/web",
      contributions: [
        {
          permission: "camera",
          plugins: ["camera"],
          usageDescriptions: { cameraUsageDescription: "Scan receipts with $(PRODUCT_NAME)." },
          androidPermissions: ["CAMERA"],
          androidFeatures: ["android.hardware.camera"],
        },
        { permission: "push", plugins: ["push"] },
      ],
      locales: ["en"],
      platform: "android",
    });

    expect(config.plugins).toEqual([...BASE_PLUGINS, "camera"]);
    expect(config.usageDescriptions).toEqual({ NSCameraUsageDescription: "Scan receipts with Portal Admin." });
    expect(config.native).toEqual({
      android: {
        manifest: [
          '<uses-permission android:name="android.permission.CAMERA" />',
          '<uses-feature android:name="android.hardware.camera" android:required="false" />',
        ],
      },
    });
  });

  test("updates bring their plugin and follow the binary's backend unless a channel is named", () => {
    const build = (updates: AkanNativeTarget["updates"], env?: "main" | "develop") =>
      NativeConfig.build({
        appPath: "/repo/apps/portal",
        target: { ...adminTarget, updates },
        webDir: "/web",
        contributions: [],
        locales: ["en"],
        platform: "android",
        env,
      }).config;
    const url = "https://updates.example.com/portal";
    expect(build({ url, publicKey: updatesKey }, "develop").updates).toEqual({
      url,
      publicKey: updatesKey,
      channel: "develop",
      target: "admin",
    });
    expect(build({ url, publicKey: updatesKey, channel: "beta", readyTimeout: 15_000 }, "main").updates).toEqual({
      url,
      publicKey: updatesKey,
      channel: "beta",
      readyTimeout: 15_000,
      target: "admin",
    });
    expect(build({ url, publicKey: updatesKey }).updates).toEqual({ url, publicKey: updatesKey, target: "admin" });
    const spare = ed25519Key();
    expect(build({ url, publicKeys: [updatesKey, spare] }, "main").updates).toEqual({
      url,
      publicKeys: [updatesKey, spare],
      channel: "main",
      target: "admin",
    });
    const report = { url: "https://cloud.example.com/api/ota/report/abcdefghijklmnop" };
    expect(build({ url, publicKey: updatesKey, report }, "main").updates).toEqual({
      url,
      publicKey: updatesKey,
      channel: "main",
      report,
      target: "admin",
    });
    expect(build({ url, publicKey: updatesKey }, "main").plugins).toContain("updates");
    expect(build(undefined, "main").plugins).not.toContain("updates");
  });

  test("devtools opens the web inspector of a release build only when a target asks for it", () => {
    const build = (devtools?: boolean) =>
      NativeConfig.build({
        appPath: "/repo/apps/portal",
        target: { ...adminTarget, ...(devtools === undefined ? {} : { devtools }) },
        webDir: "/web",
        contributions: [],
        locales: ["en"],
        platform: "android",
      }).config.shell;
    expect(build(true)).toEqual({ devtools: true });
    expect(build(false)).toBeUndefined();
    expect(build()).toBeUndefined();
  });

  test("localNetwork reaches the runtime, and access or services bring its plugin", () => {
    const build = (localNetwork?: AkanNativeTarget["localNetwork"]) =>
      NativeConfig.build({
        appPath: "/repo/apps/portal",
        target: { ...adminTarget, ...(localNetwork ? { localNetwork } : {}) },
        webDir: "/web",
        contributions: [],
        locales: ["en"],
        platform: "android",
      }).config;
    const config = build({ access: true });
    expect(config.localNetwork).toEqual({ access: true });
    expect(config.plugins).toContain("local-network");
    expect(config.capabilities?.[0]?.permissions).toContain("local-network:default");
    expect(build({ services: ["_ipp._tcp"] }).localNetwork).toEqual({ services: ["_ipp._tcp"] });
    expect(build({ services: ["_ipp._tcp"] }).plugins).toContain("local-network");
    expect(build()).not.toHaveProperty("localNetwork");
    expect(build().plugins).not.toContain("local-network");
    expect(build({ access: false }).plugins).not.toContain("local-network");
  });

  test("health reaches the runtime with its plugin, and a release says what the stores ask of it", () => {
    const build = (health?: AkanNativeTarget["health"]) =>
      NativeConfig.build({
        appPath: "/repo/apps/portal",
        target: { ...minimalTarget, ...(health ? { health } : {}) },
        webDir: "/web",
        contributions: [],
        locales: ["en"],
        platform: "ios",
      }).config;
    const health: AkanNativeTarget["health"] = { read: ["steps"], write: ["weight"], page: "/privacy" };
    expect(build(health).health).toEqual(health);
    expect(build(health).plugins).toEqual([...(build().plugins ?? []), "health"]);
    expect(build(health).capabilities?.[0]?.permissions).toContain("health:default");
    expect(JSON.stringify(build())).not.toMatch(/health/i);
    const duties = (platform: "ios" | "android" | "windows") =>
      NativeConfig.storeDuties({ ...minimalTarget, health }, platform);
    expect(duties("ios")).toEqual([expect.stringMatching(/^health: App Review.*privacy policy.*advertising/)]);
    expect(duties("android")).toEqual([expect.stringMatching(/^health: Play Console.*declaration.*advertising/)]);
    expect(duties("windows")).toEqual([]);
  });

  test("widgets reach the runtime with the widget plugin, which ships only then", () => {
    const build = (widgets?: AkanNativeTarget["widgets"]) =>
      NativeConfig.build({
        appPath: "/repo/apps/portal",
        target: { ...adminTarget, ...(widgets ? { widgets } : {}) },
        webDir: "/web",
        contributions: [],
        locales: ["en"],
        platform: "ios",
      }).config;
    const widgets = { kinds: [{ id: "order", name: "Order" }], appGroup: "group.com.example.portal" };
    const config = build(widgets);
    expect(config.widgets).toEqual(widgets);
    expect(config.plugins).toContain("widget");
    expect(config.capabilities?.[0]?.permissions).toContain("widget:default");
    expect(build().widgets).toBeUndefined();
    expect(build().plugins).not.toContain("widget");
    const live = build({ liveActivities: { kinds: ["delivery"] } }).plugins;
    expect(live).toContain("live-activity");
    expect(live).not.toContain("widget");
    expect(build({ controls: [{ id: "light", name: "Light", symbol: "lightbulb", toggle: true }] }).plugins).toContain(
      "widget",
    );
  });

  test("what other apps may send reaches the runtime with its plugin; the page it opens stays with the web app", () => {
    const build = (incoming?: AkanNativeTarget["incoming"], appGroup?: string) =>
      NativeConfig.build({
        appPath: "/repo/apps/portal",
        target: { ...adminTarget, ...(incoming ? { incoming } : {}), ...(appGroup ? { appGroup } : {}) },
        webDir: "/web",
        contributions: [],
        locales: ["en"],
        platform: "android",
      }).config;
    const share = { links: true, files: ["image/*"], maxFiles: 5 };
    const config = build({ page: "/incoming", share });
    expect(config.incoming).toEqual({ share });
    expect(config.plugins).toEqual(expect.arrayContaining(["account", "incoming"]));
    expect(config.plugins).not.toContain("single-instance");
    expect(config.plugins).not.toContain("documents");
    const documents = [{ name: "Board", mime: "application/vnd.acme.board", extensions: ["board"] }];
    const opens = build({ page: "/incoming", documents });
    expect(opens.incoming).toEqual({ documents });
    expect(opens.plugins).toEqual(expect.arrayContaining(["single-instance", "account", "documents", "incoming"]));
    expect(config.appGroup).toBeUndefined();
    expect(build(undefined, "group.com.example").appGroup).toBe("group.com.example");
    expect(build().incoming).toBeUndefined();
    expect(build().plugins).not.toContain("incoming");
    expect(build().plugins).not.toContain("account");
  });

  test("a listed shortcut brings its plugin, and an app without one names nothing of it", () => {
    const build = (more: Partial<AkanNativeTarget> = {}) =>
      NativeConfig.build({
        appPath: "/repo/apps/portal",
        target: { ...adminTarget, ...more },
        webDir: "/web",
        contributions: [],
        locales: ["en"],
        platform: "windows",
      }).config;
    const compose = { id: "compose", title: "New note", url: "/note/new" };
    const listed = build({ shortcuts: [compose, { ...compose, id: "photo", icon: { image: "icons/photo.png" } }] });
    expect(listed.shortcuts).toEqual([
      compose,
      { ...compose, id: "photo", icon: { image: path.resolve("/repo/apps/portal", "icons/photo.png") } },
    ]);
    expect(listed.plugins).toEqual(expect.arrayContaining(["single-instance", "account", "shortcuts"]));

    const pageOnly = build({ plugins: ["shortcuts"] });
    expect(pageOnly.plugins).toEqual(expect.arrayContaining(["single-instance", "account", "shortcuts"]));
    expect(pageOnly.shortcuts).toBeUndefined();

    for (const none of [build(), build({ shortcuts: [] })]) {
      expect(none).not.toHaveProperty("shortcuts");
      expect(none.plugins).not.toContain("shortcuts");
      expect(none.plugins).not.toContain("account");
      expect(none.plugins).not.toContain("single-instance");
    }
  });

  test("the runtime hides the splash once the first page is drawn, unless the app hands that back to the shell", () => {
    const splashOf = (splash: Parameters<typeof NativeConfig.build>[0]["target"]["splash"]) =>
      NativeConfig.build({
        appPath: "/repo/apps/portal",
        target: { ...adminTarget, splash },
        webDir: "/web",
        contributions: [],
        locales: ["en"],
        platform: "ios",
      }).config.splash;
    expect(splashOf(undefined)).toEqual({ autoHide: false });
    expect(splashOf({ autoHide: true, timeout: 3000 })).toEqual({ autoHide: true, timeout: 3000 });
    expect(BASE_PLUGINS).toContain("splash-screen");
  });

  test("push, sounds, privacy and the icon and splash objects reach the runtime, paths from the app folder", () => {
    const { config } = NativeConfig.build({
      appPath: "/repo/apps/portal",
      target: {
        ...adminTarget,
        icon: { image: "assets/icon.png", backgroundColor: "#ffffff" },
        splash: { backgroundColor: { light: "#ffffff", dark: "#000000" }, autoHide: false },
        android: { push: { smallIcon: "assets/noti.png", color: "#ff5a5f", channel: { id: "chat", name: "Chat" } } },
        sounds: ["sounds/ding.wav"],
        ios: {
          push: { senderPhoto: true, pictures: false },
          privacy: { tracking: false, accessedApis: { DiskSpace: ["E174.1"] } },
        },
      },
      webDir: "/web",
      contributions: [],
      locales: ["en"],
      platform: "android",
    });
    const abs = (relative: string) => path.resolve("/repo/apps/portal", relative);
    expect(config.icon).toEqual({ image: abs("assets/icon.png"), backgroundColor: "#ffffff" });
    expect(config.splash).toEqual({ backgroundColor: { light: "#ffffff", dark: "#000000" }, autoHide: false });
    expect(config.push).toEqual({
      ios: { senderPhoto: true, pictures: false },
      android: { smallIcon: abs("assets/noti.png"), color: "#ff5a5f", channel: { id: "chat", name: "Chat" } },
    });
    expect(config.privacy).toEqual({ tracking: false, accessedApis: { DiskSpace: ["E174.1"] } });
    expect(config.sounds).toEqual([abs("sounds/ding.wav")]);
  });

  test("an app id per platform gives each build its own", () => {
    const idOn = (platform: "ios" | "android") =>
      NativeConfig.build({
        appPath: "/repo/apps/portal",
        target: { ...adminTarget, appId: { ios: "com.acme.admin", android: "com.portal.admin" } },
        webDir: "/web",
        contributions: [],
        locales: ["en"],
        platform,
      }).config.app.id;
    expect([idOn("ios"), idOn("android")]).toEqual(["com.acme.admin", "com.portal.admin"]);
  });

  test("the runtime accepts both configs as they are", async () => {
    const root = await makeTempRoot();
    for (const file of ["secrets/google-services.json", "assets/chime.mp3"])
      await mkdir(path.dirname(path.join(root, file)), { recursive: true }).then(() =>
        writeFile(path.join(root, file), file.endsWith(".json") ? googleServicesJson : "x"),
      );
    for (const image of ["assets/icon.png", "assets/splash.png"])
      await writeFile(path.join(root, image), Buffer.from(onePixelPng, "base64"));
    await mkdir(path.join(root, "web"), { recursive: true });
    await writeFile(path.join(root, "web/index.html"), "<html><head></head><body></body></html>");
    const api = await NativeApi.load(repoApp);

    const adminWithEverything: AkanNativeTarget = {
      ...adminTarget,
      updates: { url: "https://updates.example.com/portal", publicKey: updatesKey },
      ios: { ...adminTarget.ios, privacy: { tracking: false } },
      android: { ...adminTarget.android, push: { smallIcon: "assets/icon.png", color: "#ff5a5f" } },
    };
    for (const target of [minimalTarget, adminWithEverything]) {
      const { config } = NativeConfig.build({
        appPath: root,
        env: "main",
        target,
        webDir: path.join(root, "web"),
        contributions: [],
        locales: ["en", "ko"],
        platform: "android",
      });
      expect(api.validateConfig(config, { appDir: root })).toEqual([]);
    }
  });

  test("ships the app's own native plugins by folder and names each by its id in the capability", async () => {
    const root = await makeTempRoot();
    const kiosk = await writeManifest(path.join(root, "native", "kiosk"), "kiosk");
    await writeManifest(path.join(root, "vendor", "led-panel"), "led-panel");
    const { config } = NativeConfig.build({
      appPath: root,
      target: {
        ...minimalTarget,
        permissions: [],
        plugins: ["./vendor/led-panel"],
        deepLinks: undefined,
        android: undefined,
      },
      webDir: path.join(root, "web"),
      contributions: [],
      locales: ["en"],
      platform: "macos",
      nativePlugins: [{ id: "kiosk", dir: kiosk, owner: "apps/board" }],
    });

    expect(config.plugins).toEqual([...BASE_PLUGINS, "./vendor/led-panel", kiosk]);
    expect(config.capabilities?.[0]?.permissions).toEqual([...BASE_PLUGINS, "led-panel", "kiosk"].map(permissionOf));
    await mkdir(path.join(root, "web"), { recursive: true });
    await writeFile(path.join(root, "web/index.html"), "<html><head></head><body></body></html>");
    const api = await NativeApi.load(repoApp);
    expect(api.validateConfig(config, { appDir: root })).toEqual([]);
  });

  test("ships a native/ folder once when the target also lists it by path or by id", async () => {
    const root = await makeTempRoot();
    const kiosk = await writeManifest(path.join(root, "native", "kiosk"), "kiosk");
    const { config } = NativeConfig.build({
      appPath: root,
      target: {
        ...minimalTarget,
        permissions: [],
        plugins: ["./native/kiosk/", "kiosk", "haptics"],
        deepLinks: undefined,
        android: undefined,
      },
      webDir: path.join(root, "web"),
      contributions: [],
      locales: ["en"],
      platform: "macos",
      nativePlugins: [{ id: "kiosk", dir: kiosk, owner: "apps/board" }],
    });

    expect(config.plugins).toEqual([...BASE_PLUGINS, kiosk]);
  });

  test("hands an unattended app's settings on: page recovery, a kiosk window, screen capture, Android autoplay and its target", async () => {
    const root = await makeTempRoot();
    const { config } = NativeConfig.build({
      appPath: root,
      target: {
        ...minimalTarget,
        permissions: [],
        deepLinks: undefined,
        android: { autoplay: true, targetSdk: 37 },
        desktop: {
          recovery: "reload",
          window: { fullscreen: true, skipTaskbar: true },
          screenCapture: "auto",
          webview2: "standalone",
        },
      },
      webDir: path.join(root, "web"),
      contributions: [],
      locales: ["en"],
      platform: "macos",
      desktopBin: root,
    });

    expect(config.desktop).toEqual({
      recovery: "reload",
      window: { fullscreen: true, skipTaskbar: true },
      screenCapture: "auto",
      webview2: "standalone",
      bin: root,
    });
    expect(config.android).toEqual({
      debugAppIdSuffix: ".debug",
      debugAppNameSuffix: " Dev",
      autoplay: true,
      targetSdk: 37,
    });
    await mkdir(path.join(root, "web"), { recursive: true });
    await writeFile(path.join(root, "web/index.html"), "<html><head></head><body></body></html>");
    expect((await NativeApi.load(repoApp)).validateConfig(config, { appDir: root })).toEqual([]);
  });

  test("a desktop app quits with its last window unless its section says otherwise", () => {
    const build = (desktop?: AkanNativeTarget["desktop"]) =>
      NativeConfig.build({
        appPath: "/repo/apps/minimal",
        target: { ...minimalTarget, permissions: ["push"], ...(desktop ? { desktop } : {}) },
        webDir: "/web",
        contributions: [{ permission: "push", plugins: ["push"] }],
        locales: ["en"],
        platform: "macos",
      }).config;
    expect(build().desktop).toBeUndefined();
    expect(build({ quitOnLastWindowClosed: false }).desktop).toEqual({ quitOnLastWindowClosed: false });
    expect(build().plugins).toContain("push");
  });

  test("a desktop app's own entitlements reach the macOS build, and the runtime accepts them", async () => {
    const root = await makeTempRoot();
    const entitlements = { "com.apple.security.cs.disable-library-validation": true };
    const { config } = NativeConfig.build({
      appPath: root,
      target: {
        ...minimalTarget,
        permissions: [],
        deepLinks: undefined,
        android: undefined,
        desktop: { entitlements },
      },
      webDir: path.join(root, "web"),
      contributions: [],
      locales: ["en"],
      platform: "macos",
    });

    expect(config.native?.macos).toEqual({ entitlements });
    await mkdir(path.join(root, "web"), { recursive: true });
    await writeFile(path.join(root, "web/index.html"), "<html><head></head><body></body></html>");
    expect((await NativeApi.load(repoApp)).validateConfig(config, { appDir: root })).toEqual([]);
  });

  test("a microphone permission gives the shell its usage key with no plugin, and desktop.infoPlist reaches the macOS build", async () => {
    const root = await makeTempRoot();
    const infoPlist = {
      NSMicrophoneUsageDescription: "Talk in meetings.",
      NSCameraUsageDescription: "Join video calls.",
    };
    const { config, warnings } = NativeConfig.build({
      appPath: root,
      target: {
        ...minimalTarget,
        permissions: ["microphone"],
        deepLinks: undefined,
        android: undefined,
        desktop: { infoPlist },
      },
      webDir: path.join(root, "web"),
      contributions: [],
      locales: ["en"],
      platform: "macos",
    });

    expect(warnings).toEqual([]);
    expect(config.permissions).toEqual({ microphone: true });
    expect(config.usageDescriptions).toEqual({
      NSMicrophoneUsageDescription: `${minimalTarget.appName} requires access to the microphone for calls and recordings.`,
    });
    expect(config.native?.macos).toEqual({ infoPlist });
    await mkdir(path.join(root, "web"), { recursive: true });
    await writeFile(path.join(root, "web/index.html"), "<html><head></head><body></body></html>");
    expect((await NativeApi.load(repoApp)).validateConfig(config, { appDir: root })).toEqual([]);
  });

  test("ios.hideFormAccessoryBar reaches the iOS shell next to the dev build's id suffix, and the runtime accepts it", async () => {
    const root = await makeTempRoot();
    const build = (ios?: { hideFormAccessoryBar?: boolean }) =>
      NativeConfig.build({
        appPath: root,
        target: { ...minimalTarget, permissions: [], deepLinks: undefined, android: undefined, ios },
        webDir: path.join(root, "web"),
        contributions: [],
        locales: ["en"],
        platform: "ios",
      }).config;
    const config = build({ hideFormAccessoryBar: true });

    const debugSuffixes = { debugAppIdSuffix: ".debug", debugAppNameSuffix: " Dev" };
    expect(config.ios).toEqual({ ...debugSuffixes, hideFormAccessoryBar: true });
    expect(build().ios).toEqual(debugSuffixes);
    expect(build({ hideFormAccessoryBar: false }).ios).toEqual(debugSuffixes);
    await mkdir(path.join(root, "web"), { recursive: true });
    await writeFile(path.join(root, "web/index.html"), "<html><head></head><body></body></html>");
    expect((await NativeApi.load(repoApp)).validateConfig(config, { appDir: root })).toEqual([]);
  });

  test("an app with updates ships the updates plugin and its settings", () => {
    const updates = { url: "https://releases.example.com/board", publicKey: `${"a".repeat(43)}=`, channel: "pilot" };
    const { config } = NativeConfig.build({
      appPath: "/repo/apps/board",
      target: { ...minimalTarget, permissions: [], deepLinks: undefined, android: undefined, updates },
      webDir: "/web",
      contributions: [],
      locales: ["en"],
      platform: "macos",
    });

    expect(config.plugins).toEqual([...BASE_PLUGINS, "updates"]);
    expect(config.updates).toEqual({ ...updates, target: minimalTarget.name });
  });

  describe("the page's content security policy", () => {
    const build = (
      target: Partial<AkanNativeTarget> = {},
      more: Partial<Parameters<typeof NativeConfig.build>[0]> = {},
    ) =>
      NativeConfig.build({
        appPath: "/repo/apps/minimal",
        target: { ...minimalTarget, ...target },
        webDir: "/web",
        contributions: [],
        locales: ["en"],
        platform: "ios",
        publicEnv: cloudEnv,
        ...more,
      }).config.security?.csp as Record<string, string[]> | string | undefined;

    test("lets a local build reach the dev server on any port, and a carried server on loopback", () => {
      const local = build({}, { publicEnv: { AKAN_PUBLIC_ENV: "local" } }) as Record<string, string[]>;
      expect(local["connect-src"]).toEqual([
        ...(APP_CSP["connect-src"] ?? []),
        "http://localhost:*",
        "ws://localhost:*",
      ]);
      expect(local["script-src"]).toEqual(["'self'", "'wasm-unsafe-eval'"]);
      const desktopServer = { dir: "/srv", entry: "main.js", env: {} };
      const carried = build({}, { platform: "macos", desktopServer }) as Record<string, string[]>;
      expect(carried["connect-src"]).toContain("http://127.0.0.1:*");
      expect(carried["connect-src"]).toContain("ws://127.0.0.1:*");
    });

    test("a dev page under the default policy reaches the dev gateway's socket, on this computer or over the LAN", () => {
      const csp = build({}, { publicEnv: { AKAN_PUBLIC_ENV: "local" } });
      const devPolicy = (wsOrigin?: string) => {
        const { html } = rewriteDevHtml(
          '<!doctype html><html><head><meta charset="utf-8"></head><body><script type="module" src="/_akan/client/main.js"></script></body></html>',
          {
            platform: "ios",
            port: 4321,
            hmrPath: "/_akan/hmr",
            wsPaths: ["/ws"],
            ...(wsOrigin ? { wsOrigin } : {}),
            csp,
          },
        );
        const content = /http-equiv="Content-Security-Policy" content="([^"]*)"/.exec(html)?.[1] ?? "";
        return parseCsp(content.replace(/&quot;/g, '"').replace(/&amp;/g, "&"));
      };

      const loopback = devPolicy();
      expect(loopback.get("connect-src")).toEqual(
        expect.arrayContaining(["'self'", "http://localhost:*", "ws://localhost:*", "ws://127.0.0.1:4321"]),
      );
      expect(loopback.get("script-src")).toEqual(expect.arrayContaining(["'self'", "blob:"]));
      const lan = devPolicy("ws://192.168.0.12:4321");
      expect(lan.get("connect-src")).toEqual(
        expect.arrayContaining(["'self'", "ws://192.168.0.12:4321", "http://192.168.0.12:4321"]),
      );
      expect(lan.get("object-src")).toEqual(["'none'"]);
    });

    test("reaches any https or wss origin and loads https images, media, fonts and stylesheets, while scripts stay the app's", () => {
      const csp = build() as Record<string, string[]>;
      expect(csp["connect-src"]).toEqual(["'self'", "blob:", "data:", "https:", "wss:"]);
      for (const directive of ["img-src", "media-src", "font-src"]) expect(csp[directive]).toContain("https:");
      expect(csp["style-src"]).toEqual(["'self'", "'unsafe-inline'", "https:"]);
      expect(csp["script-src"]).toEqual(["'self'", "'wasm-unsafe-eval'"]);
    });

    test("names a pinned AKAN_PUBLIC_SERVER_URL only when it is plain http", () => {
      const connect = (url: string) =>
        (build({}, { publicEnv: { ...cloudEnv, AKAN_PUBLIC_SERVER_URL: url } }) as Record<string, string[]>)[
          "connect-src"
        ];
      expect(connect("https://api.example.com/x")).toEqual(["'self'", "blob:", "data:", "https:", "wss:"]);
      expect(connect("http://192.168.0.5:8080/api")).toEqual([
        "'self'",
        "blob:",
        "data:",
        "https:",
        "wss:",
        "http://192.168.0.5:8080",
        "ws://192.168.0.5:8080",
      ]);
    });

    test("a directive map adds to the default, a string replaces it, and false ships none", () => {
      const added = build({
        csp: { "script-src": "https://sdk.example.com", "object-src": ["https://embed.example.com"] },
      }) as Record<string, string[]>;
      expect(added["script-src"]).toEqual(["'self'", "'wasm-unsafe-eval'", "https://sdk.example.com"]);
      expect(added["object-src"]).toEqual(["https://embed.example.com"]);
      expect(build({ csp: "strict" })).toBe("strict");
      expect(build({ csp: false })).toBeUndefined();
    });

    test("a directive the default lacks starts from its CSP fallback, so the bundle and init.js still run", () => {
      const csp = build({
        csp: {
          "script-src": "https://sdk.example.com",
          "script-src-elem": ["https://cdn.example.com"],
          "style-src-attr": "https://styles.example.com",
          "manifest-src": ["https://manifest.example.com"],
          "upgrade-insecure-requests": [],
        },
      }) as Record<string, string[]>;
      expect(csp["script-src-elem"]).toEqual([
        "'self'",
        "'wasm-unsafe-eval'",
        "https://sdk.example.com",
        "https://cdn.example.com",
      ]);
      expect(csp["style-src-attr"]).toEqual(["'self'", "'unsafe-inline'", "https:", "https://styles.example.com"]);
      expect(csp["manifest-src"]).toEqual(["'self'", "https://manifest.example.com"]);
      expect(csp["upgrade-insecure-requests"]).toEqual([]);

      const page =
        '<html><head><meta charset="utf-8"><script src="/__akan_native/init.js"></script></head><body><script type="module">boot()</script></body></html>';
      expect(parseCsp(buildCsp(csp, page).policy).get("script-src-elem")).toEqual(
        expect.arrayContaining(["'self'", cspHash("boot()")]),
      );
    });

    test("directive names ignore case, and a default-src entry reaches every fetch directive but object-src", () => {
      const csp = build({
        csp: { "Connect-Src": ["https://upload.example.com"], "default-src": "https://cdn.example.com" },
      }) as Record<string, string[]>;
      expect(Object.keys(csp)).not.toContain("Connect-Src");
      expect(csp["connect-src"]).toEqual([
        "'self'",
        "blob:",
        "data:",
        "https:",
        "wss:",
        "https://cdn.example.com",
        "https://upload.example.com",
      ]);
      expect(csp["default-src"]).toEqual(["'self'", "https://cdn.example.com"]);
      for (const directive of ["script-src", "style-src", "img-src", "font-src", "worker-src", "frame-src"])
        expect(csp[directive]).toContain("https://cdn.example.com");
      expect(csp["object-src"]).toEqual(["'none'"]);
      expect(csp["base-uri"]).toEqual(["'self'"]);
    });

    test("refuses an empty policy string and names csp: false", () => {
      expect(() => build({ csp: "" })).toThrow("`csp: false`");
      expect(() => build({ csp: " " })).toThrow("`csp: false`");
    });
  });

  test("opener opens https, mailto and tel links unless the app names its own", () => {
    const opener = (openUrls?: string[]) =>
      NativeConfig.build({
        appPath: "/repo/apps/minimal",
        target: { ...minimalTarget, ...(openUrls ? { openUrls } : {}) },
        webDir: "/web",
        contributions: [],
        locales: ["en"],
        platform: "android",
        publicEnv: cloudEnv,
      }).config.capabilities?.[0]?.permissions.find((permission) => JSON.stringify(permission).includes("opener"));

    expect(opener()).toEqual({
      identifier: "opener:default",
      allow: [{ url: "https://*:*" }, { url: "mailto:*" }, { url: "tel:*" }],
    });
    expect(opener(["https://*.example.com/*"])).toEqual({
      identifier: "opener:default",
      allow: [{ url: "https://*.example.com/*" }],
    });
    expect(opener(["*"])).toBe("opener:default");
  });

  test("an external view opens only the origins native.desktop.externalView lists, and evaluates or types only when it says so", () => {
    const externalView = (setting?: NonNullable<AkanNativeTarget["desktop"]>["externalView"]) => {
      const { config, warnings } = NativeConfig.build({
        appPath: "/repo/apps/minimal",
        target: {
          ...minimalTarget,
          plugins: ["external-view"],
          ...(setting ? { desktop: { externalView: setting } } : {}),
        },
        webDir: "/web",
        contributions: [],
        locales: ["en"],
        platform: "windows",
        publicEnv: cloudEnv,
      });
      const permissions = config.capabilities?.[0]?.permissions.filter((p) =>
        JSON.stringify(p).includes("external-view"),
      );
      const plugin = { spec: "external-view", dir: "/plugins/external-view", manifest: externalViewManifest as never };
      const acl = resolveAcl([{ identifier: "app", permissions: permissions ?? [] }], [plugin], "windows");
      return {
        permissions,
        warnings: warnings.filter((warning) => warning.includes("external-view")),
        open: aclCheck(acl, "external-view", "open").scope?.allow,
        evaluate: aclCheck(acl, "external-view", "evaluate").allowed,
        sendKey: aclCheck(acl, "external-view", "sendKey").allowed,
      };
    };

    expect(externalView()).toEqual({
      permissions: [{ identifier: "external-view:default", allow: [] }],
      warnings: [
        "Native target 'default': external-view opens no origin until native.desktop.externalView.allowOrigins lists one.",
      ],
      open: [],
      evaluate: false,
      sendKey: false,
    });
    expect(
      externalView({
        allowOrigins: ["https://Board.example:443", "http://10.0.0.5:8080"],
        evaluate: true,
        sendKey: true,
      }),
    ).toEqual({
      permissions: [
        {
          identifier: "external-view:default",
          allow: [{ origin: "https://board.example" }, { origin: "http://10.0.0.5:8080" }],
        },
        "external-view:allow-evaluate",
        "external-view:allow-sendKey",
      ],
      warnings: [],
      open: [{ origin: "https://board.example" }, { origin: "http://10.0.0.5:8080" }],
      evaluate: true,
      sendKey: true,
    });
    expect(externalView({ allowOrigins: ["https://b\u00fccher.example"], sendKey: true })).toMatchObject({
      open: [{ origin: "https://xn--bcher-kva.example" }],
      evaluate: false,
      sendKey: true,
    });
    for (const origin of [
      "https://board.example/screen",
      "https://*.example",
      "https://user@board.example",
      "board.example",
      "ftp://board.example",
      "https://board.example?x=1",
    ])
      expect(() => externalView({ allowOrigins: [origin] })).toThrow(
        `native.desktop.externalView.allowOrigins holds "${origin}", which is not an exact http(s) origin`,
      );
  });

  test("an app prints files and raw bytes without a dialog only when native.desktop.print says so", () => {
    const allowed = (print?: NonNullable<AkanNativeTarget["desktop"]>["print"]) => {
      const { config } = NativeConfig.build({
        appPath: "/repo/apps/minimal",
        target: { ...minimalTarget, plugins: ["print"], ...(print ? { desktop: { print } } : {}) },
        webDir: "/web",
        contributions: [],
        locales: ["en"],
        platform: "windows",
        publicEnv: cloudEnv,
      });
      const permissions = config.capabilities?.[0]?.permissions.filter((p) => String(p).startsWith("print:"));
      const plugin = { spec: "print", dir: "/plugins/print", manifest: printManifest as never };
      const acl = resolveAcl([{ identifier: "app", permissions: permissions ?? [] }], [plugin], "windows");
      return printManifest.methods.filter((method) => aclCheck(acl, "print", method).allowed);
    };
    const always = ["open", "openFile", "printers", "send", "toPdf"];
    expect(allowed()).toEqual(always);
    expect(allowed({ sendFile: false })).toEqual(always);
    expect(allowed({ sendFile: true })).toEqual(["open", "openFile", "printers", "send", "sendFile", "toPdf"]);
    expect(allowed({ sendRaw: true })).toEqual(["open", "openFile", "printers", "send", "sendRaw", "toPdf"]);
    expect(allowed({ sendFile: true, sendRaw: true })).toEqual(printManifest.methods);
  });
});

const writeManifest = async (dir: string, id: string) => {
  await mkdir(dir, { recursive: true });
  await writeFile(
    path.join(dir, "native-plugin.json"),
    JSON.stringify({ id, apiVersion: 1, methods: [], events: [], web: null, desktop: null, ios: null, android: null }),
  );
  return dir;
};

const onePixelPng = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFBQIAX8jx0gAAAABJRU5ErkJggg==";

const googleServicesJson = JSON.stringify({
  project_info: { project_number: "1", project_id: "demo", storage_bucket: "demo.appspot.com" },
  client: [
    {
      client_info: { mobilesdk_app_id: "1:1:android:1", android_client_info: { package_name: "com.minimal.dev.app" } },
      api_key: [{ current_key: "demo-key" }],
    },
    {
      client_info: { mobilesdk_app_id: "1:1:android:2", android_client_info: { package_name: "com.portal.admin" } },
      api_key: [{ current_key: "demo-key" }],
    },
  ],
});
