import { describe, expect, test } from "bun:test";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import type { Sys } from "../command";
import { AppExecutor, WorkspaceExecutor } from "../executors";
import { tempDirs } from "../test/testHelpers";
import { NativeApi } from "./nativeApi";
import { NativeLibraries } from "./nativeLibraries";
import { nativeLibraryNeed } from "./nativeLibraryNeed";

const makeTempRoot = tempDirs("akan-native-libraries-");
const repoRoot = path.resolve(import.meta.dir, "../../../..");
const LIBRARY = "org.example:login-sdk:1.0";

const shopIn = async () => {
  const root = await makeTempRoot();
  await mkdir(path.join(root, "apps/shop"), { recursive: true });
  const workspace = WorkspaceExecutor.fromRoot({ workspaceRoot: root, repoName: "repo" });
  const shop: Sys = AppExecutor.from(workspace, "shop");
  const read = async (file: string) => await Bun.file(path.join(root, "apps/shop/native", file)).text();
  return { root, shop, read };
};

describe("NativeLibraries.declare", () => {
  test("makes a plugin that answers on every platform, and names the library in it", async () => {
    const { shop, read } = await shopIn();
    const { plugin } = nativeLibraryNeed({ library: LIBRARY });
    const { folder, created } = await NativeLibraries.declare(shop, {
      library: LIBRARY,
      plugin,
      repository: "https://maven.example.com/",
    });
    expect({ folder, created }).toEqual({ folder: "apps/shop/native/login-sdk", created: ["src/index.ts", "android"] });
    expect(JSON.parse(await read("login-sdk/native-plugin.json"))).toEqual({
      id: "login-sdk",
      apiVersion: 1,
      methods: ["start"],
      android: {
        sources: ["android/*.kt"],
        class: "com.shop.loginsdk.LoginSdkPlugin",
        maven: [LIBRARY],
        mavenRepositories: [{ url: "https://maven.example.com/", groups: ["org.example"] }],
      },
    });
    expect(await read("login-sdk/src/index.ts")).toContain(
      'export const loginSdk = definePlugin<LoginSdkApi>("login-sdk", { methods: ["start"] });',
    );
    const kotlin = await read("login-sdk/android/LoginSdkPlugin.kt");
    expect(kotlin).toStartWith("package com.shop.loginsdk\n");
    expect(kotlin).toContain("class LoginSdkPlugin(");
  });

  test("another version takes the place of the one there, and undo brings the file back", async () => {
    const { shop, read } = await shopIn();
    await NativeLibraries.declare(shop, { library: LIBRARY, plugin: "login" });
    const before = await read("login/native-plugin.json");
    const { created, undo } = await NativeLibraries.declare(shop, {
      library: "org.example:login-sdk:2.0",
      plugin: "login",
    });
    expect(created).toEqual([]);
    expect(JSON.parse(await read("login/native-plugin.json")).android.maven).toEqual(["org.example:login-sdk:2.0"]);
    await undo();
    expect(await read("login/native-plugin.json")).toBe(before);
  });

  test("undo of a new plugin leaves no folder", async () => {
    const { shop } = await shopIn();
    const { undo } = await NativeLibraries.declare(shop, { library: LIBRARY, plugin: "login" });
    await undo();
    expect(await shop.exists("native/login")).toBe(false);
  });

  test("a Swift package joins the plugin its Android library is in, whose iOS code is made", async () => {
    const { shop, read } = await shopIn();
    await NativeLibraries.declare(shop, { library: LIBRARY, plugin: "login" });
    const before = await read("login/native-plugin.json");
    const add = (library: string, product: string) =>
      NativeLibraries.declare(shop, { library, plugin: "login", product });
    const { created, undo } = await add("https://github.com/example/login-ios.git@2.0.0", "Login");
    expect(created).toEqual(["ios"]);
    expect(await read("login/ios/LoginPlugin.swift")).toContain(
      'final class LoginPlugin: AkanNativePlugin {\n    static let id = "login"',
    );
    await add("https://github.com/example/login-ios@2.1.0", "LoginButton");
    const { ios, android } = JSON.parse(await read("login/native-plugin.json"));
    expect(android.maven).toEqual([LIBRARY]);
    expect(ios).toEqual({
      sources: ["ios/*.swift"],
      class: "LoginPlugin",
      swiftPackages: [
        { url: "https://github.com/example/login-ios", version: "2.1.0", products: ["Login", "LoginButton"] },
      ],
    });
    await undo();
    expect(await read("login/native-plugin.json")).toBe(before);
    expect(await shop.exists("native/login/ios")).toBe(false);
  });

  test("a framework's ZIP is named by the hash its server gives now", async () => {
    const url = "https://sdk.example.com/Maps.xcframework.zip";
    const need = nativeLibraryNeed({ library: url });
    expect(need).toMatchObject({ platform: "ios", plugin: "maps" });
    const other = { url: "https://sdk.example.com/Ads.zip", sha256: "b" };
    expect(await need.into({ xcframeworks: [{ url, sha256: "old" }, other] }, async () => "a")).toEqual({
      xcframeworks: [other, { url, sha256: "a" }],
    });
  });

  test("refuses what is not one exact version, a repository without https, and code the manifest does not name", async () => {
    const { root, shop } = await shopIn();
    const refused = (options: Parameters<typeof NativeLibraries.declare>[1]) =>
      NativeLibraries.declare(shop, options).then(String, String);
    expect(await refused({ library: "org.example:login", plugin: "login" })).toContain("one exact version");
    expect(await refused({ library: "https://github.com/example/login-ios", plugin: "login" })).toContain(
      "one exact version",
    );
    expect(await refused({ library: "https://github.com/example/login-ios@2.0.0", plugin: "login" })).toContain(
      "--product",
    );
    expect(await refused({ library: LIBRARY, plugin: "login", product: "Login" })).toContain("is for a Swift package");
    expect(await refused({ library: LIBRARY, plugin: "../login" })).toContain("is not a plugin id");
    expect(await refused({ library: LIBRARY, plugin: "login", repository: "http://maven.example.com" })).toContain(
      "https address",
    );
    const dir = path.join(root, "apps/shop/native/kiosk");
    await mkdir(path.join(dir, "android"), { recursive: true });
    await writeFile(path.join(dir, "native-plugin.json"), JSON.stringify({ id: "kiosk", apiVersion: 1, methods: [] }));
    expect(await refused({ library: LIBRARY, plugin: "kiosk" })).toContain(
      "has files that native-plugin.json does not name",
    );
    expect(await shop.exists("native/login")).toBe(false);
  });
});

describe("the libs Akan ships", () => {
  test("bring no outside native library to the apps that use them", async () => {
    const api = await NativeApi.load(path.join(repoRoot, "apps/minimal"));
    const manifests = new Bun.Glob("libs/{shared,util}/native/*/native-plugin.json").scanSync({ cwd: repoRoot });
    const brought = [...manifests].flatMap((manifest) =>
      api.outsideLibraries(path.join(repoRoot, path.dirname(manifest))),
    );
    expect(brought).toEqual([]);
  });
});
