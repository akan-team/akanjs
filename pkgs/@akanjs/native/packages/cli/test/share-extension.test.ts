import { describe, expect, test } from "bun:test";
import { existsSync } from "node:fs";
import { basename, join } from "node:path";
import type { IncomingConfig } from "../src/config.ts";
import { appExtensionEntries, appGroupOf, appGroupProblems, appIosEntitlements } from "../src/lib/app-group.ts";
import type { NativePlugin } from "../src/lib/native-plugins.ts";
import type { BuildContext } from "../src/lib/prepare.ts";
import type { IosManifest, ResolvedConfig } from "../src/lib/project.ts";
import { PACKAGE_ROOT } from "../src/lib/root.ts";
import { shareActivationRule, shareExtension, shareExtensionSources } from "../src/lib/share-extension.ts";
import { iosExtensions } from "../src/platforms/ios-extensions.ts";

const GROUPS = "com.apple.security.application-groups";
const appId = "com.akanjs.s";
const incoming = { share: { links: true, files: ["image/*"] } } satisfies IncomingConfig;

describe("the App Group", () => {
  test("is one for the app, its widgets and its share sheet entry", () => {
    expect(appGroupOf({}, appId)).toBe("group.com.akanjs.s");
    expect(appGroupOf({ widgets: { appGroup: "group.old" } }, appId)).toBe("group.old");
    expect(appGroupOf({ appGroup: "group.new.one", widgets: {} }, appId)).toBe("group.new.one");
    const config = { widgets: { kinds: [{ id: "a", name: "A" }] }, incoming } as ResolvedConfig;
    expect(appIosEntitlements(config, appId)).toEqual({ [GROUPS]: ["group.com.akanjs.s"] });
    expect(appExtensionEntries({ incoming } as ResolvedConfig, appId)).toEqual({
      AkanNativeAppGroup: "group.com.akanjs.s",
    });
  });

  test("two different names are refused, the same one twice is not", () => {
    expect(appGroupProblems({})).toEqual([]);
    expect(appGroupProblems({ appGroup: "group.a.b", widgets: { appGroup: "group.a.b" } })).toEqual([]);
    expect(appGroupProblems({ appGroup: "group.a.b", widgets: { appGroup: "group.a.c" } })).toEqual([
      "appGroup is group.a.b and widgets.appGroup group.a.c: an app has one, so keep appGroup",
    ]);
    expect(appGroupProblems({ appGroup: "com.example" })).toEqual([
      'appGroup must look like "group.com.example.app" (got "com.example")',
    ]);
  });
});

describe("the iPhone's share sheet entry", () => {
  test("carries the rules, the group and the reasons its code needs", () => {
    const extension = shareExtension(incoming.share, "group.com.akanjs.s");
    expect(extension).toMatchObject({
      name: "Share",
      suffix: "share",
      entitlements: { [GROUPS]: ["group.com.akanjs.s"] },
      infoPlist: {
        NSExtension: { NSExtensionPointIdentifier: "com.apple.share-services" },
        AkanNativeAppGroup: "group.com.akanjs.s",
        AkanNativeShare: { text: false, links: true, files: ["image/*"], maxFiles: 10 },
      },
      privacyApis: { DiskSpace: ["E174.1"], FileTimestamp: ["C617.1"] },
    });
    expect(extension.sources.length).toBeGreaterThan(4);
    expect(extension.sources.filter((file) => !existsSync(file))).toEqual([]);
  });

  test("on a Mac has a screen of its own and rules for its text", () => {
    const [phone, mac] = [shareExtensionSources(), shareExtensionSources("macos")];
    const names = (files: string[]) => files.map((file) => basename(file));
    expect(names(mac)).toEqual(names(phone));
    expect(mac.filter((file) => !phone.includes(file))).toEqual([
      join(PACKAGE_ROOT, "native", "macos", "Share", "AkanShareController.swift"),
    ]);
    expect(mac.filter((file) => !existsSync(file))).toEqual([]);
    const rule = shareActivationRule({ text: true }, "macos");
    expect(rule).toContain('"public.rtf"');
    expect(shareActivationRule({ text: true })).not.toContain('"public.rtf"');
  });

  //? What the system makes of the rule is checked by scripts/native-vectors.ts swift, which evaluates it.
  test("is offered for each type once, a rare one by its family", () => {
    const types = (files: string[]) =>
      [...shareActivationRule({ files }).matchAll(/"([^"]+)"/g)].map(([, type]) => type);
    expect(types(["image/*", "application/pdf", "text/csv"])).toEqual([
      "public.image",
      "com.adobe.pdf",
      "public.comma-separated-values-text",
    ]);
    expect(types(["image/x-rare", "application/x-rare", "*/*"])).toEqual(["public.image", "public.data"]);
    expect(shareActivationRule({ text: true, links: true }).match(/plain-text/g)).toHaveLength(1);
  });

  test("only an app that shares has it, and never without the inbox its page reads", () => {
    const plugins = (id: string) => [{ plugin: { manifest: { id } } }] as unknown as NativePlugin<IosManifest>[];
    const ctx = (config: Partial<ResolvedConfig>) =>
      ({
        dev: true,
        project: { appDir: "/app", config: { app: { id: appId }, ...config } },
      }) as unknown as BuildContext;
    expect(iosExtensions(ctx({}), plugins("incoming"))).toEqual([]);
    expect(iosExtensions(ctx({ incoming }), plugins("incoming")).map(({ id }) => id)).toEqual(["share"]);
    expect(() => iosExtensions(ctx({ incoming }), plugins("device"))).toThrow('add "incoming" to plugins');
  });
});
