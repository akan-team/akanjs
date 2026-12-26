import { afterEach, expect, spyOn, test } from "bun:test";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { binaryHash, lockLibraries, lockProblem, outsideLibraries } from "../src/api.ts";
import { defineConfig } from "../src/config.ts";
import { loadMavenLock } from "../src/lib/maven.ts";
import { madeUpMaven, REPOSITORY } from "./fixtures/made-up-maven.ts";

const LOGIN = "org.example:login:1.0";
const server = spyOn(globalThis, "fetch");
const home = process.env.AKAN_NATIVE_HOME;

afterEach(() => {
  server.mockReset();
  if (home === undefined) delete process.env.AKAN_NATIVE_HOME;
  else process.env.AKAN_NATIVE_HOME = home;
});

/** An app whose plugin "login" brings a library, with a server that has it and a cache of its own. */
function shop() {
  const appDir = join(mkdtempSync(join(tmpdir(), "akan-native-api-lock-")), "shop");
  process.env.AKAN_NATIVE_HOME = join(appDir, "..", "home");
  const write = (name: string, text: string) => {
    mkdirSync(dirname(join(appDir, name)), { recursive: true });
    writeFileSync(join(appDir, name), text);
  };
  const pluginOf = (
    id: string,
    platform: "android" | "ios",
    native: { sources: string[]; [name: string]: unknown },
  ) => {
    for (const source of native.sources) write(`native/${id}/${source.replace("*", "Plugin")}`, "");
    const manifest = { id, apiVersion: 1, methods: ["start"], events: [], [platform]: native };
    write(`native/${id}/native-plugin.json`, JSON.stringify(manifest));
  };
  const plugin = (id: string, maven: string[]) =>
    pluginOf(id, "android", {
      sources: ["android/*.kt"],
      class: "shop.Plugin",
      maven,
      mavenRepositories: [{ url: REPOSITORY, groups: ["org.example"] }],
    });
  const config = (...plugins: string[]) =>
    defineConfig({
      app: { id: "com.example.shop", name: "Shop", version: "1.0.0" },
      web: { dir: "web" },
      plugins: plugins.map((id) => `./native/${id}`),
    });
  write("web/index.html", "");
  plugin("login", [LOGIN]);
  server.mockImplementation(madeUpMaven({ [LOGIN]: {} }).fetcher);
  return { appDir, config, plugin, pluginOf, lockFile: join(appDir, "native", "native.lock.json") };
}

test("the plugins of every target are locked, and a check writes nothing", async () => {
  const { appDir, config, lockFile } = shop();
  const configs = [config(), config("login")];
  expect(await lockLibraries({ appDir, configs, check: true })).toMatchObject({ state: "outdated", added: [LOGIN] });
  expect(existsSync(lockFile)).toBe(false);
  expect(await lockLibraries({ appDir, configs })).toMatchObject({ state: "written", path: lockFile, libraries: 1 });
  expect(Object.keys(JSON.parse(readFileSync(lockFile, "utf8")).android.artifacts)).toEqual([LOGIN]);
  expect(await lockLibraries({ appDir, configs, check: true })).toMatchObject({ state: "current" });
  expect(await lockLibraries({ appDir, configs: [config()] })).toMatchObject({ state: "removed", removed: [LOGIN] });
});

test("a library no repository has, or a plugin that is not there, is a mistake in the settings", async () => {
  const { appDir, config, plugin } = shop();
  plugin("login", ["org.example:login:2.0"]);
  const refused = await lockLibraries({ appDir, configs: [config("login")] }).catch((error: unknown) => error);
  expect(refused).toMatchObject({ code: "CONFIG_INVALID", message: expect.stringContaining("org.example:login:2.0") });
  const missing = await lockLibraries({ appDir, configs: [config("maps")] }).catch((error: unknown) => error);
  expect(missing).toMatchObject({ code: "CONFIG_INVALID", message: expect.stringContaining("./native/maps") });
});

test("a build's lock is judged without a server", async () => {
  const { appDir, config, plugin } = shop();
  const configs = [config("login")];
  expect(await lockProblem({ appDir, configs: [config()] })).toBe(null);
  expect(await lockProblem({ appDir, configs })).toContain(LOGIN);
  await lockLibraries({ appDir, configs });
  server.mockClear();
  expect(await lockProblem({ appDir, configs })).toBe(null);
  plugin("login", [LOGIN, "org.example:net:1.0"]);
  expect(await lockProblem({ appDir, configs })).toContain("org.example:net:1.0");
  expect(server).not.toHaveBeenCalled();
});

test("what a lib's plugin would bring counts beside the plugins the app names itself", () => {
  const { appDir, plugin } = shop();
  const rootsOf = (name: string) => loadMavenLock().closures.find((set) => set.name === name)?.roots ?? [];
  const messaging = rootsOf("fcm");
  const scanner = rootsOf("fcm-document-scanner").filter((root) => !messaging.includes(root));
  const beside = (named: string) =>
    outsideLibraries({ appDir, plugins: [named], shipped: [], unnamed: [{ maven: scanner }] });
  plugin("messages", messaging);
  expect(beside("./native/messages")).toEqual([[]]);
  expect(beside("./native/none")).toEqual([scanner]);
  expect(scanner).not.toEqual([]);
});

test("the hash of a framework's file is read from its address, and a build of iOS wants it in the lock", async () => {
  const { appDir, config, pluginOf } = shop();
  const url = "https://ios.example.com/sdk.zip";
  server.mockImplementation(
    (async (asked: string) =>
      new Response(asked === url ? "a framework" : null, { status: asked === url ? 200 : 404 })) as typeof fetch,
  );
  const sha256 = await binaryHash(url);
  expect(sha256).toBe(createHash("sha256").update("a framework").digest("hex"));
  const missing = await binaryHash("https://ios.example.com/none.zip").catch((error: unknown) => error);
  expect(missing).toMatchObject({ code: "CONFIG_INVALID", message: expect.stringContaining("none.zip") });
  pluginOf("maps", "ios", { sources: ["ios/*.swift"], class: "ShopPlugin", xcframeworks: [{ url, sha256 }] });
  expect(await lockProblem({ appDir, configs: [config()], iosConfigs: [config("maps")] })).toContain(url);
  expect(await lockProblem({ appDir, configs: [config("maps")], iosConfigs: [config()] })).toBe(null);
});
