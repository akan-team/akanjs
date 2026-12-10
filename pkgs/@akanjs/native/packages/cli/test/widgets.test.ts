import { describe, expect, test } from "bun:test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type AkanNativeConfig, validateConfig } from "../src/api.ts";
import type { ResolvedConfig } from "../src/lib/project.ts";
import { swiftString, swiftWidgetBundle, widgetConfigProblems, widgetExtensionInfoPlist } from "../src/lib/widgets.ts";
import { appIosEntitlements, appWidgetEntries } from "../src/platforms/ios-widgets.ts";

const base: AkanNativeConfig = {
  app: { id: "com.akanjs.w", name: "W", version: "1.0.0" },
  web: { dir: "dist" },
};
const kinds = [{ id: "order", name: "Order" }];

describe("widgets config", () => {
  test("a valid config passes the app's validation, a misspelled key does not", () => {
    const appDir = mkdtempSync(join(tmpdir(), "akan-widgets-"));
    expect(validateConfig({ ...base, widgets: { kinds, appGroup: "group.com.akanjs.w" } }, { appDir })).toEqual([]);
    expect(
      validateConfig({ ...base, widgets: { kinds, group: "x" } } as unknown as AkanNativeConfig, { appDir }),
    ).toEqual(["unknown key widgets.group"]);
  });

  test("names each problem", () => {
    expect(widgetConfigProblems(undefined)).toEqual([]);
    expect(widgetConfigProblems({} as never)).toEqual(["widgets.kinds must be a list of kinds"]);
    expect(widgetConfigProblems({ kinds: [] })).toEqual(["widgets.kinds must have 1 to 10 kinds (got 0)"]);
    expect(
      widgetConfigProblems({
        kinds: [
          { id: "order", name: "Order" },
          { id: "order", name: "Again" },
          { id: "9x", name: " " },
          { id: "ok", name: "Ok", families: ["small", "huge" as never] },
        ],
        appGroup: "com.akanjs.w",
      }),
    ).toEqual([
      "widgets.kinds[1].id order is declared twice",
      'widgets.kinds[2].id must be a letter, then letters, digits, "-" or "_" (got "9x")',
      "widgets.kinds[2].name is required",
      'widgets.kinds[3].families: "huge" is not one of small, medium, large, circular, rectangular, inline',
      'widgets.appGroup must look like "group.com.example.app" (got "com.akanjs.w")',
    ]);
    const eleven = Array.from({ length: 11 }, (_, i) => ({ id: `k${i}`, name: "K" }));
    expect(widgetConfigProblems({ kinds: eleven })).toEqual(["widgets.kinds must have 1 to 10 kinds (got 11)"]);
  });
});

describe("widget extension inputs", () => {
  test("the generated bundle has one Widget per kind, strings as Swift literals", () => {
    const swift = swiftWidgetBundle({
      kinds: [
        { id: "order", name: 'Your "order"', description: "Line\nnext", families: ["small"] },
        { id: "stats", name: "Stats" },
      ],
    });
    expect(swift).toContain(
      'akanWidgetConfiguration(kind: "order", name: "Your \\"order\\"", description: "Line\\nnext", families: ["small"])',
    );
    expect(swift).toContain(
      'akanWidgetConfiguration(kind: "stats", name: "Stats", description: "", families: ["small", "medium", "circular", "rectangular", "inline"])',
    );
    expect(swift).toContain("        AkanNativeWidget0()\n        AkanNativeWidget1()\n");
    expect(swiftString("a\u0001\\é")).toBe('"a\\u{1}\\\\é"');
  });

  test("the extension's Info.plist matches the app's versions and names the App Group", () => {
    const plist = widgetExtensionInfoPlist({
      appId: "com.akanjs.w.debug",
      displayName: "W Dev",
      version: "1.2.0",
      build: "7",
      minimumOs: "18.4",
      device: true,
      buildEnvironment: { DTSDKName: "iphoneos26.5" },
      widgets: { kinds },
    });
    expect(plist).toMatchObject({
      CFBundleIdentifier: "com.akanjs.w.debug.widgets",
      CFBundleExecutable: "AkanNativeWidgets",
      CFBundlePackageType: "XPC!",
      CFBundleShortVersionString: "1.2.0",
      CFBundleVersion: "7",
      CFBundleSupportedPlatforms: ["iPhoneOS"],
      DTPlatformName: "iphoneos",
      DTSDKName: "iphoneos26.5",
      NSExtension: { NSExtensionPointIdentifier: "com.apple.widgetkit-extension" },
      AkanNativeAppGroup: "group.com.akanjs.w.debug",
    });
  });

  test("the app gets the group next to the groups it lists, and the plugin's Info.plist entries", () => {
    const config = {
      widgets: { kinds, appGroup: "group.shared" },
      native: { ios: { entitlements: { "com.apple.security.application-groups": ["group.own"], other: true } } },
    } as unknown as ResolvedConfig;
    expect(appIosEntitlements(config, "com.akanjs.w")).toEqual({
      "com.apple.security.application-groups": ["group.own", "group.shared"],
      other: true,
    });
    expect(appWidgetEntries(config, "com.akanjs.w")).toEqual({
      AkanNativeAppGroup: "group.shared",
      AkanNativeWidgetKinds: ["order"],
    });
    const none = { native: { ios: { entitlements: { other: true } } } } as unknown as ResolvedConfig;
    expect(appIosEntitlements(none, "com.akanjs.w")).toEqual({ other: true });
    expect(appWidgetEntries(none, "com.akanjs.w")).toEqual({});
  });
});
