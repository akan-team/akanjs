import { afterAll, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { appExtensionEntries, appIosEntitlements } from "../src/lib/app-group.ts";
import { nativeApi, nativeApiHash } from "../src/lib/compat.ts";
import { type ExtensionNeed, iosEntryProblems } from "../src/lib/extension-needs.ts";
import { extensionBundleId, extensionInfoPlist, neededAppId } from "../src/lib/ios-extension.ts";
import {
  iosEntitlements,
  iosPlugins,
  pluginDecls,
  swiftRegistry,
  withXcodeNames,
  writePluginBindings,
} from "../src/lib/native-plugins.ts";
import { runtimeClassName } from "../src/lib/plugin-extensions.ts";
import type { BuildContext } from "../src/lib/prepare.ts";
import { type IosManifest, projectFromConfig } from "../src/lib/project.ts";
import { iosExtensions } from "../src/platforms/ios-extensions.ts";

const GROUPS = "com.apple.security.application-groups";
const appId = "com.example.board";
const root = mkdtempSync(join(tmpdir(), "akan-native-plugin-extensions-"));
afterAll(() => rmSync(root, { recursive: true, force: true }));

const preview: ExtensionNeed = {
  name: "Preview",
  suffix: "preview",
  point: "com.apple.quicklook.preview",
  principalClass: "PreviewController",
  sources: ["ios/preview/*.swift"],
};
const PREVIEW = "import QuickLook\n\nfinal class PreviewController: UIViewController, QLPreviewingController {}\n";

let made = 0;
const pluginWith = (ios: IosManifest, { files = {}, ...extra }: Record<string, unknown> = {}) => {
  const id = `plugin-${++made}`;
  const dir = join(root, id);
  const manifest = JSON.stringify({ id, apiVersion: 1, methods: [], ios, ...extra });
  const texts = { "native-plugin.json": manifest, "ios/preview/Preview.swift": PREVIEW, ...(files as object) };
  for (const [file, text] of Object.entries(texts)) {
    mkdirSync(dirname(join(dir, file)), { recursive: true });
    writeFileSync(join(dir, file), text as string);
  }
  return { id, dir };
};
const projectWith = (plugins: { dir: string }[], config: Record<string, unknown> = {}) =>
  projectFromConfig(
    {
      app: { id: appId, name: "Board", version: "2.1.0", build: 34 },
      web: { dir: "dist" },
      plugins: plugins.map(({ dir }) => dir),
      ...config,
    },
    root,
  );
const extensionsOf = (plugins: { dir: string }[], config: Record<string, unknown> = {}, dev = false) => {
  const project = projectWith(plugins, config);
  return iosExtensions({ dev, project } as unknown as BuildContext, iosPlugins(project.plugins));
};
const only = (need: Partial<ExtensionNeed> = {}, files: Record<string, string> = {}) =>
  pluginWith({ extensions: [{ ...preview, ...need }] }, { files });

describe("an iOS extension of an app's own plugin", () => {
  test("has its own bundle id, the app's version numbers and the class iOS starts", () => {
    const [extension, ...others] = extensionsOf([only()]);
    if (!extension) throw new Error("no extension");
    expect(others).toEqual([]);
    expect(extensionBundleId(`${appId}.debug`, extension)).toBe("com.example.board.debug.preview");
    const input = {
      appId,
      displayName: "Board",
      version: "2.1.0",
      build: "34",
      languages: {},
      minimumOs: "18.4",
      device: true,
      buildEnvironment: {},
    };
    expect(extensionInfoPlist(input, extension)).toMatchObject({
      CFBundleIdentifier: "com.example.board.preview",
      CFBundleExecutable: "PreviewExtension",
      CFBundleShortVersionString: "2.1.0",
      CFBundleVersion: "34",
      NSExtension: {
        NSExtensionPointIdentifier: "com.apple.quicklook.preview",
        NSExtensionPrincipalClass: "PreviewExtension.PreviewController",
      },
    });
    expect(neededAppId("com.example.board.preview", extension.entitlements)).toBe(
      "needs the App ID com.example.board.preview",
    );
  });

  test("says what it adds, with the app's own values in it", () => {
    const key = `$\{previewKey}`;
    const own = {
      infoPlist: { NSExtension: { NSExtensionAttributes: { QLSupportedContentTypes: [key] } }, UIDeviceFamily: [1] },
      entitlements: { "keychain-access-groups": ["$(AppIdentifierPrefix)com.example.shared"] },
      frameworks: ["QuickLook"],
      resources: { "ko.lproj": "ios/preview/ko.lproj" },
    };
    const files = { "ios/preview/ko.lproj/InfoPlist.strings": 'CFBundleDisplayName = "보드";' };
    const values = { native: { values: { previewKey: "com.example.board" } } };
    const [extension] = extensionsOf([only(own, files)], values);
    expect(extension).toMatchObject({
      infoPlist: {
        NSExtension: {
          NSExtensionPointIdentifier: "com.apple.quicklook.preview",
          NSExtensionAttributes: { QLSupportedContentTypes: ["com.example.board"] },
        },
        UIDeviceFamily: [1],
      },
      frameworks: ["QuickLook"],
    });
    expect(Object.keys(extension?.resources ?? {})).toEqual(["ko.lproj"]);
    expect(withXcodeNames(extension?.entitlements ?? {}, `${appId}.preview`, "ABCDE12345")).toEqual({
      "keychain-access-groups": ["ABCDE12345.com.example.shared"],
    });
    expect(() => extensionsOf([only(own, files)])).toThrow("set native.values.previewKey");
  });

  test("shares the app's group only where it asks for it, and then the app has it too", () => {
    const [alone, shared] = [only(), only({ appGroup: true })];
    const project = projectWith([shared]);
    expect(extensionsOf([shared])[0]).toMatchObject({
      entitlements: { [GROUPS]: ["group.com.example.board"] },
      infoPlist: { AkanNativeAppGroup: "group.com.example.board" },
    });
    expect(extensionsOf([shared], { appGroup: "group.example.all" })[0]?.entitlements).toEqual({
      [GROUPS]: ["group.example.all"],
    });
    expect(appIosEntitlements(project.config, appId, project.plugins)).toEqual({
      [GROUPS]: ["group.com.example.board"],
    });
    expect(appExtensionEntries(project.config, appId, project.plugins)).toEqual({
      AkanNativeAppGroup: "group.com.example.board",
    });

    const without = projectWith([alone]);
    expect(extensionsOf([alone])[0]?.entitlements).toEqual({});
    expect(appIosEntitlements(without.config, appId, without.plugins)).toBeUndefined();
    expect(appExtensionEntries(without.config, appId, without.plugins)).toEqual({});
  });

  test("alone in its plugin it changes nothing the page calls, so installed apps go on taking web updates", () => {
    const hashOf = (plugins: { dir: string }[]) => {
      const project = projectWith(plugins);
      const decls = pluginDecls(project.plugins, "ios");
      return { decls, hash: nativeApiHash(nativeApi(project, "ios", decls, undefined, "1.0.0")) };
    };
    const plugin = only({ appGroup: true });
    expect(hashOf([plugin])).toEqual({ decls: {}, hash: hashOf([]).hash });
    const natives = iosPlugins(projectWith([plugin]).plugins);
    expect(swiftRegistry(natives)).toBe(swiftRegistry([]));
    expect(writePluginBindings(natives, "ios", join(root, "spec"), root)).toEqual([]);
    expect(iosEntitlements(appId, natives, [])).toEqual({ "application-identifier": appId });
  });

  test("beside a class, the plugin keeps its own sources and methods", () => {
    const files = { "ios/Board.swift": "final class BoardPlugin {}" };
    const ios = { sources: ["ios/*.swift"], class: "BoardPlugin", extensions: [preview] };
    const plugin = pluginWith(ios, { files, methods: ["open"] });
    const { plugins } = projectWith([plugin]);
    expect(pluginDecls(plugins, "ios")[plugin.id]).toEqual({ methods: ["open"], events: [] });
    expect(iosPlugins(plugins)[0]?.sources).toEqual([join(plugin.dir, "ios/Board.swift")]);
    expect(extensionsOf([plugin])[0]?.sources).toEqual([join(plugin.dir, "ios/preview/Preview.swift")]);
  });
});

describe("the name iOS finds the class by", () => {
  const nameOf = (text: string) => {
    const file = join(root, `Named${++made}.swift`);
    writeFileSync(file, text);
    return runtimeClassName([join(root, "Other.swift"), file], "PreviewExtension", "PreviewController");
  };
  writeFileSync(join(root, "Other.swift"), "class PreviewControllerCell {}\nstruct Other {}\n");

  test("is Swift's own, or the one @objc gives it", () => {
    for (const text of [
      "class PreviewController: UIViewController {}",
      "@MainActor\npublic final class PreviewController: UIViewController {}",
      "// @objc(Old)\nclass PreviewController: UIViewController {}",
    ])
      expect(nameOf(text)).toBe("PreviewExtension.PreviewController");
    for (const text of [
      "@objc(BoardPreview)\nfinal class PreviewController: UIViewController {}",
      "@objc(BoardPreview) // for the Info.plist\n@MainActor final class PreviewController {}",
    ])
      expect(nameOf(text)).toBe("BoardPreview");
  });

  test("a class none of the sources declares stops the build", () => {
    expect(nameOf("struct PreviewController {}")).toBeNull();
    const missing = only({ principalClass: "Missing" });
    expect(() => extensionsOf([missing])).toThrow(
      `plugin ${missing.id}: no source of the Preview extension declares its principalClass Missing`,
    );
  });
});

describe("what a build refuses", () => {
  const problems = (need: Record<string, unknown>) =>
    iosEntryProblems({ extensions: [{ ...preview, ...need }] } as unknown as IosManifest).map((problem) =>
      problem.replace("ios.extensions Preview: ", ""),
    );

  test("nothing of a whole description", () => {
    const need = {
      frameworks: ["QuickLook"],
      appGroup: true,
      infoPlist: { CFBundleDisplayName: "Boards" },
      entitlements: { "com.apple.developer.siri": true },
      privacyApis: { UserDefaults: ["1C8F.1"] },
      resources: { "board.png": "ios/board.png" },
    };
    expect(problems(need)).toEqual([]);
  });

  test("a version, a bundle id or a signature of its own: Apple wants the app's", () => {
    expect(problems({ infoPlist: { CFBundleVersion: "1", CFBundleShortVersionString: "1.0" } })).toEqual([
      "infoPlist.CFBundleVersion is set by the build",
      "infoPlist.CFBundleShortVersionString is set by the build",
    ]);
    expect(problems({ entitlements: { "application-identifier": "x", "get-task-allow": true } })).toEqual([
      "entitlements.application-identifier is set by the build",
      "entitlements.get-task-allow is set by the build",
    ]);
    expect(problems({ resources: { "Info.plist": "a", "../a.png": "b", "a.png": "" } })).toEqual([
      "resources: Info.plist is written by the build",
      'resources: "../a.png" must be a relative path without "." and ".."',
      "resources: a.png needs the path it comes from",
    ]);
  });

  test("a misspelled or missing entry", () => {
    expect(problems({ principleClass: "X", sources: [], suffix: "a.b", appGroup: "group.x" })).toEqual([
      "unknown keys principleClass",
      'suffix must be letters, digits and "-", such as "preview" (got "a.b")',
      "sources must list its Swift files",
      "appGroup must be true or false",
    ]);
    expect(problems({ privacyApis: { UserDefault: ["1C8F.1"] } })[0]).toContain("unknown Required Reason API category");
  });

  test("the kinds the build cannot make", () => {
    expect(problems({ point: "com.apple.widgetkit-extension" })).toEqual([
      "a widget has no principal class: list it in the app's widgets",
    ]);
    expect(problems({ infoPlist: { NSExtension: { NSExtensionMainStoryboard: "Main" } } })).toEqual([
      "a storyboard is not compiled: build the view in principalClass",
    ]);
    expect(problems({ infoPlist: { EXAppExtensionAttributes: {} } })).toEqual([
      "ExtensionKit's kinds (EXAppExtensionAttributes) are not built",
    ]);
  });

  test("half an ios entry", () => {
    const whole = "ios needs both sources and class, or extensions alone";
    const entry = (ios: object) => iosEntryProblems(ios as IosManifest);
    expect(entry({ sources: ["ios/*.swift"], class: "Board" })).toEqual([]);
    expect(entry({ extensions: [preview] })).toEqual([]);
    for (const half of [{}, { class: "Board" }, { sources: ["a.swift"], extensions: [preview] }])
      expect(entry(half)).toEqual([whole]);
    expect(entry({ extensions: "Preview" })).toEqual(["ios.extensions must be a list"]);
    expect(() => projectWith([pluginWith({ class: "Board" })])).toThrow(whole);
  });

  test("one that would take the debug app's id", () => {
    const [debug, other] = [only({ suffix: "Debug" }), only({ suffix: "debugger" })];
    const ios = { debugAppIdSuffix: ".debug" };
    for (const dev of [false, true])
      expect(() => extensionsOf([debug], { ios }, dev)).toThrow(
        `the suffix Debug makes com.example.board.Debug, the id of the debug app: change the extension's suffix, or ios.debugAppIdSuffix (Preview of plugin ${debug.id})`,
      );
    expect(extensionsOf([other], { ios })).toHaveLength(1);
    expect(extensionsOf([debug])).toHaveLength(1);
  });

  test("two extensions in each other's way", () => {
    const [first, second] = [only(), only({ name: "Preview2", suffix: "Preview" })];
    expect(() => extensionsOf([first, second])).toThrow(
      `the suffix Preview twice: Preview of plugin ${first.id}, and Preview2 of plugin ${second.id}`,
    );
    const share = only({ name: "Share", suffix: "send" });
    const incoming = { incoming: { share: { text: true } }, plugins: ["account", "incoming", share.dir] };
    expect(() => extensionsOf([], incoming)).toThrow(
      `the name Share twice: the app's place in the share sheet, and Share of plugin ${share.id}`,
    );
    const point = "com.apple.usernotifications.service";
    const services = [only({ point }), only({ point, name: "Decrypt", suffix: "decrypt" })];
    expect(() => extensionsOf(services)).toThrow("two notification services, of which iOS runs one");
    const pushes = { plugins: ["push", services[0]?.dir ?? ""] };
    expect(() => extensionsOf([], pushes)).toThrow("for the plugin's own, set push.ios.pictures to false");
    const own = extensionsOf([], { ...pushes, push: { ios: { pictures: false } } });
    expect(own.map(({ summary }) => summary)).toEqual([`Preview of plugin ${services[0]?.id}`]);
    expect(extensionsOf([only(), only({ name: "Preview2", suffix: "preview2" })])).toHaveLength(2);
  });
});
