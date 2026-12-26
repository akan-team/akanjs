import { describe, expect, test } from "bun:test";
import { mkdir, symlink, writeFile } from "node:fs/promises";
import path from "node:path";
import type { Sys } from "../command";
import { AppExecutor, LibExecutor, WorkspaceExecutor } from "../executors";
import { tempDirs, writeJson, writeText } from "../test/testHelpers";
import { getMobileTargets } from "./mobileTarget";
import { NativeApp } from "./nativeApp";
import { NativeLibraryPlan } from "./nativeLibraryPlan";

const makeTempRoot = tempDirs("akan-native-library-plan-");
const repoRoot = path.resolve(import.meta.dir, "../../../..");
const LIBRARY = "org.example:login-sdk:1.0";
const SCANNER = "com.google.android.gms:play-services-mlkit-document-scanner:16.0.0";

//? The repository's node_modules holds akanjs, whose build API knows the sets of libraries akanjs pins.
const workspaceWith = async (apps: Record<string, string>) => {
  const root = await makeTempRoot();
  await symlink(path.join(repoRoot, "node_modules"), path.join(root, "node_modules"));
  await writeJson(path.join(root, "package.json"), { name: "repo", version: "1.0.0", dependencies: {} });
  await writeJson(path.join(root, "tsconfig.json"), {
    compilerOptions: { paths: { "@libs/*": ["./libs/*"], "@apps/*": ["./apps/*"] } },
  });
  await writeText(path.join(root, ".gitignore"), "node_modules\n");
  const sysAt = async (folder: string, config: string) => {
    const dir = path.join(root, folder);
    await writeText(path.join(dir, "akan.config.ts"), `export default { ${config} };\n`);
    await writeJson(path.join(dir, "tsconfig.json"), { compilerOptions: { target: "ESNext", paths: {} } });
    await writeJson(path.join(dir, "package.json"), { name: path.basename(dir), version: "1.0.0", dependencies: {} });
  };
  await sysAt("libs/account", "");
  for (const [name, native] of Object.entries(apps)) {
    await sysAt(`apps/${name}`, native);
    await writeText(path.join(root, `apps/${name}/ui/Login.tsx`), 'import { login } from "@libs/account/common";\n');
  }
  const workspace = WorkspaceExecutor.fromRoot({ workspaceRoot: root, repoName: "repo" });
  const account: Sys = LibExecutor.from(workspace, "account");
  return { root, workspace, account };
};

const shopIn = async () => {
  const { root, workspace } = await workspaceWith({ shop: "" });
  const shop: Sys = AppExecutor.from(workspace, "shop");
  const read = async (file: string) => await Bun.file(path.join(root, "apps/shop/native", file)).text();
  return { root, shop, read };
};

describe("NativeLibraryPlan", () => {
  test("makes a plugin that answers on every platform, and names the library in it", async () => {
    const { shop, read } = await shopIn();
    const plan = await NativeLibraryPlan.of(shop, {
      library: LIBRARY,
      plugin: NativeLibraryPlan.pluginFor(LIBRARY),
      repository: "https://maven.example.com/",
    });
    expect({ folder: plan.folder, isNew: plan.isNew }).toEqual({ folder: "apps/shop/native/login-sdk", isNew: true });
    expect(plan.apps.map(({ name }) => name)).toEqual(["shop"]);
    expect(await shop.exists("native")).toBe(false);
    await plan.write();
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

  test("another version takes the place of the one there", async () => {
    const { shop, read } = await shopIn();
    await (await NativeLibraryPlan.of(shop, { library: LIBRARY, plugin: "login" })).write();
    const plan = await NativeLibraryPlan.of(shop, { library: "org.example:login-sdk:2.0", plugin: "login" });
    expect(plan.isNew).toBe(false);
    await plan.write();
    expect(JSON.parse(await read("login/native-plugin.json")).android.maven).toEqual(["org.example:login-sdk:2.0"]);
  });

  test("refuses what no lock takes, before anything is written, in a lib too", async () => {
    const { shop } = await shopIn();
    const { account } = await workspaceWith({});
    const refused = (sys: Sys, options: Parameters<typeof NativeLibraryPlan.of>[1]) =>
      NativeLibraryPlan.of(sys, options).then(String, String);
    expect(await refused(shop, { library: "org.example:login", plugin: "login" })).toContain("one exact version");
    for (const version of ["1.+", "1.0-SNAPSHOT", "latest.release"])
      expect(await refused(account, { library: `org.example:login:${version}`, plugin: "login" })).toContain(
        "one released version",
      );
    expect(await refused(shop, { library: LIBRARY, plugin: "../login" })).toContain("is not a plugin id");
    expect(
      await refused(shop, { library: LIBRARY, plugin: "login", repository: "http://maven.example.com" }),
    ).toContain("https address");
    const dir = path.join(shop.cwdPath, "native/kiosk");
    await mkdir(dir, { recursive: true });
    await writeFile(path.join(dir, "native-plugin.json"), JSON.stringify({ id: "kiosk", apiVersion: 1, methods: [] }));
    expect(await refused(shop, { library: LIBRARY, plugin: "kiosk" })).toContain("has no Android code yet");
  });

  test("in a lib it knows beforehand which apps would ship the plugin, by the rule of the build", async () => {
    const { account } = await workspaceWith({
      byid: 'native: { plugins: ["login"] }',
      byfolder: 'native: { plugins: ["../../libs/account/native/login"] }',
      pushing: 'native: { permissions: ["push"] }',
      plain: "native: {}",
      web: "",
    });
    const appsFor = async (library: string) => {
      const { apps, waiting, paths } = await NativeLibraryPlan.of(account, { library, plugin: "login" });
      return {
        ships: apps.map(({ name }) => name).sort(),
        waits: waiting.map(({ name }) => name).sort(),
        locks: paths.filter((file) => file.endsWith("native.lock.json")).length,
      };
    };
    expect(await appsFor(LIBRARY)).toEqual({ ships: ["byfolder", "byid"], waits: ["plain", "pushing"], locks: 2 });
    expect(await appsFor(SCANNER)).toEqual({ ships: ["byfolder", "byid", "pushing"], waits: ["plain"], locks: 3 });
    expect(await account.exists("native")).toBe(false);
  });

  test("an app that has not named a lib's plugin leaves it out of Android only, and says so", async () => {
    const { workspace, account } = await workspaceWith({ plain: "native: {}", byid: 'native: { plugins: ["login"] }' });
    await (await NativeLibraryPlan.of(account, { library: LIBRARY, plugin: "login" })).write();
    const shipped = async (name: string, platform: "android" | "ios") => {
      const app = AppExecutor.from(workspace, name);
      const [target] = await getMobileTargets(app);
      if (!target) return null;
      const { config, unnamed } = await new NativeApp(app, target).config({ platform, stageBin: false });
      const dir = path.join(account.cwdPath, "native/login");
      return { ships: config.plugins?.includes(dir), unnamed: unnamed.map(({ libraries }) => libraries) };
    };
    expect(await shipped("plain", "android")).toEqual({ ships: false, unnamed: [[LIBRARY]] });
    expect(await shipped("plain", "ios")).toEqual({ ships: true, unnamed: [] });
    expect(await shipped("byid", "android")).toEqual({ ships: true, unnamed: [] });
  });
});
