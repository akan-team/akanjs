import { describe, expect, test } from "bun:test";
import { join, resolve } from "node:path";
import { BASE_PLUGINS } from "../src/lib/app-plugins.ts";
import { neededAppId } from "../src/lib/ios-extension.ts";
import {
  androidPermissions,
  androidPlugins,
  iosEntitlements,
  iosInfoPlist,
  iosPlugins,
} from "../src/lib/native-plugins.ts";
import { APP_PERMISSIONS, type AppPermissionName, appPermissionSettings } from "../src/lib/permissions.ts";
import { resolvePlugins } from "../src/lib/project.ts";

const PLUGINS = resolve(import.meta.dir, "../../../plugins");
const settings = (...permissions: AppPermissionName[]) =>
  appPermissionSettings({ permissions, contributions: [], appName: "Till" });
const declared = (...permissions: AppPermissionName[]) => {
  const { plugins, usageDescriptions } = settings(...permissions);
  const shipped = [...BASE_PLUGINS, ...plugins].flatMap((id) => resolvePlugins(join(PLUGINS, id), ["."]));
  const android = androidPlugins(shipped);
  return {
    plist: iosInfoPlist(iosPlugins(shipped), usageDescriptions),
    entitlements: iosEntitlements("com.akanjs.till", iosPlugins(shipped), []),
    asked: androidPermissions(android),
    xml: android.map(({ native }) => native.manifestXml ?? "").join("\n"),
  };
};

describe("the nfc permission", () => {
  test("brings the plugin, the text iOS wants and the right to read tags", () => {
    expect(settings("nfc")).toMatchObject({ plugins: ["nfc"], permissions: {}, warnings: [] });
    const { plist, entitlements } = declared("nfc");
    expect(plist.NFCReaderUsageDescription).toBe("Till requires access to NFC to read and write tags.");
    expect(entitlements["com.apple.developer.nfc.readersession.formats"]).toEqual(["TAG"]);
    expect(neededAppId("com.akanjs.till", entitlements)).toBe("needs the App ID com.akanjs.till with NFC Tag Reading");
  });

  test("Android: phones without NFC still find the app", () => {
    const { asked, xml } = declared("nfc");
    expect(asked).toContain("android.permission.NFC");
    expect(xml).toContain('<uses-feature android:name="android.hardware.nfc" android:required="false" />');
  });

  test("an app that does not name it declares nothing of it, whatever else it names", () => {
    const others = (Object.keys(APP_PERMISSIONS) as AppPermissionName[]).filter((name) => name !== "nfc");
    expect(JSON.stringify([settings(...others), declared(...others)])).not.toMatch(/nfc/i);
  });
});
