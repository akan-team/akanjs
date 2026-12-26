import { afterAll, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { AkanNativeConfig } from "../src/api.ts";
import { type BuildProfile, prepare } from "../src/lib/prepare.ts";
import { projectFromConfig } from "../src/lib/project.ts";
import {
  markPackaged,
  markSandboxed,
  markWithoutProfile,
  NATIVE_DIR,
  shellSourceDigest,
  writeDesktopResources,
} from "../src/platforms/desktop.ts";

const root = mkdtempSync(join(tmpdir(), "akan-native-desktop-"));
afterAll(() => rmSync(root, { recursive: true, force: true }));

const HOOKS = {
  AKAN_NATIVE_WEBVIEW2_DEBUG_PORT: "9222",
  AKAN_NATIVE_TEST_PANELS: "auto",
  AKAN_NATIVE_TEST_NO_THROTTLING: "1",
};

async function resources(
  name: string,
  profile: BuildProfile,
  extra: Partial<AkanNativeConfig> = {},
): Promise<{ boot: { dev: boolean; unattended?: true }; shell: object }> {
  const dir = join(root, name);
  mkdirSync(join(dir, "web"), { recursive: true });
  writeFileSync(join(dir, "web", "index.html"), "<!doctype html><html><head></head><body>hi</body></html>");
  const config: AkanNativeConfig = {
    app: { id: "com.akanjs.desktoptest", name: "Desktop Test", version: "1.0.0" },
    web: { dir: "web" },
    shell: { devtools: true },
    ...extra,
  };
  const outDir = join(dir, "out");
  mkdirSync(outDir, { recursive: true });
  const options = { mode: "production", profile, skipWebBuild: true, outDir, envFiles: false };
  const ctx = await prepare(projectFromConfig(config, dir), "windows", options);
  const folder = join(dir, "resources");
  writeDesktopResources(ctx, folder, "windows");
  const read = (file: string) => JSON.parse(readFileSync(join(folder, file), "utf8"));
  return { boot: read("boot.json"), shell: read("shell.json") };
}

describe("shell source digest", () => {
  test("follows the shell's sources even when an upgrade leaves every mtime as it was", () => {
    const dir = mkdtempSync(join(tmpdir(), "akan-native-shell-digest-"));
    try {
      const packaged = new Date("1985-10-26T08:15:00Z");
      const write = (rel: string, body: string) => {
        mkdirSync(join(dir, rel, ".."), { recursive: true });
        writeFileSync(join(dir, rel), body);
        utimesSync(join(dir, rel), packaged, packaged);
      };
      write("Cargo.toml", '[package]\nname = "akan_native_desktop"\nversion = "0.1.0"\n');
      write("src/lib.rs", "pub fn op() {}\n");
      const before = shellSourceDigest(dir);
      expect(shellSourceDigest(dir)).toBe(before);
      write("src/lib.rs", "pub fn op() {}\npub fn new_op() {}\n");
      expect(shellSourceDigest(dir)).not.toBe(before);
      write("target/debug/stale.rlib", "x");
      write("src/lib.rs", "pub fn op() {}\n");
      expect(shellSourceDigest(dir)).toBe(before);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("the shell declares the cfg the CLI passes its digest in", () => {
    expect(readFileSync(join(NATIVE_DIR, "build.rs"), "utf8")).toContain(
      'println!("cargo:rustc-check-cfg=cfg(akan_native_shell, values(any()))");',
    );
  });
});

describe("desktop resources", () => {
  test("the host is told the servers of the app", async () => {
    const serverOrigins = ["https://acme.test", "https://*.acme.test"];
    expect((await resources("servers", "release", { desktop: { serverOrigins } })).shell).toMatchObject({
      serverOrigins,
    });
    expect((await resources("no-servers", "release")).shell).not.toHaveProperty("serverOrigins");
  });

  test("the shell is told of the location when the app lists it, as a permission or as the plugin", async () => {
    expect((await resources("no-location", "release")).shell).toMatchObject({ location: false });
    const listed = {
      "by-permission": { permissions: { location: true } },
      "by-plugin": { plugins: ["geolocation"] },
    } as const;
    for (const [name, extra] of Object.entries(listed))
      expect((await resources(name, "release", extra as Partial<AkanNativeConfig>)).shell).toMatchObject({
        location: true,
      });
  });

  test("a page of a package's app is told that the app does not update itself", () => {
    const file = join(root, "packaged.json");
    const boot = (methods: string[], app: object) => ({
      v: 1,
      app: { id: "dev.test", ...app },
      plugins: { app: { methods: ["getInfo"], events: [] }, updates: { methods, events: ["progress"] } },
    });
    const read = () => JSON.parse(readFileSync(file, "utf8")) as unknown;
    writeFileSync(file, JSON.stringify(boot(["getState", "check", "download", "apply", "setChannel", "reset"], {})));
    markPackaged(file, "deb");
    expect(read()).toEqual(boot(["getState", "check", "reset"], { packagedAs: "deb" }));

    writeFileSync(file, JSON.stringify({ v: 1, app: { id: "dev.test" }, plugins: {} }));
    markPackaged(file, "deb");
    expect(read()).toEqual({ v: 1, app: { id: "dev.test", packagedAs: "deb" }, plugins: {} });

    writeFileSync(file, JSON.stringify(boot(["getState", "check", "download", "apply", "setChannel", "reset"], {})));
    markSandboxed(file);
    expect(read()).toEqual(boot(["getState", "check", "reset"], { sandboxed: true }));
  });

  test("the page of a Mac app without a profile is told that it keeps no guarded secrets, and nothing else changes", () => {
    const file = join(root, "unprofiled.json");
    const boot = (methods: string[]) => ({
      v: 1,
      plugins: { app: { methods: ["getInfo"], events: [] }, "secure-storage": { methods, events: [] } },
    });
    const read = () => JSON.parse(readFileSync(file, "utf8")) as unknown;
    writeFileSync(file, JSON.stringify(boot(["get", "set", "remove", "keys", "clear", "setLocked", "getLocked"])));
    markWithoutProfile(file);
    expect(read()).toEqual(boot(["get", "set", "remove", "keys", "clear"]));

    writeFileSync(file, JSON.stringify({ v: 1, plugins: {} }));
    markWithoutProfile(file);
    expect(read()).toEqual({ v: 1, plugins: {} });
  });

  test("the page knows an app nobody attends, which asks no question", async () => {
    expect((await resources("attended", "release")).boot).not.toHaveProperty("unattended");
    expect((await resources("kiosk", "release", { desktop: { recovery: "reload" } })).boot.unattended).toBe(true);
  });

  test("devtools in a release build is the inspector alone: the build's environment never makes it a dev build", async () => {
    const saved = Object.keys(HOOKS).map((key) => [key, process.env[key]] as const);
    Object.assign(process.env, HOOKS);
    try {
      const release = await resources("release", "release");
      // main.ts hands boot.json's dev to akan_native_init, the only switch for the shell's test hooks and debug port.
      expect(release.boot.dev).toBe(false);
      expect(release.shell).toMatchObject({ devtools: true });
      expect(JSON.stringify(release)).not.toContain("AKAN_NATIVE_");
      expect(Object.keys(release.shell)).not.toContain("devServer");
      expect((await resources("debug", "debug")).boot.dev).toBe(true);
    } finally {
      for (const [key, value] of saved) {
        if (value === undefined) delete process.env[key];
        else process.env[key] = value;
      }
    }
  });
});
