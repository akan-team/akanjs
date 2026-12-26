import { describe, expect, test } from "bun:test";
import { join, resolve } from "node:path";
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
const declared = (...permissions: AppPermissionName[]) => {
  const { plugins, usageDescriptions } = settings(...permissions);
  const shipped = [...BASE_PLUGINS, ...plugins].flatMap((id) => resolvePlugins(join(PLUGINS, id), ["."]));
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
    xml: android.map(({ native }) => native.manifestXml ?? "").join("\n"),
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

  test("Linux: the methods of macOS, and no word of it on Windows yet", () => {
    const { on } = declared("bluetooth");
    expect(on("linux")).toEqual(on("macos"));
    expect(on("windows")).toMatchObject({ methods: [] });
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
