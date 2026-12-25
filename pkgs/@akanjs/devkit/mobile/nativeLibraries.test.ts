import { describe, expect, test } from "bun:test";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import type { Sys } from "../command";
import { AppExecutor, WorkspaceExecutor } from "../executors";
import { tempDirs } from "../test/testHelpers";
import { NativeApi } from "./nativeApi";
import { NativeLibraries } from "./nativeLibraries";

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
    const plugin = NativeLibraries.pluginFor(LIBRARY);
    const { folder, created } = await NativeLibraries.declare(shop, {
      library: LIBRARY,
      plugin,
      repository: "https://maven.example.com/",
    });
    expect({ folder, created }).toEqual({ folder: "apps/shop/native/login-sdk", created: true });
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
    expect(created).toBe(false);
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

  test("refuses what is not one exact version, a repository without https, and a plugin without Android code", async () => {
    const { root, shop } = await shopIn();
    const refused = (options: Parameters<typeof NativeLibraries.declare>[1]) =>
      NativeLibraries.declare(shop, options).then(String, String);
    expect(await refused({ library: "org.example:login", plugin: "login" })).toContain("one exact version");
    expect(await refused({ library: LIBRARY, plugin: "../login" })).toContain("is not a plugin id");
    expect(await refused({ library: LIBRARY, plugin: "login", repository: "http://maven.example.com" })).toContain(
      "https address",
    );
    const dir = path.join(root, "apps/shop/native/kiosk");
    await mkdir(dir, { recursive: true });
    await writeFile(path.join(dir, "native-plugin.json"), JSON.stringify({ id: "kiosk", apiVersion: 1, methods: [] }));
    expect(await refused({ library: LIBRARY, plugin: "kiosk" })).toContain("has no Android code yet");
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
