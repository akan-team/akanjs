import { afterEach, describe, expect, mock, spyOn, test } from "bun:test";
import { createPrivateKey, createPublicKey, generateKeyPairSync } from "node:crypto";
import { mkdtemp } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { CommandContainer, getArgMetas, getTargetMetas } from "@akanjs/devkit/command";
import type { AppExecutor } from "@akanjs/devkit/executors";
import { NativeApp } from "@akanjs/devkit/mobile";
import { createCallRecorder, createFakeExecutor, tempRoots, writeText } from "@akanjs/devkit/test/testHelpers";
import { UpdateCommand } from "./update.command";
import { UpdateRunner } from "./update.runner";
import { UpdateScript } from "./update.script";

const repoRoot = path.resolve(import.meta.dir, "../../../..");

afterEach(() => {
  CommandContainer.clear();
  mock.restore();
});
const track = tempRoots();

describe("pack-update", () => {
  test("packs a desktop app through its own path, and each kind refuses the other's flags", async () => {
    const script = CommandContainer.get(UpdateScript);
    const recorder = createCallRecorder();
    const app = createFakeExecutor(
      "demo",
      { scanSync: async (...args: unknown[]) => recorder.record("scanSync", ...args) },
      recorder,
    );
    const { packAppUpdate, packUpdate } = script.updateRunner;
    script.updateRunner.packAppUpdate = async (...args: unknown[]) => {
      recorder.record("runner.packAppUpdate", ...args);
      return undefined as never;
    };
    script.updateRunner.packUpdate = async (...args: unknown[]) => {
      recorder.record("runner.packUpdate", ...args);
      return undefined as never;
    };
    const command = CommandContainer.get(UpdateCommand);
    const handler = getTargetMetas(UpdateCommand).find((meta) => meta.key === "packUpdate")?.handler;
    const pack = async (
      platform: string,
      flags: { against?: string; arch?: string; sign?: boolean; previous?: string },
    ) =>
      await handler?.call(
        command,
        app,
        platform,
        "default",
        "main",
        null,
        flags.against ?? null,
        false,
        false,
        null,
        flags.arch ?? null,
        flags.sign ?? false,
        false,
        flags.previous ?? null,
      );
    try {
      await pack("desktop", { arch: "x64", sign: true, previous: "app/previous.tar.gz" });
      await pack("windows", { arch: "x64" });
      await expect(pack("linux", { against: "store/bundle.json" })).rejects.toThrow("a desktop app is packed whole");
      await expect(pack("desktop", { against: "store/bundle.json" })).rejects.toThrow(
        "--against and --public-env compare a phone's web bundle with its store build; a desktop app is packed whole.",
      );
      await expect(pack("android", { arch: "x64" })).rejects.toThrow(
        "--arch, --sign, --notarize and --previous pack a desktop app; android packs its web bundle.",
      );
    } finally {
      Object.assign(script.updateRunner, { packAppUpdate, packUpdate });
    }

    expect(recorder.calls).toContainEqual({
      name: "runner.packAppUpdate",
      args: [app, { target: "default", env: "main", arch: "x64", sign: true, previous: "app/previous.tar.gz" }],
    });
    expect(recorder.calls).toContainEqual({
      name: "runner.packAppUpdate",
      args: [app, { target: "default", env: "main", os: "windows", arch: "x64" }],
    });
    expect(recorder.names()).not.toContain("runner.packUpdate");
    const optionNames = getArgMetas(UpdateCommand, "packUpdate")[1].map((meta) => meta.name);
    expect(optionNames.slice(-4)).toEqual(["arch", "sign", "notarize", "previous"]);
  });
});

describe("UpdateRunner", () => {
  const mobileApp = (targets: Record<string, object>) =>
    ({
      name: "demo",
      cwdPath: "/repo/apps/demo",
      workspace: { workspaceRoot: "/repo" },
      getDevPort: async () => 1,
      getConfig: async () => ({
        basePaths: new Set<string>(),
        i18n: { defaultLocale: "en", locales: ["en"] },
        native: { targets },
      }),
    }) as unknown as AppExecutor;
  const target = (name: string) => ({ name, appName: "Demo", appId: "com.demo.app", version: "1.0.0", buildNum: 1 });
  test("--republish signs one desktop target's release again and builds nothing, and a desktop pack takes one target", async () => {
    const app = mobileApp({ store: target("store"), admin: target("admin") });
    const runner = new UpdateRunner();
    const republish = "1.0.0-1";
    await expect(runner.publishUpdate(app, "android", { target: "store", republish })).rejects.toThrow(
      "--republish signs a desktop release again; android publishes its web bundle from a build.",
    );
    await expect(runner.publishUpdate(app, "desktop", { target: "all", republish })).rejects.toThrow(
      "--republish signs one target's release again; pass --target <name>.",
    );
    await expect(runner.publishUpdate(app, "desktop", { target: "store", republish, sign: true })).rejects.toThrow(
      "--republish builds nothing: --sign and --notarize sign a build's app.",
    );
    await expect(runner.publishUpdate(app, "desktop", { target: "store", republish })).rejects.toThrow(
      "Native target 'store' has no updates",
    );
    await expect(runner.packAppUpdate(app, { target: "all" })).rejects.toThrow(
      "pack-update packs one native target at a time; pass --target <name>.",
    );
  });

  test("--platform names another computer's OS to sign its release again, and never to build one", async () => {
    const app = mobileApp({ store: target("store") });
    const runner = new UpdateRunner();
    const asked: unknown[][] = [];
    const republished = spyOn(NativeApp.prototype, "republishUpdate").mockImplementation(async (...args) => {
      asked.push(args);
      throw new Error("asked");
    });
    const republish = "1.0.0-1";
    const host = NativeApp.desktopPlatform();
    const [other, another] = (["macos", "windows", "linux"] as const).filter((os) => os !== host);
    try {
      await expect(runner.publishUpdate(app, "windows", { republish, arch: "x64" })).rejects.toThrow("asked");
      await expect(runner.publishUpdate(app, "macos", { republish })).rejects.toThrow("asked");
      await expect(runner.publishUpdate(app, "desktop", { republish })).rejects.toThrow("asked");
      expect(asked.map(([os, options]) => [os, (options as { arch?: string }).arch])).toEqual([
        ["windows", "x64"],
        ["macos", "arm64"],
        [host, undefined],
      ]);
      await expect(runner.publishUpdate(app, "macos", { republish, arch: "x64" })).rejects.toThrow(
        "A macOS app is built for Apple silicon (arm64) only.",
      );
      for (const os of [other, another] as const)
        await expect(runner.publishUpdate(app, os ?? "linux", {})).rejects.toThrow(
          `A ${os} app is built on ${os}, and this computer is ${host}: sign one built there with --pack, or a published one again with --republish.`,
        );
    } finally {
      republished.mockRestore();
    }
    const platforms = getArgMetas(UpdateCommand, "publishUpdate")[1].find(({ name }) => name === "platform");
    expect(platforms).toMatchObject({
      argsOption: { default: "desktop", enum: ["desktop", "macos", "windows", "linux", "android", "ios"] },
    });
  });

  test("--pack signs a desktop pack built elsewhere: no build flags, and the target, env and CPU are the pack's", async () => {
    const app = mobileApp({ store: target("store"), admin: target("admin") });
    const runner = new UpdateRunner();
    const pack = track({ root: await mkdtemp(path.join(os.tmpdir(), "akan-desktop-pack-")) }).root;
    const record = {
      schema: 2,
      kind: "app",
      app: "demo",
      target: "store",
      env: "main",
      platform: "windows",
      arch: "x64",
    };
    await writeText(path.join(pack, "pack.json"), JSON.stringify(record));
    await expect(runner.publishUpdate(app, "ios", { pack })).rejects.toThrow(
      "--pack signs a desktop app's pack; a phone's goes up with `akan push-update --pack`.",
    );
    await expect(runner.publishUpdate(app, "desktop", { pack, notarize: true })).rejects.toThrow(
      "--pack signs an app built and code-signed elsewhere: --sign, --notarize and --republish do not go with it.",
    );
    await expect(runner.publishUpdate(app, "desktop", { pack, target: "admin", arch: "arm64" })).rejects.toThrow(
      `${pack} holds demo/store for env main on windows-x64, not the target, arch given; leave --platform, --target, --env and --arch out to take the pack's.`,
    );
    await expect(runner.publishUpdate(app, "linux", { pack })).rejects.toThrow("not the platform given");
    await expect(runner.publishUpdate(app, "windows", { pack, target: "store", env: "main" })).rejects.toThrow(
      "Native target 'store' has no updates",
    );
    await writeText(path.join(pack, "pack.json"), JSON.stringify({ ...record, env: "local" }));
    await expect(runner.publishUpdate(app, "desktop", { pack })).rejects.toThrow(
      "publishUpdate --env local is blocked",
    );
  });

  test("a desktop pack that names an OS is refused on a host of another, before anything builds", async () => {
    const app = mobileApp({ store: target("store"), admin: target("admin") });
    const runner = new UpdateRunner();
    const host = NativeApp.desktopPlatform();
    for (const system of ["macos", "windows", "linux"] as const)
      await expect(runner.packAppUpdate(app, { target: "all", os: system })).rejects.toThrow(
        system === host
          ? "pack-update packs one native target at a time; pass --target <name>."
          : `--platform ${system} needs a ${system} build host, and this one is ${host}.`,
      );
  });

  test("publish-update checks every target's updates settings and signing key before it builds anything", async () => {
    const home = track({ root: await mkdtemp(path.join(os.tmpdir(), "akan-native-home-")) }).root;
    const pem = generateKeyPairSync("ed25519").privateKey.export({ type: "pkcs8", format: "pem" }).toString();
    await writeText(path.join(home, "keys", "com.demo.app.update.key"), pem);
    const { x } = createPublicKey(createPrivateKey(pem)).export({ format: "jwk" });
    const updates = {
      url: "https://releases.example.com/demo",
      publicKey: Buffer.from(x ?? "", "base64url").toString("base64"),
    };
    const recorder = createCallRecorder();
    const publishing = (admin: object) =>
      ({
        name: "demo",
        cwdPath: path.join(repoRoot, "apps/minimal"),
        dist: { cwdPath: home },
        workspace: { workspaceRoot: repoRoot },
        getScanInfo: () => ({ getLibs: () => [] }),
        collectPlugins: async () => [],
        getConfig: async () => ({
          basePaths: new Set<string>(),
          routes: [],
          api: { prefix: "/api", websocketPrefix: "/ws" },
          images: { remotePatterns: [] },
          i18n: { defaultLocale: "en", locales: ["en"] },
          native: { targets: { store: { ...target("store"), updates }, admin: { ...target("admin"), ...admin } } },
        }),
        prepareCommand: async () => {
          recorder.record("build");
          throw new Error("built");
        },
        logger: { warn: () => undefined },
      }) as unknown as AppExecutor;
    const saved = {
      AKAN_NATIVE_HOME: process.env.AKAN_NATIVE_HOME,
      AKAN_NATIVE_UPDATE_KEY: process.env.AKAN_NATIVE_UPDATE_KEY,
    };
    process.env.AKAN_NATIVE_HOME = home;
    delete process.env.AKAN_NATIVE_UPDATE_KEY;
    try {
      await expect(new UpdateRunner().publishUpdate(publishing({}), "android", { target: "all" })).rejects.toThrow(
        "Native target 'admin' has no updates: add native.updates: { url, publicKey } to akan.config.ts",
      );
      const otherKey = generateKeyPairSync("ed25519")
        .publicKey.export({ format: "der", type: "spki" })
        .subarray(12)
        .toString("base64");
      await expect(
        new UpdateRunner().publishUpdate(publishing({ updates: { ...updates, publicKey: otherKey } }), "android", {
          target: "all",
        }),
      ).rejects.toThrow("Native target 'admin': the key at");
      await expect(
        new UpdateRunner().publishUpdate(publishing({ updates }), "android", {
          target: "all",
          revoke: ["0123456789abcdef"],
        }),
      ).rejects.toThrow("Native target 'store': --revoke 0123456789abcdef: updates.publicKeys holds");
      await expect(
        new UpdateRunner().publishUpdate(publishing({ updates }), "android", {
          target: "all",
          resetSequence: true,
        }),
      ).rejects.toThrow("Native target 'store': --reset-sequence counts only in a release that revokes a key");
    } finally {
      for (const [key, value] of Object.entries(saved))
        if (value === undefined) delete process.env[key];
        else process.env[key] = value;
    }
    expect(recorder.names()).toEqual([]);
  });

  test("update-keygen says where a desktop app's url comes from, and prints a phone's key as before", async () => {
    const home = track({ root: await mkdtemp(path.join(os.tmpdir(), "akan-native-home-")) }).root;
    const pem = generateKeyPairSync("ed25519").privateKey.export({ type: "pkcs8", format: "pem" }).toString();
    await writeText(path.join(home, "keys", "com.demo.app.update.key"), pem);
    const { x } = createPublicKey(createPrivateKey(pem)).export({ format: "jwk" });
    const publicKey = Buffer.from(x ?? "", "base64url").toString("base64");
    const logged: string[] = [];
    const keygen = {
      name: "demo",
      cwdPath: path.join(repoRoot, "apps/minimal"),
      dist: { cwdPath: home },
      workspace: { workspaceRoot: repoRoot },
      getScanInfo: () => ({ getLibs: () => [] }),
      collectPlugins: async () => [],
      getDevPort: async () => 8282,
      getConfig: async () => ({
        basePaths: new Set<string>(),
        routes: [],
        api: { prefix: "/api", websocketPrefix: "/ws" },
        images: { remotePatterns: [] },
        i18n: { defaultLocale: "en", locales: ["en"] },
        native: { targets: { store: target("store") } },
      }),
      log: (message: string) => logged.push(message),
      logger: { warn: () => undefined },
    } as unknown as AppExecutor;
    const saved = {
      AKAN_NATIVE_HOME: process.env.AKAN_NATIVE_HOME,
      AKAN_NATIVE_UPDATE_KEY: process.env.AKAN_NATIVE_UPDATE_KEY,
    };
    process.env.AKAN_NATIVE_HOME = home;
    delete process.env.AKAN_NATIVE_UPDATE_KEY;
    try {
      await new UpdateRunner().updateKeygen(keygen, "android");
      const phone = logged.splice(0);
      await new UpdateRunner().updateKeygen(keygen, "desktop");

      const placeholder = `  native: { updates: { url: "https://…/demo", publicKeys: [${JSON.stringify(publicKey)}] } }`;
      expect(phone).toHaveLength(3);
      expect(phone[1]).toBe(placeholder);
      expect(phone[2]).toStartWith("  keyId ");
      expect(logged).toEqual([
        phone[0],
        placeholder,
        "  url: hosted on Akan Cloud, register this public key as an external key on the release screen and use the URL it gives; self-hosted, the public address you upload the release to",
        phone[2],
      ]);
    } finally {
      for (const [key, value] of Object.entries(saved))
        if (value === undefined) delete process.env[key];
        else process.env[key] = value;
    }
  });
});
