import { afterEach, expect, spyOn, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { lockLibraries } from "../src/api.ts";
import { defineConfig } from "../src/config.ts";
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
  const plugin = (id: string, maven: string[]) => {
    write(`native/${id}/android/Plugin.kt`, "");
    const android = {
      sources: ["android/*.kt"],
      class: "shop.Plugin",
      maven,
      mavenRepositories: [{ url: REPOSITORY, groups: ["org.example"] }],
    };
    write(
      `native/${id}/native-plugin.json`,
      JSON.stringify({ id, apiVersion: 1, methods: ["start"], events: [], android }),
    );
  };
  const config = (...plugins: string[]) =>
    defineConfig({
      app: { id: "com.example.shop", name: "Shop", version: "1.0.0" },
      web: { dir: "web" },
      plugins: plugins.map((id) => `./native/${id}`),
    });
  write("web/index.html", "");
  plugin("login", [LOGIN]);
  server.mockImplementation(madeUpMaven({ [LOGIN]: {} }).fetcher);
  return { appDir, config, plugin, lockFile: join(appDir, "native", "native.lock.json") };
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
