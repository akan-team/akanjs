import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { extensionBundleId, extensionInfoPlist, neededAppId } from "../src/lib/ios-extension.ts";
import { iosEntitlements, iosInfoPlist, type NativePlugin } from "../src/lib/native-plugins.ts";
import {
  notificationExtension,
  NOTIFICATIONS_MODULE,
  senderEntitlements,
  senderEntries,
} from "../src/lib/notification-extension.ts";
import type { BuildContext } from "../src/lib/prepare.ts";
import type { IosManifest, ResolvedConfig } from "../src/lib/project.ts";
import { iosExtensions } from "../src/platforms/ios-extensions.ts";

const on: ResolvedConfig["push"] = { ios: { senderPhoto: true } };
const extensionsOf = (push: ResolvedConfig["push"], ids: string[]) => {
  const config = { app: { id: "com.akanjs.w" }, push };
  const plugins = ids.map((id) => ({ plugin: { manifest: { id } } })) as unknown as NativePlugin<IosManifest>[];
  return iosExtensions({ project: { config, appDir: "/app" } } as unknown as BuildContext, plugins);
};

describe("push.ios.pictures", () => {
  test("an app with pushes carries the extension unless it says no, and one without pushes never does", () => {
    for (const push of [undefined, {}, { ios: {} }, { ios: { pictures: true } }]) {
      expect(extensionsOf(push, ["push"])).toHaveLength(1);
    }
    expect(extensionsOf({ ios: { pictures: false } }, ["push"])).toEqual([]);
    expect(extensionsOf(undefined, ["widget"])).toEqual([]);
    expect(() => extensionsOf({ ios: { pictures: true } }, ["widget"])).toThrow(
      'push.ios.pictures needs the push plugin: add "push" to plugins',
    );
  });

  test("only an extension no setting asks for may be missing from a build", () => {
    const missingOf = (push: ResolvedConfig["push"]) => extensionsOf(push, ["push"])[0]?.without;
    expect(missingOf(undefined)).toContain("no picture");
    expect(missingOf({ ios: { pictures: true } })).toBeUndefined();
    expect(missingOf(on)).toBeUndefined();
  });

  test("it reads who wrote only for an app that shows the sender's photo", () => {
    const factOf = (push: ResolvedConfig["push"]) =>
      extensionsOf(push, ["push"])[0]?.infoPlist["AkanNativeSenderPhoto"];
    expect(factOf(undefined)).toBe(false);
    expect(factOf({ ios: { senderPhoto: true, pictures: false } })).toBe(true);
    const swift = readFileSync(
      join(import.meta.dir, "../../../native/ios/Notifications/AkanNotificationService.swift"),
      "utf8",
    );
    expect(swift).toContain('forInfoDictionaryKey: "AkanNativeSenderPhoto"');
  });
});

describe("push.ios.senderPhoto", () => {
  test("off, the app says nothing of messages", () => {
    for (const push of [
      undefined,
      {},
      { android: { senderPhoto: true } },
      { ios: {} },
      { ios: { senderPhoto: false } },
    ]) {
      expect(senderEntitlements({ push })).toEqual({});
      expect(senderEntries({ push })).toEqual({});
    }
  });

  test("on, the app says it takes messages, beside what it says itself", () => {
    const base = senderEntries({ push: on });
    expect(iosInfoPlist([], {}, {}, { base })).toEqual({ NSUserActivityTypes: ["INSendMessageIntent"] });
    expect(iosInfoPlist([], {}, {}, { base, app: { NSUserActivityTypes: ["com.akanjs.w.continue"] } })).toEqual({
      NSUserActivityTypes: ["INSendMessageIntent", "com.akanjs.w.continue"],
    });
    const asked = iosEntitlements("com.akanjs.w", [], [], senderEntitlements({ push: on }));
    expect(asked["com.apple.developer.usernotifications.communication"]).toBe(true);
    expect(neededAppId("com.akanjs.w", asked)).toBe("needs the App ID com.akanjs.w with Communication Notifications");
  });

  test("the extension is a notification service whose class is in its sources, and needs no capability", () => {
    const [extension, ...others] = extensionsOf(on, ["push"]);
    if (!extension) throw new Error("no extension");
    expect(others).toEqual([]);
    expect(extensionBundleId("com.akanjs.w.debug", extension)).toBe("com.akanjs.w.debug.notifications");
    const input = {
      appId: "com.akanjs.w",
      displayName: "W",
      version: "1",
      build: "1",
      minimumOs: "18.4",
      device: true,
    };
    expect(extensionInfoPlist({ ...input, languages: {}, buildEnvironment: {} }, extension)).toMatchObject({
      CFBundleExecutable: NOTIFICATIONS_MODULE,
      NSExtension: {
        NSExtensionPointIdentifier: "com.apple.usernotifications.service",
        NSExtensionPrincipalClass: `${NOTIFICATIONS_MODULE}.AkanNotificationService`,
      },
    });
    const swift = extension.sources.map((path) => readFileSync(path, "utf8")).join("\n");
    expect(swift).toContain("class AkanNotificationService: UNNotificationServiceExtension");
    expect(neededAppId("com.akanjs.w.notifications", extension.entitlements)).toBe(
      "needs the App ID com.akanjs.w.notifications",
    );
    expect(extension.profileSetting).toBeUndefined();
  });

  test("unregister() deletes the senders under the name the extension donates them with", () => {
    const [extension] = extensionsOf(on, ["push"]);
    const swift = extension?.sources.map((path) => readFileSync(path, "utf8")).join("\n") ?? "";
    const group = /static let group = "([^"]+)"/.exec(swift)?.[1] ?? "no group";
    const plugin = readFileSync(join(import.meta.dir, "../../../plugins/push/ios/PushPlugin.swift"), "utf8");
    expect(plugin).toContain(`INInteraction.delete(with: "${group}"`);
  });

  test("without the push plugin the setting is refused, and the refusal names the plugin", () => {
    expect(() => notificationExtension({ push: on }, new Set(["widget"]))).toThrow('add "push" to plugins');
  });
});
