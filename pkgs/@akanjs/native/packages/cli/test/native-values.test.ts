import { describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { outsideLibraries } from "../src/api-lock.ts";
import { libraryChanges } from "../src/lib/compat.ts";
import { mergeLibraryManifests } from "../src/lib/manifestmerge.ts";
import { loadMavenLock } from "../src/lib/maven.ts";
import { androidPlugins, iosPlugins } from "../src/lib/native-plugins.ts";
import { nativeValueProblems } from "../src/lib/native-values.ts";
import type { PluginManifest, ResolvedPlugin } from "../src/lib/project.ts";

const placeholder = (name: string) => `$\{${name}}`;

const pluginIn = (manifest: Partial<PluginManifest>): ResolvedPlugin => {
  const dir = mkdtempSync(join(tmpdir(), "akan-native-values-"));
  mkdirSync(join(dir, "src"));
  writeFileSync(join(dir, "src", "Login.kt"), "");
  writeFileSync(join(dir, "src", "Login.swift"), "");
  return { spec: dir, dir, manifest: { id: "login", apiVersion: 1, methods: [], events: [], ...manifest } };
};

const LOGIN = pluginIn({
  ios: {
    sources: ["src/*.swift"],
    class: "Login",
    infoPlist: { CFBundleURLTypes: [{ CFBundleURLSchemes: [`login${placeholder("loginKey")}`] }] },
    entitlements: { "com.apple.developer.associated-domains": [`applinks:${placeholder("loginHost")}`] },
  },
  android: {
    sources: ["src/*.kt"],
    class: "org.example.Login",
    applicationXml: `<meta-data android:name="key" android:value="${placeholder("loginKey")}" /><provider android:authorities="${placeholder("applicationId")}.login" />`,
  },
});

describe("native.values", () => {
  test("fills a plugin's entries on both phones, escaped in XML", () => {
    const values = { loginKey: 'a"&b', loginHost: "login.example.com" };
    const [ios] = iosPlugins([LOGIN], values);
    expect(ios?.native.infoPlist).toEqual({ CFBundleURLTypes: [{ CFBundleURLSchemes: ['logina"&b'] }] });
    expect(ios?.native.entitlements).toEqual({
      "com.apple.developer.associated-domains": ["applinks:login.example.com"],
    });
    const [android] = androidPlugins([LOGIN], values);
    expect(android?.native.applicationXml).toContain('android:value="a&quot;&amp;b"');
    expect(android?.native.applicationXml).toContain(`${placeholder("applicationId")}.login`);
  });

  test("a missing one stops the build and names the plugin; a plugin checked alone keeps its placeholders", () => {
    expect(() => androidPlugins([LOGIN], {})).toThrow(
      `plugin login asks for ${placeholder("loginKey")}: set native.values.loginKey`,
    );
    expect(() => androidPlugins([LOGIN], Object.create({ loginKey: "inherited" }))).toThrow("native.values.loginKey");
    expect(androidPlugins([LOGIN])[0]?.native.applicationXml).toContain(placeholder("loginKey"));
  });

  test("fills a library's manifest, except in what the app takes out of it", () => {
    const activity = (name: string, value: string) =>
      `<activity android:name="${name}"><intent-filter><data android:scheme="${placeholder(value)}" /></intent-filter></activity>`;
    const xml = `<manifest xmlns:android="a" package="org.example"><application>${activity(".Redirect", "redirectScheme")}${activity(".Unused", "other")}</application></manifest>`;
    const merge = (values: Record<string, string>, removed: string[]) =>
      mergeLibraryManifests([{ from: "org.example:login:1.0", xml }], {
        applicationId: "org.example.app",
        values,
        removed: new Set(removed),
      }).applicationXml.join("\n");
    const merged = merge({ redirectScheme: "shop" }, ["activity org.example.Unused"]);
    expect(merged).toContain('android:scheme="shop"');
    expect(merged).not.toContain("Unused");
    expect(() => merge({ redirectScheme: "shop" }, [])).toThrow(
      `org.example:login:1.0 asks for ${placeholder("other")}: set native.values.other`,
    );
  });

  test("values are texts under plain names, and applicationId is the app's own", () => {
    expect(nativeValueProblems({ loginKey: "a1" })).toEqual([]);
    expect(nativeValueProblems({ applicationId: "x", "login-key": "a", empty: "", unset: undefined })).toEqual([
      "native.values.applicationId is filled with the app's own id; use another name",
      'native.values: "login-key" must be letters, digits and "_", and not start with a digit',
      "native.values.empty must be a text that is not empty",
      "native.values.unset must be a text that is not empty",
    ]);
  });
});

describe("libraries a plugin brings", () => {
  const rootsOf = (name: string) => loadMavenLock().closures.find((set) => set.name === name)?.roots ?? [];
  const [messaging, billing] = [rootsOf("fcm"), rootsOf("billing")];
  const scanner = rootsOf("fcm-document-scanner").filter((root) => !messaging.includes(root));
  const outside = (
    unnamed: string[][],
    { plugins = [], shipped = [] }: { plugins?: string[]; shipped?: string[] } = {},
  ) =>
    outsideLibraries({
      appDir: tmpdir(),
      plugins,
      shipped: [{ maven: shipped }],
      unnamed: unnamed.map((maven) => ({ maven })),
    });

  test("are none only where one of akanjs's own sets holds them beside what the app ships", () => {
    expect([scanner, messaging, billing].map((roots) => roots.length)).toEqual([1, 2, 1]);
    expect(outside([scanner])).toEqual([scanner]);
    expect(outside([scanner], { plugins: ["push"] })).toEqual([[]]);
    expect(outside([scanner], { plugins: ["push", "iap"] })).toEqual([scanner]);
    expect(outside([messaging, billing])).toEqual([[], []]);
    expect(outside([["com.android.billingclient:billing:1.0.0"]])).toEqual([
      ["com.android.billingclient:billing:1.0.0"],
    ]);
  });

  test("another library of the app does not take a covered one out of it", () => {
    expect(outside([scanner], { plugins: ["push"], shipped: ["org.example:login:1.0"] })).toEqual([[]]);
  });

  test("two plugins may complete a set together, whichever comes first", () => {
    expect(outside([scanner, messaging])).toEqual([[], []]);
    expect(outside([scanner, billing])).toEqual([scanner, []]);
  });

  test("a repository of its own is one of them", () => {
    const unnamed = [{ maven: messaging, mavenRepositories: [{ url: "https://maven.example.com/" }] }];
    expect(outsideLibraries({ appDir: tmpdir(), plugins: [], shipped: [], unnamed })).toEqual([
      [...messaging, "https://maven.example.com/"],
    ]);
  });

  test("compat names those an update without a new binary leaves behind", () => {
    const shipped = ["org.example:login:1.0", "org.example:net:1.0"];
    expect(libraryChanges(shipped, shipped)).toEqual([]);
    expect(libraryChanges(shipped, ["org.example:login:2.0", "org.example:new:1.0"])).toEqual([
      "org.example:login 1.0 in the app, 2.0 now",
      "org.example:net 1.0 in the app, none now",
      "org.example:new none in the app, 1.0 now",
    ]);
  });
});
