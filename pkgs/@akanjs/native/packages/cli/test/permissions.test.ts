import { describe, expect, test } from "bun:test";
import { appPlugins, BASE_PLUGINS, singleInstanceNeeds } from "../src/lib/app-plugins.ts";
import { appEntitlements } from "../src/lib/macossigning.ts";
import { iosInfoPlist } from "../src/lib/native-plugins.ts";
import {
  androidFeaturesFor,
  androidPermissionsFor,
  appPermissionSettings,
  permissionPlist,
  usagePlistKeys,
  validatePermissions,
} from "../src/lib/permissions.ts";
import { macosInfoPlistEntries } from "../src/platforms/macos.ts";

describe("app permissions (plugins.md C8)", () => {
  test("validation", () => {
    expect(validatePermissions(undefined)).toEqual({});
    expect(validatePermissions({ camera: true, microphone: "Record voice notes." })).toEqual({
      camera: true,
      microphone: "Record voice notes.",
    });
    for (const bad of [[], "camera", { contacts: true }, { camera: false }, { camera: "  " }, { location: 1 }]) {
      expect(() => validatePermissions(bad)).toThrow();
    }
  });

  test("Info.plist texts per platform; macOS has no web location", () => {
    const config = { camera: true as const, microphone: "Record voice notes.", location: "Find stores near you." };
    expect(permissionPlist(config, "ios", "Notes")).toEqual({
      NSCameraUsageDescription: "Notes requires access to the camera to take photos.",
      NSMicrophoneUsageDescription: "Record voice notes.",
      NSLocationWhenInUseUsageDescription: "Find stores near you.",
    });
    expect(permissionPlist(config, "macos", "Notes")).toEqual({
      NSCameraUsageDescription: "Notes requires access to the camera to take photos.",
      NSMicrophoneUsageDescription: "Record voice notes.",
    });
    expect(permissionPlist({}, "ios", "Notes")).toEqual({});
    for (const platform of ["ios", "macos"] as const)
      expect(permissionPlist({ speech: true }, platform, "Notes")).toEqual({
        NSSpeechRecognitionUsageDescription: "Notes requires speech recognition to turn speech into text.",
      });
    expect(permissionPlist({ microphone: true, location: true }, "ios", "Notes")).toEqual({
      NSMicrophoneUsageDescription: "Notes requires access to the microphone for calls and recordings.",
      NSLocationWhenInUseUsageDescription: "Notes requires access to the location to get the user's location.",
    });
    expect(androidPermissionsFor({ speech: true })).toEqual([]);
  });

  test("usage texts go by Apple's real Info.plist keys, not NS + the description name", () => {
    expect(
      usagePlistKeys({
        cameraUsageDescription: "camera",
        photoAddUsageDescription: "add",
        photoUsageDescription: "read",
        locationAlwaysUsageDescription: "always",
      }),
    ).toEqual({
      NSCameraUsageDescription: "camera",
      NSPhotoLibraryAddUsageDescription: "add",
      NSPhotoLibraryUsageDescription: "read",
      NSLocationAlwaysAndWhenInUseUsageDescription: "always",
      NSLocationAlwaysUsageDescription: "always",
    });
    expect(usagePlistKeys({ bluetoothAlwaysUsageDescription: "ble" })).toEqual({
      NSBluetoothAlwaysUsageDescription: "ble",
    });
  });

  test("a named permission brings the table's plugin and texts, or what the app's own plugin claims", () => {
    expect(
      appPermissionSettings({ permissions: ["camera", "speech", "push"], contributions: [], appName: "Notes" }),
    ).toEqual({
      plugins: ["camera", "push"],
      usageDescriptions: {
        NSCameraUsageDescription: "Notes requires access to the camera to take photos.",
        NSPhotoLibraryAddUsageDescription: "Notes requires access to the photo library to take photos.",
        NSPhotoLibraryUsageDescription: "Notes requires access to the photo library to take photos.",
        NSMicrophoneUsageDescription: "Notes requires access to the microphone to recognize speech.",
        NSSpeechRecognitionUsageDescription: "Notes requires speech recognition to turn speech into text.",
      },
      permissions: { microphone: true, speech: true },
      infoPlist: {},
      entitlements: {},
      androidManifest: [],
      warnings: [],
    });
    expect(appPermissionSettings({ permissions: ["barcode"], contributions: [], appName: "Notes" })).toMatchObject({
      plugins: ["barcode"],
      usageDescriptions: { NSCameraUsageDescription: "Notes requires access to the camera to scan codes." },
      permissions: { camera: true },
      warnings: [],
    });
    const cameraTexts = (["barcode camera", "camera barcode"] as const).map(
      (names) =>
        appPermissionSettings({
          permissions: names.split(" ") as ("barcode" | "camera")[],
          contributions: [],
          appName: "Notes",
        }).usageDescriptions.NSCameraUsageDescription,
    );
    for (const text of cameraTexts) {
      expect(text).toContain("to take photos.");
      expect(text).toContain("to scan codes.");
    }
    const claimed = appPermissionSettings({
      permissions: ["camera", "contacts"],
      contributions: [
        {
          permission: "camera",
          usageDescriptions: { cameraUsageDescription: "$(PRODUCT_NAME) scans receipts." },
          infoPlist: { UIRequiresFullScreen: true },
          entitlements: { "aps-environment": "production" },
          androidPermissions: ["CAMERA", "CAMERA"],
          androidFeatures: ["android.hardware.camera"],
        },
      ],
      appName: "Notes",
    });
    expect(claimed).toMatchObject({
      plugins: ["contacts"],
      usageDescriptions: {
        NSCameraUsageDescription: "Notes scans receipts.",
        NSContactsUsageDescription: "Notes requires access to the contacts to find people you know.",
      },
      permissions: {},
      infoPlist: { UIRequiresFullScreen: true },
      entitlements: { "aps-environment": "production" },
      androidManifest: [
        '<uses-permission android:name="android.permission.CAMERA" />',
        '<uses-feature android:name="android.hardware.camera" android:required="false" />',
      ],
      warnings: ["Permission 'camera' has no native plugin yet; the app ships without it."],
    });
  });

  test("the plugins an app ships: single-instance for a URL scheme or a carried server, each feature's own", () => {
    const none = {
      deepLinkSchemes: false,
      desktopServer: false,
      updates: false,
      widgets: false,
      liveActivities: false,
      localNetwork: false,
    };
    expect(appPlugins(none, [], [])).toEqual([...BASE_PLUGINS]);
    expect(appPlugins({ ...none, deepLinkSchemes: true }, ["camera"], ["iap", "camera"])).toEqual([
      ...BASE_PLUGINS,
      "single-instance",
      "camera",
      "iap",
    ]);
    expect(
      appPlugins(
        {
          deepLinkSchemes: false,
          desktopServer: true,
          updates: true,
          widgets: true,
          liveActivities: true,
          localNetwork: true,
          incoming: true,
        },
        ["push"],
        ["./native/kiosk"],
      ),
    ).toEqual([
      ...BASE_PLUGINS,
      "push",
      "single-instance",
      "updates",
      "widget",
      "live-activity",
      "local-network",
      "account",
      "incoming",
      "./native/kiosk",
    ]);
    const kept = ["account", "documents"];
    expect(appPlugins({ ...none, incoming: true, documents: true }, [], [])).toEqual([
      ...BASE_PLUGINS,
      "single-instance",
      ...kept,
      "incoming",
    ]);
    expect(appPlugins(none, [], ["file-picker", "documents"])).toEqual([...BASE_PLUGINS, ...kept, "file-picker"]);
    expect(appPlugins({ ...none, shortcuts: true }, [], [])).toEqual([
      ...BASE_PLUGINS,
      "single-instance",
      "account",
      "shortcuts",
    ]);
    expect(singleInstanceNeeds({ deepLinkSchemes: true, desktopServer: true })).toEqual(["deepLinks", "desktopServer"]);
    expect(singleInstanceNeeds({ deepLinkSchemes: false, desktopServer: false, documents: true })).toEqual([
      "documents",
    ]);
    expect(singleInstanceNeeds({ deepLinkSchemes: false, desktopServer: false })).toEqual([]);
  });

  test("macOS: the permissions' keys take usageDescriptions' texts, then the app's infoPlist goes over everything", () => {
    const config = {
      app: { name: "Notes" },
      permissions: { microphone: true, speech: true },
      usageDescriptions: { NSMicrophoneUsageDescription: "Talk in meetings.", NSContactsUsageDescription: "Unused." },
      native: { macos: { infoPlist: { NSSpeechRecognitionUsageDescription: "Dictate notes.", LSUIElement: false } } },
    } as never;
    const entries = macosInfoPlistEntries({ config, plugins: [] });
    expect(entries).toEqual({
      NSMicrophoneUsageDescription: "Talk in meetings.",
      NSSpeechRecognitionUsageDescription: "Dictate notes.",
      LSUIElement: false,
    });
    expect(appEntitlements(entries)["com.apple.security.device.audio-input"]).toBe(true);
    const owned = {
      app: { name: "Notes" },
      permissions: {},
      usageDescriptions: {},
      native: { macos: { infoPlist: { CFBundleIdentifier: "x" } } },
    };
    expect(() => macosInfoPlistEntries({ config: owned as never, plugins: [] })).toThrow("CFBundleIdentifier");
  });

  test("Android permissions and optional hardware features", () => {
    expect(androidPermissionsFor({ microphone: true, location: true })).toEqual([
      "android.permission.RECORD_AUDIO",
      "android.permission.MODIFY_AUDIO_SETTINGS",
      "android.permission.ACCESS_COARSE_LOCATION",
      "android.permission.ACCESS_FINE_LOCATION",
    ]);
    expect(androidFeaturesFor({ camera: true })).toEqual([
      '<uses-feature android:name="android.hardware.camera" android:required="false" />',
    ]);
  });

  test("app texts override plugin defaults; usageDescriptions override both", () => {
    const plugin = {
      plugin: { manifest: { id: "camera" } },
      native: { infoPlist: { NSCameraUsageDescription: "Take photos with the camera." } },
    } as never;
    expect(iosInfoPlist([plugin], {}, { NSCameraUsageDescription: "Scan receipts." })).toEqual({
      NSCameraUsageDescription: "Scan receipts.",
    });
    expect(
      iosInfoPlist([plugin], { NSCameraUsageDescription: "Final." }, { NSCameraUsageDescription: "Scan receipts." }),
    ).toEqual({ NSCameraUsageDescription: "Final." });
  });
});
