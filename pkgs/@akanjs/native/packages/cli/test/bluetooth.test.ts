import { describe, expect, test } from "bun:test";
import { join, resolve } from "node:path";
import { APP_BACKGROUND, appBackgroundSettings } from "../src/lib/app-background.ts";
import { BASE_PLUGINS } from "../src/lib/app-plugins.ts";
import { sandboxEntitlements } from "../src/lib/macossandbox.ts";
import { appEntitlements } from "../src/lib/macossigning.ts";
import {
  androidPermissions,
  androidPlugins,
  iosEntitlements,
  iosInfoPlist,
  iosPlugins,
  pluginDecls,
} from "../src/lib/native-plugins.ts";
import { APP_PERMISSIONS, type AppPermissionName, appPermissionSettings } from "../src/lib/permissions.ts";
import { projectFromConfig, resolvePlugins } from "../src/lib/project.ts";
import { macosInfoPlistEntries } from "../src/platforms/macos.ts";

const PLUGINS = resolve(import.meta.dir, "../../../plugins");
const settings = (...permissions: AppPermissionName[]) =>
  appPermissionSettings({ permissions, contributions: [], appName: "Till" });
const declared = (...permissions: AppPermissionName[]) => declaredWith([], ...permissions);
const declaredWith = (background: string[], ...permissions: AppPermissionName[]) => {
  const { plugins, usageDescriptions } = settings(...permissions);
  const ids = [...new Set([...BASE_PLUGINS, ...plugins, ...background])];
  const shipped = resolvePlugins(
    PLUGINS,
    ids.map((id) => `./${id}`),
  );
  const android = androidPlugins(shipped);
  const app = { id: "com.akanjs.till", name: "Till", version: "1.0.0" };
  const { config } = projectFromConfig({ app, web: { dir: "web" }, usageDescriptions }, PLUGINS);
  const mac = macosInfoPlistEntries({ config, plugins: shipped });
  return {
    mac,
    rights: { sandbox: sandboxEntitlements(mac), hardened: appEntitlements(mac) },
    on: (os: "macos" | "windows" | "linux") => pluginDecls(shipped, os).bluetooth,
    plist: iosInfoPlist(iosPlugins(shipped), usageDescriptions),
    entitlements: iosEntitlements("com.akanjs.till", iosPlugins(shipped), []),
    asked: androidPermissions(android),
    xml: android.flatMap(({ native }) => [native.manifestXml ?? "", native.applicationXml ?? ""]).join("\n"),
  };
};

describe("the bluetooth permission", () => {
  test("brings the plugin and the text iOS shows, without which the system ends the app", () => {
    expect(settings("bluetooth")).toMatchObject({ plugins: ["bluetooth"], permissions: {}, warnings: [] });
    expect(declared("bluetooth").plist.NSBluetoothAlwaysUsageDescription).toBe(
      "Till requires access to Bluetooth to connect to your devices.",
    );
  });

  test("macOS: the same text, the right to it in the App Sandbox, and no list of the system's own", () => {
    const { mac, rights, on } = declared("bluetooth");
    expect(mac.NSBluetoothAlwaysUsageDescription).toBe("Till requires access to Bluetooth to connect to your devices.");
    expect(rights.sandbox["com.apple.security.device.bluetooth"]).toBe(true);
    //? The hardened runtime has no right for Bluetooth: Apple names it for the sandbox only.
    expect(rights.hardened).not.toHaveProperty("com.apple.security.device.bluetooth");
    expect(on("macos")).toMatchObject({ coalesce: ["devices"] });
    expect(on("macos")).not.toMatchObject({ methods: expect.arrayContaining(["pickDevice"]) });
  });

  test("Windows and Linux: the methods of macOS", () => {
    const { on } = declared("bluetooth");
    expect([on("windows"), on("linux")]).toEqual([on("macos"), on("macos")]);
  });

  test("Android: no location from 12 on, and phones without Bluetooth still find the app", () => {
    const { asked, xml } = declared("bluetooth");
    expect(asked).toContain("android.permission.BLUETOOTH_CONNECT");
    expect(asked).not.toContain("android.permission.ACCESS_FINE_LOCATION");
    const lines = xml.split("\n").map((line) => line.trim());
    expect(lines.filter((line) => /LOCATION|_SCAN/.test(line))).toEqual([
      '<uses-permission android:name="android.permission.ACCESS_FINE_LOCATION" android:maxSdkVersion="30" />',
      '<uses-permission android:name="android.permission.BLUETOOTH_SCAN" android:usesPermissionFlags="neverForLocation" />',
    ]);
    const features = lines.filter((line) => line.startsWith("<uses-feature"));
    expect(features).toHaveLength(3);
    for (const feature of features) expect(feature).toContain('android:required="false"');
  });

  test("an app that does not name it declares nothing of it, whatever else it names", () => {
    const others = (Object.keys(APP_PERMISSIONS) as AppPermissionName[]).filter((name) => name !== "bluetooth");
    expect(JSON.stringify([settings(...others), declared(...others)])).not.toMatch(/bluetooth/i);
  });
});

describe('the background "bluetooth"', () => {
  const { plugins } = appBackgroundSettings(["bluetooth"]);
  const kept = declaredWith(plugins, "bluetooth");
  const plain = declared("bluetooth");

  test("iOS: the mode in which the system starts the app for its device", () => {
    expect(kept.plist).toEqual({ ...plain.plist, UIBackgroundModes: ["bluetooth-central"] });
    expect(kept.entitlements).toEqual(plain.entitlements);
  });

  test("Android: a service with its notice, and what starts it again after the phone or the app", () => {
    expect(kept.asked.filter((name) => !plain.asked.includes(name))).toEqual(
      ["FOREGROUND_SERVICE", "FOREGROUND_SERVICE_CONNECTED_DEVICE", "POST_NOTIFICATIONS", "RECEIVE_BOOT_COMPLETED"]
        .concat("WAKE_LOCK")
        .map((name) => `android.permission.${name}`),
    );
    expect(kept.xml).toContain('android:foregroundServiceType="connectedDevice"');
    expect(kept.xml).toContain("android.intent.action.BOOT_COMPLETED");
    expect(kept.xml).not.toMatch(/exported="true"/);
  });

  test("an app that connects on the screen alone declares none of it", () => {
    expect(plain.plist).not.toHaveProperty("UIBackgroundModes");
    expect(plain.xml).not.toMatch(/<service|<receiver/);
    expect(JSON.stringify(plain.asked)).not.toMatch(/FOREGROUND_SERVICE|BOOT_COMPLETED/);
  });

  test("a release says what each store asks for it", () => {
    expect(APP_BACKGROUND.bluetooth.duties.ios).toContain("bluetooth-central");
    expect(APP_BACKGROUND.bluetooth.duties.android).toContain("connected device service");
  });
});
