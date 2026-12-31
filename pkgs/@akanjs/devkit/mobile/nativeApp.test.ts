import { describe, expect, test } from "bun:test";
import path from "node:path";
import type { AkanPlugin, AkanRouteConfig } from "akanjs";
import { iosSigningFromEnv } from "akanjs/native/api";
import { BASE_PLUGINS } from "akanjs/native/config";
import type { AkanNativeTarget } from "../akanConfig";
import type { App } from "../command";
import { CsrArtifactBuilder } from "../frontendBuild/csrArtifactBuilder";
import { tempDirs, writeText } from "../test/testHelpers";
import { NativeApp } from "./nativeApp";
import { NativePublicEnv } from "./nativePublicEnv";

const makeTempRoot = tempDirs("akan-native-app-");

const target = (config: Partial<AkanNativeTarget> = {}) => ({
  name: config.name ?? "default",
  config: {
    name: config.name ?? "default",
    appName: "Portal",
    appId: "com.portal.app",
    version: "1.0.0",
    buildNum: 1,
    ...config,
  },
});

const appDir = "/repo/apps/portal";
const nativeDir = "/repo/dist/native/portal";

const fakeApp = (plugins: AkanPlugin[] = [], routes: AkanRouteConfig[] = [], webOnly: string[] = []) =>
  ({
    name: "portal",
    cwdPath: appDir,
    workspace: { workspaceRoot: "/repo" },
    getScanInfo: () => ({ getLibs: () => [] }),
    dist: { cwdPath: "/repo/dist/apps/portal" },
    getConfig: async () => ({
      i18n: { locales: ["en", "ko"] },
      api: { prefix: "/api", websocketPrefix: "/ws" },
      images: { remotePatterns: [] },
      routes,
      assets: { pruneFonts: true, keepFonts: [], webOnly },
    }),
    getDevPort: async () => 8284,
    collectPlugins: async () => plugins,
    logger: { warn: () => undefined },
  }) as unknown as App;

describe("NativeApp", () => {
  test("keeps each target's web root and each platform's output apart, outside the dist akan build empties", () => {
    const admin = new NativeApp(fakeApp(), target({ name: "admin", basePath: "admin" }));

    expect(admin.web.dir).toBe(path.join(nativeDir, "admin/web"));
    expect(admin.outDir("ios")).toBe(path.join(nativeDir, "admin/build/ios"));
    expect(admin.outDir("android")).toBe(path.join(nativeDir, "admin/build/android"));
    expect(admin.devOutDir("macos")).toBe(path.join(nativeDir, "admin/dev/macos"));
    expect(admin.updatesDir).toBe(path.join(nativeDir, "admin/updates"));
    expect(path.relative("/repo/dist/apps/portal", admin.targetRoot)).toStartWith("..");
  });

  describe("the server a release build's page calls", () => {
    const runtimeEnvOf = async (
      env: "local" | "debug",
      options: { server?: boolean; routes?: AkanRouteConfig[]; config?: Partial<AkanNativeTarget> } = {},
    ) => {
      const nativeApp = new NativeApp(fakeApp([], options.routes), target(options.config), env);
      let seen: Record<string, string> | undefined;
      nativeApp.assembleWeb = async () => undefined as never;
      nativeApp.prepare = async () =>
        ({
          config: {},
          api: {
            requestedDistribution: () => ({ notice: null, unused: [] }),
            build: async ({ env }: { env?: Record<string, string> }) => {
              seen = env;
              return { artifacts: [], warnings: [] };
            },
          },
        }) as never;
      await nativeApp.build("linux", options.server ? { server: { dir: "/s", entry: "main.js", env: {} } } : {});
      return seen;
    };

    test("a local release calls the app's own dev server, not 8282", async () => {
      expect(await runtimeEnvOf("local")).toEqual({ PUBLIC_AKAN_SERVER_URL: "http://localhost:8284" });
    });

    test("a cloud release and a release carrying its server name none", async () => {
      expect(await runtimeEnvOf("debug")).toEqual({});
      expect(await runtimeEnvOf("local", { server: true })).toEqual({});
    });

    test("a cloud release calls the routes' domain for its basePath, and the target's serverUrl over it", async () => {
      const routes = [{ basePath: "kiosk", domains: { debug: ["kiosk-debug.example.com"] } }];
      const config = { basePath: "kiosk" };
      expect(await runtimeEnvOf("debug", { routes, config })).toEqual({
        PUBLIC_AKAN_SERVER_URL: "https://kiosk-debug.example.com",
      });
      expect(
        await runtimeEnvOf("debug", { routes, config: { ...config, serverUrl: { debug: "http://10.0.0.5:8080" } } }),
      ).toEqual({ PUBLIC_AKAN_SERVER_URL: "http://10.0.0.5:8080" });
      expect(
        await runtimeEnvOf("debug", { routes, config: { serverUrl: { main: "https://api.example.com" } } }),
      ).toEqual({});
    });

    test("an AKAN_PUBLIC_SERVER_URL the bundle was built with is left to win", async () => {
      process.env.AKAN_PUBLIC_SERVER_URL = "http://192.168.0.10:8284";
      try {
        expect(await runtimeEnvOf("local")).toEqual({});
      } finally {
        delete process.env.AKAN_PUBLIC_SERVER_URL;
      }
    });
  });

  describe("the server a release carries, signed or not", () => {
    const releasing = async () => {
      const root = await makeTempRoot();
      const appPath = path.join(root, "apps/portal");
      await writeText(
        path.join(appPath, "env/env.server.main.ts"),
        'export const env = { security: { jwtSecret: "main-jwt-0123456789" } };\n',
      );
      const server = { dir: path.join(root, "server"), entry: "main.js", env: {} };
      await writeText(path.join(server.dir, "main.js"), 'const jwt = "main-jwt-0123456789";\n');
      const app = {
        ...fakeApp(),
        cwdPath: appPath,
        workspace: { workspaceRoot: root },
        logger: { info: () => undefined, warn: () => undefined },
      } as unknown as App;
      const updates = { url: "https://releases.example.com/portal", publicKey: `${"a".repeat(43)}=` };
      const nativeApp = new NativeApp(app, target({ updates }), "main");
      const built: string[] = [];
      nativeApp.assembleWeb = async () => undefined as never;
      nativeApp.prepare = async () =>
        ({
          config: {},
          api: {
            requestedDistribution: () => ({ notice: null, unused: [] }),
            build: async ({ profile }: { profile: string }) => {
              built.push(profile);
              return { artifacts: [], warnings: [] };
            },
            publishUpdate: async () => {
              built.push("update");
              return {};
            },
          },
        }) as never;
      return { appPath, server, nativeApp, built };
    };

    test("an unsigned release build and an unsigned update are refused when it holds a secret, a debug build is not searched", async () => {
      const { server, nativeApp, built } = await releasing();
      await expect(nativeApp.build("linux", { server })).rejects.toThrow(
        "main.js holds apps/portal/env/env.server.main.ts security.jwtSecret",
      );
      await expect(nativeApp.publishUpdate("linux", { server })).rejects.toThrow("security.jwtSecret");
      await nativeApp.build("linux", { server, profile: "debug" });
      expect(built).toEqual(["debug"]);
    });

    test("an env file that cannot be evaluated stops the release instead of going unsearched", async () => {
      const { appPath, server, nativeApp, built } = await releasing();
      await writeText(path.join(server.dir, "main.js"), "\n");
      await writeText(path.join(appPath, "env/env.server.develop.ts"), 'export { env } from "./missing";\n');
      await expect(nativeApp.build("linux", { server })).rejects.toThrow(
        "The server this app carries was not searched for the secret values of apps/portal/env/env.server.develop.ts",
      );
      expect(built).toEqual([]);
    });
  });

  describe("the certificate and profile an iPhone build is signed with", () => {
    const names = {
      AKAN_NATIVE_IOS_IDENTITY: "Apple Distribution: Portal Inc. (ABCDE12345)",
      AKAN_NATIVE_IOS_PROFILE: "secrets/portal.mobileprovision",
      AKAN_NATIVE_IOS_WIDGETS_PROFILE: "secrets/widgets.mobileprovision",
      AKAN_NATIVE_IOS_TEAM: "ABCDE12345",
    };
    const signing = async (build: (nativeApp: NativeApp) => Promise<unknown>) => {
      const nativeApp = new NativeApp(fakeApp(), target(), "main");
      const asked: unknown[] = [];
      nativeApp.assembleWeb = async () => undefined as never;
      nativeApp.prepare = async () =>
        ({
          config: {},
          api: {
            iosSigningFromEnv,
            release: async ({ signing }: { signing?: unknown }) => {
              asked.push(signing);
              return {};
            },
            run: async ({ ios }: { ios?: { signing?: unknown } }) => asked.push(ios?.signing),
          },
        }) as never;
      await build(nativeApp);
      return asked[0];
    };

    test("the environment names them, and --team and --ad-hoc win over it", async () => {
      Object.assign(process.env, names);
      const named = {
        identity: names.AKAN_NATIVE_IOS_IDENTITY,
        provisioningProfile: names.AKAN_NATIVE_IOS_PROFILE,
        widgetsProvisioningProfile: names.AKAN_NATIVE_IOS_WIDGETS_PROFILE,
        teamId: "ABCDE12345",
      };
      try {
        expect(await signing((app) => app.releaseIos())).toEqual(named);
        expect(await signing((app) => app.releaseIos({ teamId: "OTHER12345", adHoc: true }))).toEqual({
          ...named,
          teamId: "OTHER12345",
          distribution: "ad-hoc",
        });
        expect(await signing((app) => app.run("ios", { device: "Jane's iPhone" }))).toEqual(named);
        expect(await signing((app) => app.run("android"))).toBeUndefined();
      } finally {
        for (const name of Object.keys(names)) delete process.env[name];
      }
    });
  });

  describe("the public env a build inlined, recorded in its bundle.json", () => {
    const publicEnv = { AKAN_PUBLIC_ENV: "main", AKAN_PUBLIC_SERVE_DOMAIN: "acme.example" };
    const building = async (
      inlined: Record<string, string>,
      updates: AkanNativeTarget["updates"],
      config: Partial<AkanNativeTarget> = {},
    ) => {
      const root = await makeTempRoot();
      const warned: string[] = [];
      const app = {
        ...fakeApp(),
        workspace: { workspaceRoot: root },
        dist: { cwdPath: path.join(root, "dist/apps/portal") },
        logger: { info: () => undefined, warn: (message: string) => warned.push(message) },
      } as unknown as App;
      await CsrArtifactBuilder.writePublicEnv(
        app,
        Object.fromEntries(
          Object.entries({ ...inlined, AKAN_PUBLIC_APP_NAME: "portal", AKAN_PUBLIC_RENDER_ENV: "csr" }).map(
            ([key, value]) => [`process.env.${key}`, JSON.stringify(value)],
          ),
        ),
      );
      const nativeApp = new NativeApp(app, target({ ...config, ...(updates ? { updates } : {}) }), "main");
      const built: string[] = [];
      const packEnv: Record<string, string>[] = [];
      const writeBundle = async (dir: string) =>
        await writeText(path.join(dir, "bundle.json"), JSON.stringify({ schema: 1, web: { hash: "w", files: 1 } }));
      nativeApp.assembleWeb = async () => undefined as never;
      nativeApp.prepare = async () =>
        ({
          config: { updates: { channel: "production" } },
          api: {
            iosSigningFromEnv: () => ({}),
            packUpdate: async ({ out, env }: { out: string; env?: Record<string, string> }) => {
              built.push("pack");
              packEnv.push(env ?? {});
              await writeBundle(out);
              return { out, manifest: { app: "com.portal.app", version: "1.0.0", nativeApi: "n", files: [] } };
            },
            release: async ({ outDir }: { outDir: string }) => {
              built.push("release");
              await writeBundle(outDir);
              return {};
            },
          },
        }) as never;
      return { root, nativeApp, built, warned, packEnv };
    };
    const updates = { url: "https://releases.example.com/portal", publicKey: `${"a".repeat(43)}=` };

    test("a pack and a release record what the CSR build inlined, and the pack's record carries its hash", async () => {
      const { root, nativeApp } = await building(publicEnv, updates);
      const { pack } = await nativeApp.packUpdate("android", { out: path.join(root, "out") });
      const bundle = await Bun.file(path.join(root, "out/bundle.json")).json();
      expect(bundle.web).toEqual({
        hash: "w",
        files: 1,
        publicEnv,
        publicEnvHash: NativePublicEnv.hash(publicEnv),
        serverUrl: "https://portal-main.acme.example",
      });
      expect(pack.publicEnvHash).toBe(NativePublicEnv.hash(publicEnv));
      await nativeApp.releaseIos();
      const release = await Bun.file(path.join(nativeApp.outDir("ios"), "bundle.json")).json();
      expect(release.web.publicEnvHash).toBe(NativePublicEnv.hash(publicEnv));
    });

    test("an update hands its page the server the target names, as the store build does, and the build its calls name", async () => {
      const { root, nativeApp, packEnv } = await building(publicEnv, updates, {
        serverUrl: { main: "https://api.example.com" },
        buildNum: 7,
      });
      await nativeApp.packUpdate("android", { out: path.join(root, "out") });
      expect(packEnv).toEqual([
        { PUBLIC_AKAN_SERVER_URL: "https://api.example.com", PUBLIC_AKAN_APP_BUILD: "1.0.0+7" },
      ]);
      const bundle = await Bun.file(path.join(root, "out/bundle.json")).json();
      expect(bundle.web.serverUrl).toBe("https://api.example.com");
    });

    test("an env an update cannot carry stops a target with updates before it builds, and only warns without", async () => {
      const refused = { ...publicEnv, AKAN_PUBLIC_MAP_TOKEN: "pk.x" };
      const withUpdates = await building(refused, updates);
      await expect(withUpdates.nativeApp.releaseIos()).rejects.toThrow("AKAN_PUBLIC_MAP_TOKEN names a token");
      expect(withUpdates.built).toEqual([]);
      const without = await building(refused, undefined);
      await without.nativeApp.releaseIos();
      expect(without.built).toEqual(["release"]);
      expect(without.warned.join("\n")).toContain("bundle.json records none");
      const release = await Bun.file(path.join(without.nativeApp.outDir("ios"), "bundle.json")).json();
      expect(release.web.publicEnv).toBeUndefined();
    });
  });

  describe("a desktop app's unsigned pack", () => {
    const updates = { url: "https://releases.example.com/portal", publicKey: `${"a".repeat(43)}=` };
    const sha = (char: string) => char.repeat(64);
    const packing = async (config: Partial<AkanNativeTarget>) => {
      const root = await makeTempRoot();
      const app = {
        ...fakeApp(),
        workspace: { workspaceRoot: root },
        logger: { info: () => undefined, warn: () => undefined },
      } as unknown as App;
      const nativeApp = new NativeApp(app, target(config), "main");
      const asked: Record<string, unknown>[] = [];
      nativeApp.assembleWeb = async () => undefined as never;
      nativeApp.prepare = async () =>
        ({
          config: { updates: { channel: "pilot" } },
          api: {
            requestedDistribution: () => ({ macos: { sign: true }, unused: [] }),
            packAppUpdate: async (options: Record<string, unknown> & { out: string; previous?: string }) => {
              asked.push(options);
              return {
                build: { artifacts: [], warnings: [] },
                out: options.out,
                signer: { teamId: "TEAM123456" },
                manifest: {
                  schema: 2,
                  kind: "app",
                  app: "com.portal.app",
                  platform: "macos",
                  arch: "arm64",
                  version: "1.0.0",
                  build: 1700000000,
                  server: true,
                  files: [{ path: "app.tar", sha256: sha("b"), size: 4096 }],
                  archive: { url: `app/${sha("b")}.tar.gz`, sha256: sha("b"), gzSha256: sha("c"), size: 1024 },
                  patches: options.previous
                    ? [{ from: sha("a"), url: `app/${sha("a")}-${sha("b")}.delta.gz`, sha256: sha("d"), size: 64 }]
                    : [],
                },
              };
            },
          },
        }) as never;
      return { root, nativeApp, asked };
    };

    test("is recorded in pack.json: the archive, the app's signer and build, and the delta --previous asked for", async () => {
      const { root, nativeApp, asked } = await packing({ updates });
      const out = nativeApp.appPackDir("macos", "arm64");
      expect(out).toBe(path.join(root, "dist/native/portal/default/updates/macos-arm64"));

      const { pack } = await nativeApp.packAppUpdate("macos", { arch: "arm64", sign: true });
      expect(asked[0]).toMatchObject({ platform: "macos", out, arch: "arm64", macos: { sign: true } });
      expect(asked[0]).not.toHaveProperty("previous");
      const record = await Bun.file(path.join(out, "pack.json")).json();
      expect(record).toEqual({ ...pack, out: undefined });
      expect(record).toMatchObject({
        schema: 2,
        kind: "app",
        app: "portal",
        target: "default",
        platform: "macos",
        arch: "arm64",
        env: "main",
        channel: "pilot",
        appId: "com.portal.app",
        appVersion: "1.0.0",
        build: 1700000000,
        server: true,
        signer: { teamId: "TEAM123456" },
        archive: {
          url: `app/${sha("b")}.tar.gz`,
          tarSha256: sha("b"),
          tarSize: 4096,
          gzSha256: sha("c"),
          gzSize: 1024,
        },
      });
      expect(record).not.toHaveProperty("patch");
      expect(typeof record.cli).toBe("string");
      expect(Number.isNaN(Date.parse(record.builtAt))).toBe(false);

      const elsewhere = path.join(root, "elsewhere");
      const previous = `https://releases.example.com/portal/macos-arm64/app/${sha("a")}.tar.gz`;
      const delta = await nativeApp.packAppUpdate("macos", { out: elsewhere, previous });
      expect(asked[1]).toMatchObject({ out: elsewhere, previous });
      expect(delta.pack.patch).toEqual({
        from: sha("a"),
        url: `app/${sha("a")}-${sha("b")}.delta.gz`,
        sha256: sha("d"),
        size: 64,
      });
      expect((await Bun.file(path.join(elsewhere, "pack.json")).json()).patch).toEqual(delta.pack.patch);
    });

    test("is refused, like a republish, for a target with no updates before anything builds", async () => {
      const { nativeApp, asked } = await packing({});
      await expect(nativeApp.packAppUpdate("macos")).rejects.toThrow("Native target 'default' has no updates");
      await expect(nativeApp.republishUpdate("macos", { bundle: "1.0.0-1" })).rejects.toThrow(
        "Native target 'default' has no updates",
      );
      expect(asked).toEqual([]);
    });
  });

  test("a dev build bundles no page a release build left, and builds apart from the release it would empty", async () => {
    const root = await makeTempRoot();
    const app = {
      ...fakeApp(),
      cwdPath: path.join(root, "apps/portal"),
      workspace: { workspaceRoot: root },
      logger: { info: () => undefined, debug: () => undefined, warn: () => undefined },
    } as unknown as App;
    const nativeApp = new NativeApp(app, target());
    await writeText(path.join(nativeApp.web.dir, "index.html"), "<html>the last release</html>");
    const seen: { outDir?: string; leftover: boolean }[] = [];
    nativeApp.prepare = async () =>
      ({
        config: {},
        api: {
          dev: async ({ outDir }: { outDir?: string }) => {
            seen.push({ outDir, leftover: await Bun.file(path.join(nativeApp.web.dir, "index.html")).exists() });
            return { gateway: "http://127.0.0.1:9", exited: Promise.resolve(0), stop: async () => undefined };
          },
        },
      }) as never;

    await nativeApp.dev("windows", { upstream: "http://localhost:8282", lang: "en" });

    expect(seen).toEqual([{ outDir: nativeApp.devOutDir("windows"), leftover: false }]);
    expect(path.relative(nativeApp.outDir("windows"), nativeApp.devOutDir("windows"))).toStartWith("..");
  });

  test("a dev build calls the dev server its session follows, and not the port the app's next start would take", async () => {
    const root = await makeTempRoot();
    const app = {
      ...fakeApp(),
      workspace: { workspaceRoot: root },
      logger: { info: () => undefined, debug: () => undefined, warn: () => undefined },
    } as unknown as App;
    const nativeApp = new NativeApp(app, target(), "local");
    const urls = [(await nativeApp.server()).url];
    nativeApp.prepare = async () => {
      urls.push((await nativeApp.server()).url);
      return { config: {}, api: { dev: async () => ({ gateway: "http://127.0.0.1:9" }) } } as never;
    };
    await nativeApp.dev("windows", { upstream: "http://localhost:8555", lang: "en" });

    expect(urls).toEqual(["http://localhost:8284", "http://localhost:8555"]);
  });

  test("a dev boot that came up says so in one line: platform, device, dev server, time", () => {
    const app = { ...fakeApp(), name: "portal" } as unknown as App;
    const startedAt = performance.now() - 12_400;
    expect(new NativeApp(app, target()).readyLine("macos", { upstream: "http://localhost:8283", startedAt })).toMatch(
      /^portal desktop ready · http:\/\/localhost:8283 · 12\.\ds$/,
    );
    expect(
      new NativeApp(app, target({ name: "admin" })).readyLine("ios", {
        upstream: "http://localhost:8283",
        device: { name: "iPhone 16" },
        startedAt,
      }),
    ).toMatch(/^portal\/admin ios ready · iPhone 16 · http:\/\/localhost:8283 · 12\.\ds$/);
  });

  test("an installer is what a person downloads, on the desktops that have one", () => {
    expect(() => NativeApp.assertInstaller("windows", true)).not.toThrow();
    expect(() => NativeApp.assertInstaller("macos", true)).not.toThrow();
    expect(() => NativeApp.assertInstaller("linux", true)).not.toThrow();
    expect(() => NativeApp.assertInstaller("ios", true)).toThrow(/not for ios/);
  });

  test("a Debian package is made beside the Linux app folder, with the installer or without, and nowhere else", async () => {
    const nativeApp = new NativeApp(fakeApp(), target(), "main");
    const seen: unknown[] = [];
    nativeApp.assembleWeb = async () => undefined as never;
    nativeApp.prepare = async () =>
      ({
        config: {},
        api: {
          requestedDistribution: () => ({ notice: null, unused: [] }),
          build: async ({ linux }: { linux?: object }) => {
            seen.push(linux);
            return { artifacts: [], warnings: [] };
          },
        },
      }) as never;
    await nativeApp.build("linux");
    await nativeApp.build("linux", { packageAs: "deb" });
    await nativeApp.build("linux", { packageAs: "deb", installer: true });
    expect(seen).toEqual([undefined, { deb: true }, { appImage: true, deb: true }]);
    await expect(nativeApp.build("macos", { packageAs: "deb" })).rejects.toThrow("is built on Linux");
  });

  test("a macOS package is made beside the app, and a signed one asks for its own identity", async () => {
    const nativeApp = new NativeApp(fakeApp(), target(), "main");
    const requests: unknown[] = [];
    const seen: unknown[] = [];
    nativeApp.assembleWeb = async () => undefined as never;
    nativeApp.prepare = async () =>
      ({
        config: {},
        api: {
          requestedDistribution: (_platform: string, _profile: string, request: object) => {
            requests.push(request);
            return { macos: {}, notice: null, unused: [] };
          },
          build: async ({ macos }: { macos?: object }) => {
            seen.push(macos);
            return { artifacts: [], warnings: [] };
          },
        },
      }) as never;
    await nativeApp.build("macos", { installer: true });
    await nativeApp.build("macos", { packageAs: "pkg", sign: true });
    expect(requests).toEqual([
      { sign: false, notarize: false, pkg: false },
      { sign: true, notarize: false, pkg: true },
    ]);
    expect(seen).toEqual([{ dmg: true }, { pkg: true }]);
    await expect(nativeApp.build("linux", { packageAs: "pkg" })).rejects.toThrow("is built on macOS");
  });

  test("a Windows package is made beside the app folder, with the installer or without, and nowhere else", async () => {
    const nativeApp = new NativeApp(fakeApp(), target(), "main");
    const seen: unknown[] = [];
    nativeApp.assembleWeb = async () => undefined as never;
    nativeApp.prepare = async () =>
      ({
        config: {},
        api: {
          requestedDistribution: () => ({ notice: null, unused: [] }),
          build: async ({ windows }: { windows?: object }) => {
            seen.push(windows);
            return { artifacts: [], warnings: [] };
          },
        },
      }) as never;
    await nativeApp.build("windows", { installer: true });
    await nativeApp.build("windows", { packageAs: "msix" });
    await nativeApp.build("windows", { packageAs: "msix", installer: true });
    expect(seen).toEqual([{ installer: true }, { msix: true }, { installer: true, msix: true }]);
    await expect(nativeApp.build("linux", { packageAs: "msix" })).rejects.toThrow("is built on Windows");
  });

  test("opens a dev build on its target's home, the CSR shell under the locale, the device's language to pick", () => {
    expect(new NativeApp(fakeApp(), target({ indexPath: "/explore" })).startPath("en", "ios")).toBe(
      "/en/explore?csr=true&akanMobileTarget=default&akanMobileLang=device&akanMobileIndexPath=%2Fexplore",
    );
    expect(new NativeApp(fakeApp(), target({ name: "admin", basePath: "/admin/" })).startPath("ko", "android")).toBe(
      "/ko/admin?csr=true&akanMobileTarget=admin&akanMobileLang=device&akanMobileBasePath=admin",
    );
  });

  test("an indexPath's query opens the dev build ahead of its own parameters, and its hash after them", () => {
    expect(
      new NativeApp(fakeApp(), target({ incoming: { page: "/incoming", share: { text: true } } })).startPath(
        "en",
        "ios",
      ),
    ).toContain("&akanMobileIncomingPage=%2Fincoming");
    expect(new NativeApp(fakeApp(), target({ indexPath: "/explore?tab=new#top" })).startPath("en", "ios")).toBe(
      "/en/explore?tab=new&csr=true&akanMobileTarget=default&akanMobileLang=device&akanMobileIndexPath=%2Fexplore%3Ftab%3Dnew%23top#top",
    );
  });

  test("a platform section's indexPath wins on that platform, and the others keep the target's", () => {
    const app = new NativeApp(fakeApp(), target({ indexPath: "/mobile", desktop: { indexPath: "/", server: true } }));

    expect(app.indexPath("ios")).toBe("/mobile");
    expect(app.indexPath("android")).toBe("/mobile");
    expect(app.indexPath("macos")).toBe("/");
    expect(app.indexPath("windows")).toBe("/");
    expect(app.startPath("en", "macos")).toBe(
      "/en?csr=true&akanMobileTarget=default&akanMobileLang=device&akanMobileIndexPath=%2F",
    );
    expect(app.startPath("en", "ios")).toBe(
      "/en/mobile?csr=true&akanMobileTarget=default&akanMobileLang=device&akanMobileIndexPath=%2Fmobile",
    );
  });

  test("assembles each platform's web root with that platform's indexPath", async () => {
    const root = await makeTempRoot();
    await writeText(path.join(root, "dist/csr/index.html"), "<html><head></head><body></body></html>");
    const app = {
      ...fakeApp(),
      cwdPath: root,
      workspace: { workspaceRoot: root },
      dist: { cwdPath: path.join(root, "dist") },
    } as unknown as App;
    const nativeApp = new NativeApp(app, target({ indexPath: "/mobile", desktop: { indexPath: "/console" } }));
    const injected = async () => await Bun.file(path.join(nativeApp.web.dir, "index.html")).text();

    await nativeApp.assembleWeb("linux");
    expect(await injected()).toContain('"indexPath":"/console"');
    await nativeApp.assembleWeb("android");
    expect(await injected()).toContain('"indexPath":"/mobile"');
  });

  test("keeps assets.webOnly out of the app, and says which of its names match nothing", async () => {
    const root = await makeTempRoot();
    await writeText(path.join(root, "dist/csr/index.html"), "<html><head></head><body></body></html>");
    for (const file of ["downloads/setup.dmg", "logo.png", "libs/social/logo.png"])
      await writeText(path.join(root, "dist/public", file), file);
    const warned: string[] = [];
    const app = {
      ...fakeApp([], [], ["downloads", "downlaods", "libs/social/skills", "libs/unmounted/skills"]),
      cwdPath: root,
      workspace: { workspaceRoot: root },
      dist: { cwdPath: path.join(root, "dist") },
      logger: { warn: (message: string) => warned.push(message) },
    } as unknown as App;

    expect(await new NativeApp(app, target({})).assembleWeb("ios")).toEqual([
      "index.html",
      "libs/social/logo.png",
      "logo.png",
    ]);
    expect(warned.map((message) => /"([^"]+)"/.exec(message)?.[1])).toEqual(["downlaods", "libs/social/skills"]);
  });

  test("builds its config from the app's locales, the plugins' native contributions and the inlined public env", async () => {
    const push: AkanPlugin = { name: "push-notification", native: { permission: "push", plugins: ["push"] } };
    const root = await makeTempRoot();
    const portal = { ...fakeApp([push, { name: "other" }]), dist: { cwdPath: path.join(root, "dist/apps/portal") } };
    await CsrArtifactBuilder.writePublicEnv(portal as unknown as App, {
      "process.env.AKAN_PUBLIC_APP_NAME": '"portal"',
      "process.env.AKAN_PUBLIC_ENV": '"main"',
      "process.env.AKAN_PUBLIC_SERVE_DOMAIN": '"acme.example"',
      "process.env.AKAN_PUBLIC_SERVER_URL": '"http://192.168.0.5:8080/api"',
    });
    const app = new NativeApp(portal as unknown as App, target({ basePath: undefined, permissions: ["push"] }));

    const { config, warnings } = await app.config({ platform: "android" });

    expect(warnings).toEqual([]);
    expect(config.plugins).toEqual([...BASE_PLUGINS, "push"]);
    expect(config.web.dir).toBe(path.join(nativeDir, "default/web"));
    const csp = config.security?.csp as Record<string, string[]> | undefined;
    expect(csp?.["connect-src"]).toEqual([
      "'self'",
      "blob:",
      "data:",
      "https:",
      "wss:",
      "http://192.168.0.5:8080",
      "ws://192.168.0.5:8080",
    ]);
  });

  test("a config nothing is built from (the update key's) stages no desktop bin", async () => {
    const { config } = await new NativeApp(fakeApp(), target({ basePath: undefined })).config({
      platform: "macos",
      stageBin: false,
    });
    expect(config.desktop?.bin).toBeUndefined();
  });

  test("follows the updates channel of the backend env it is built for", async () => {
    const updates = { url: "https://releases.example.com/portal", publicKey: `${"a".repeat(43)}=` };
    const built = async (env?: "debug" | "main") =>
      (await new NativeApp(fakeApp(), target({ basePath: undefined, updates }), env).config({ platform: "android" }))
        .config.updates;

    expect(await built("main")).toEqual({ ...updates, channel: "main", target: "default" });
    expect(await built("debug")).toEqual({ ...updates, channel: "debug", target: "default" });
  });

  test("a desktop app is this computer's platform", () => {
    expect(["darwin", "win32", "linux"].map((host) => NativeApp.desktopPlatform(host as NodeJS.Platform))).toEqual([
      "macos",
      "windows",
      "linux",
    ]);
    expect(() => NativeApp.desktopPlatform("freebsd")).toThrow("A desktop app builds on macOS, Windows or Linux");
  });

  test("signs an Android release with the upload key the environment names, and says which part is missing", () => {
    expect(
      NativeApp.androidSigning({
        MYAPP_RELEASE_STORE_FILE: "keys/upload.jks",
        MYAPP_RELEASE_STORE_PASSWORD: "store",
        MYAPP_RELEASE_KEY_ALIAS: "upload",
      }),
    ).toEqual({ keystore: "keys/upload.jks", storePassword: "store", alias: "upload" });
    expect(() => NativeApp.androidSigning({ MYAPP_RELEASE_STORE_FILE: "keys/upload.jks" })).toThrow(
      "set MYAPP_RELEASE_STORE_PASSWORD, MYAPP_RELEASE_KEY_ALIAS in the environment",
    );
  });
});
