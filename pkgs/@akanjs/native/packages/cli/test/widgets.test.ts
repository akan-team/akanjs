import { describe, expect, test } from "bun:test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type AkanNativeConfig, validateConfig } from "../src/api.ts";
import {
  androidStringText,
  androidWidgetCells,
  androidWidgetClasses,
  androidWidgetProviderXml,
  androidWidgetReceiverXml,
} from "../src/lib/android-widgets.ts";
import { appExtensionEntries, appIosEntitlements } from "../src/lib/app-group.ts";
import { extensionInfoPlist } from "../src/lib/ios-extension.ts";
import type { ResolvedConfig } from "../src/lib/project.ts";
import { widgetExtension } from "../src/lib/widget-extension.ts";
import { swiftString, swiftWidgetBundle, widgetConfigProblems } from "../src/lib/widgets.ts";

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
    expect(widgetConfigProblems({})).toEqual(["widgets needs kinds, liveActivities or controls: none is declared"]);
    expect(widgetConfigProblems({ kinds: [] })).toEqual([
      "widgets needs kinds, liveActivities or controls: none is declared",
    ]);
    expect(widgetConfigProblems({ liveActivities: { kinds: ["delivery"], frequentUpdates: true } })).toEqual([]);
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
    const tooMany =
      "widgets declares 11 widgets (kinds, controls and the Live Activity), more than the 10 one extension holds";
    expect(widgetConfigProblems({ kinds: eleven })).toEqual([tooMany]);
    expect(widgetConfigProblems({ kinds: eleven.slice(1), liveActivities: { kinds: ["a"] } })).toEqual([tooMany]);
    expect(
      widgetConfigProblems({
        controls: [
          { id: "light", name: "Light", symbol: "lightbulb", toggle: true },
          { id: "scan", name: "Scan", symbol: "qrcode", url: "app://scan" },
          { id: "light", name: " ", symbol: "", toggle: true, url: "nope" },
        ],
      }),
    ).toEqual([
      "widgets.controls[2].id light is declared twice",
      "widgets.controls[2].name is required",
      "widgets.controls[2].symbol is required",
      'widgets.controls[2].url must be a URL such as "myapp://scan"',
      "widgets.controls[2]: a toggle cannot open a url",
    ]);
    expect(
      widgetConfigProblems({
        kinds: [{ id: "order", name: "Order" }],
        controls: [{ id: "order", name: "Order", symbol: "bag" }],
      }),
    ).toEqual(["widgets.controls: order is also a widget kind, and the page could not tell their taps apart"]);
    expect(
      widgetConfigProblems({ liveActivities: { kinds: ["a", "a", "1"], frequentUpdates: "yes" as never } }),
    ).toEqual([
      "widgets.liveActivities.kinds[1] a is declared twice",
      'widgets.liveActivities.kinds[2] must be a letter, then letters, digits, "-" or "_" (got "1")',
      "widgets.liveActivities.frequentUpdates must be true or false",
    ]);
    expect(widgetConfigProblems({ liveActivities: { kinds: [] } })).toEqual([
      "widgets.liveActivities.kinds must have 1 to 32 kinds (got 0)",
    ]);
    expect(widgetConfigProblems({ liveActivities: { kinds: ["a"] }, images: { logo: "public/logo.png" } })).toEqual([]);
    expect(
      widgetConfigProblems({ liveActivities: { kinds: ["a"] }, images: { "a b": "x.png", logo: "logo.jpg" } }),
    ).toEqual([
      'widgets.images: "a b" takes letters, digits, - and _ only',
      'widgets.images.logo must be a path to a .png file (got "logo.jpg")',
    ]);
    expect(widgetConfigProblems({ liveActivities: { kinds: ["a"] }, images: ["logo.png"] as never })).toEqual([
      "widgets.images must map a name to a .png path",
    ]);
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
    expect(swift).not.toContain("AkanLiveActivityWidget");
    const activities = swiftWidgetBundle({ liveActivities: { kinds: ["delivery"] } });
    expect(activities).toContain("    var body: some Widget {\n        AkanLiveActivityWidget()\n    }");
    expect(activities).not.toContain("AkanNativeWidget0");
    const controls = swiftWidgetBundle({
      controls: [
        { id: "light", name: "Light", symbol: "lightbulb", toggle: true },
        { id: "scan", name: "Scan", symbol: "qrcode", url: "app://scan" },
        { id: "ping", name: "Ping", symbol: "bell" },
      ],
    });
    expect(controls).toContain('akanControlToggle(id: "light", name: "Light", symbol: "lightbulb")');
    expect(controls).toContain('akanControlLink(id: "scan", name: "Scan", symbol: "qrcode", url: "app://scan")');
    expect(controls).toContain('akanControlButton(id: "ping", name: "Ping", symbol: "bell")');
    expect(controls).toContain(
      "        AkanNativeControl0()\n        AkanNativeControl1()\n        AkanNativeControl2()\n",
    );
  });

  test("the extension's Info.plist matches the app's versions and names the App Group", () => {
    const plist = extensionInfoPlist(
      {
        appId: "com.akanjs.w.debug",
        displayName: "W Dev",
        version: "1.2.0",
        build: "7",
        languages: { CFBundleDevelopmentRegion: "ko", CFBundleLocalizations: ["ko", "en"] },
        minimumOs: "18.4",
        device: true,
        buildEnvironment: { DTSDKName: "iphoneos26.5" },
      },
      widgetExtension(
        { kinds },
        { appGroup: "group.com.akanjs.w.debug", appDir: "/app", pluginIds: new Set(["widget"]) },
      ),
    );
    expect(plist).toMatchObject({
      CFBundleDevelopmentRegion: "ko",
      CFBundleLocalizations: ["ko", "en"],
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
    expect(appExtensionEntries(config, "com.akanjs.w")).toEqual({
      AkanNativeAppGroup: "group.shared",
      AkanNativeWidgetKinds: ["order"],
    });
    const live = { widgets: { liveActivities: { kinds: ["delivery"], frequentUpdates: true } } } as ResolvedConfig;
    expect(appExtensionEntries(live, "com.akanjs.w")).toEqual({
      AkanNativeAppGroup: "group.com.akanjs.w",
      AkanNativeWidgetKinds: [],
      AkanNativeActivityKinds: ["delivery"],
      NSSupportsLiveActivities: true,
      NSSupportsLiveActivitiesFrequentUpdates: true,
    });
    const none = { native: { ios: { entitlements: { other: true } } } } as unknown as ResolvedConfig;
    expect(appIosEntitlements(none, "com.akanjs.w")).toEqual({ other: true });
    expect(appExtensionEntries(none, "com.akanjs.w")).toEqual({});
  });
});

describe("android widget parts", () => {
  test("one receiver class per kind, the kind in its meta-data, the cells from its smallest home screen size", () => {
    expect(androidWidgetCells({ id: "a", name: "A" })).toEqual({ width: 2, height: 2 });
    expect(androidWidgetCells({ id: "a", name: "A", families: ["medium", "large"] })).toEqual({ width: 4, height: 2 });
    expect(androidWidgetCells({ id: "a", name: "A", families: ["large", "circular"] })).toEqual({
      width: 4,
      height: 4,
    });
    expect(androidWidgetReceiverXml({ id: "order", name: "Order" }, 1)).toBe(
      '<receiver android:name="com.akanjs.generated.AkanWidget1" android:exported="true" android:label="@string/akan_widget_1_label">' +
        '<intent-filter><action android:name="android.appwidget.action.APPWIDGET_UPDATE" /></intent-filter>' +
        '<meta-data android:name="android.appwidget.provider" android:resource="@xml/akan_widget_1" />' +
        '<meta-data android:name="com.akanjs.widget.kind" android:value="order" /></receiver>',
    );
    expect(androidStringText(`Tom's <"Jerry"> \\ & co`)).toBe("Tom\\'s &lt;\\&quot;Jerry\\&quot;&gt; \\\\ &amp; co");
    expect(androidStringText("@home")).toBe("\\@home");
    const provider = androidWidgetProviderXml({ id: "order", name: "Order", families: ["medium"] }, 0);
    expect(provider).toContain('android:minWidth="250dp"');
    expect(provider).toContain('android:minHeight="110dp"');
    expect(provider).toContain('android:targetCellWidth="4"');
    expect(provider).toContain('android:description="@string/akan_widget_0_description"');
    expect(androidWidgetClasses([kinds[0]!, kinds[0]!])).toBe(
      "package com.akanjs.generated\n\nclass AkanWidget0 : com.akanjs.plugins.widget.AkanWidgetProvider()\n" +
        "class AkanWidget1 : com.akanjs.plugins.widget.AkanWidgetProvider()\n",
    );
  });
});
