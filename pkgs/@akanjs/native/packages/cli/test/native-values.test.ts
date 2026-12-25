import { describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { outsideLibraries } from "../src/api-lock.ts";
import { libraryChanges } from "../src/lib/compat.ts";
import { mergeLibraryManifests } from "../src/lib/manifestmerge.ts";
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
  const folder = (android: object) => {
    const dir = mkdtempSync(join(tmpdir(), "akan-native-outside-"));
    writeFileSync(
      join(dir, "native-plugin.json"),
      JSON.stringify({ id: "login", apiVersion: 1, methods: [], android }),
    );
    return dir;
  };

  test("those akanjs pins itself are not outside ones, in any version", () => {
    const scanner = "com.google.android.gms:play-services-mlkit-document-scanner";
    expect(outsideLibraries(folder({ maven: [`${scanner}:16.0.0`, `${scanner}:99.0.0`] }))).toEqual([]);
    const mavenRepositories = [{ url: "https://maven.example.com/", groups: ["org.example"] }];
    expect(outsideLibraries(folder({ maven: ["org.example:login:1.0"], mavenRepositories }))).toEqual([
      "org.example:login:1.0",
      "https://maven.example.com/",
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
