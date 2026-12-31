import { afterEach, describe, expect, mock, spyOn, test } from "bun:test";
import path from "node:path";
import { DevPort } from "@akanjs/devkit/akanApp/devPort";
import type { AkanAppConfig, AkanNativeDesktopServerConfig, DatabaseMode } from "@akanjs/devkit/akanConfig";
import { type App, CliError, CommandContainer, getArgMetas, getTargetMetas } from "@akanjs/devkit/command";
import type { AppExecutor } from "@akanjs/devkit/executors";
import { NativeApi, NativeApp, NativeLibraries, type NativeLockReport } from "@akanjs/devkit/mobile";
import {
  createCallRecorder,
  createFakeExecutor,
  createTempApp,
  tempRoots,
  writeText,
} from "@akanjs/devkit/test/testHelpers";
import { ApplicationRunner } from "../application/application.runner";
import { InterruptTeardown } from "../application/interruptTeardown";
import { NativeCommand } from "./native.command";
import { NativeRunner } from "./native.runner";
import { NativeScript } from "./native.script";
import { addedLibraryLines, nativeLockLines, plannedLibraryLines } from "./nativeLockLines";
import { NativeStage } from "./nativeStage";

afterEach(() => {
  CommandContainer.clear();
  mock.restore();
});
const track = tempRoots();

describe("akan lock-native", () => {
  const report: NativeLockReport = {
    path: "/w/apps/shop/native/native.lock.json",
    state: "written",
    libraries: 3,
    bytes: 11_400_000,
    hosts: [{ host: "maven.example.com", libraries: 2 }],
    added: ["org.example:login:1.0"],
    removed: [],
    changed: [],
    permissions: [{ name: "android.permission.INTERNET", libraries: ["org.example:login:1.0", "org.example:net:1.0"] }],
    exposes: [{ name: "activity org.example.Link", libraries: ["org.example:login:1.0"] }],
    features: [{ name: "android.hardware.nfc", libraries: ["org.example:net:1.0"] }],
    raised: [{ library: "androidx.core:core", from: "1.10.0", to: "1.15.0" }],
    licenses: [{ name: "Apache-2.0", libraries: 2 }],
    unlicensed: ["org.example:login:1.0"],
    vulnerabilities: [
      { library: "org.example:net:1.0", id: "GHSA-1", summary: "Reads too much", fixedIn: "1.1" },
      { library: "org.example:net:1.0", id: "GHSA-2", summary: "Writes too much" },
    ],
    ios: null,
  };

  test("says what the app takes on", () => {
    const { summary, details } = nativeLockLines(report, "shop");
    expect(summary).toBe(
      "apps/shop/native/native.lock.json written: 3 libraries, 11.4 MB, 2 of them from maven.example.com",
    );
    expect(details).toEqual([
      "  added: org.example:login:1.0",
      "  new permissions: android.permission.INTERNET (org.example:login:1.0 and 1 more)",
      "  other apps can now reach: activity org.example.Link (org.example:login:1.0)",
      "  a phone must now have: android.hardware.nfc (org.example:net:1.0)",
      "  newer than akanjs's own: androidx.core:core 1.10.0 -> 1.15.0",
      "  licences: Apache-2.0 (2)",
      "  no licence named: org.example:login:1.0",
      "  known vulnerability: org.example:net:1.0 GHSA-1 Reads too much (fixed in 1.1)",
      "  known vulnerability: org.example:net:1.0 GHSA-2 Writes too much",
    ]);
    const said = (vulnerabilities: NativeLockReport["vulnerabilities"]) =>
      nativeLockLines({ ...report, vulnerabilities }, "shop").details.slice(details.length - 2);
    expect(said([{ library: "org.example:net:1.0", id: "GHSA-3", summary: "" }])).toEqual([
      "  known vulnerability: org.example:net:1.0 GHSA-3",
    ]);
    expect(said(null)).toEqual(["  known vulnerabilities: osv.dev did not answer"]);
    expect(said([])).toEqual(["  known vulnerabilities: none listed by osv.dev"]);
    expect(said(undefined)).toEqual([]);
    expect(nativeLockLines({ ...report, state: "unneeded" }, "shop").summary).toContain("needs no lock");
  });

  test("says what comes with an iOS app, and what only a Mac can lock", () => {
    const url = "https://maps.example.com/Maps.zip";
    const ios: NativeLockReport["ios"] = {
      packages: [
        { url: "https://github.com/example/maps", version: "3.1.0", isSource: false },
        { url: "https://github.com/example/login-ios.git", version: "2.0.0", isSource: true },
      ],
      binaries: [
        {
          url,
          size: 9_000_000,
          frameworks: [
            { name: "Maps", linkage: "dynamic", signedBy: "Example (ABCDE12345)" },
            { name: "Ads", linkage: "static", simulator: false },
          ],
        },
      ],
      added: [url],
      removed: [],
      open: [],
    };
    const { summary, details } = nativeLockLines({ ...report, ios }, "shop");
    expect(summary).toBe(
      "apps/shop/native/native.lock.json written: 3 libraries, 11.4 MB, 2 of them from maven.example.com for Android; 2 Swift packages and 2 frameworks, 9.0 MB, for iOS",
    );
    expect(details).toContain(
      "  iOS frameworks: Maps (dynamic, signed by Example (ABCDE12345)), Ads (static, not signed)",
    );
    expect(details).toContain("  left out in the simulator: Ads");
    expect(details).toContain("  built from source by Xcode, once for each lock: login-ios");
    const open = { ...ios, open: ["https://github.com/example/login 1.0.0 Login"] };
    expect(nativeLockLines({ ...report, ios: open }, "shop").details).toContain(
      "  iOS not locked, which needs a Mac with Xcode: https://github.com/example/login 1.0.0 Login",
    );
  });

  test("--check on a lock that does not fit fails with the status of a check and names the command", async () => {
    const script = new NativeScript();
    script.nativeRunner.lockNative = async (_app, { check }) => ({ ...report, state: check ? "outdated" : "current" });
    const app = { name: "shop" } as never;
    const failure = await script.lockNative(app, { check: true }).catch((error: unknown) => error);
    expect(failure).toBeInstanceOf(CliError);
    expect(failure).toMatchObject({ exitCode: 3, message: expect.stringContaining("Run `akan lock-native shop`.") });
    await expect(script.lockNative(app)).resolves.toBeUndefined();
  });
});

describe("akan add-native-library", () => {
  const added = async () => {
    const { root } = track(await createTempApp("shop"));
    const file = (app: string) => path.join(root, `apps/${app}/native/native.lock.json`);
    const plugin = path.join(root, "libs/account/native/login/native-plugin.json");
    await writeText(plugin, "names 1.0");
    await writeText(file("shop"), "locks 1.0");
    const [shop, board] = ["shop", "board"].map((name) => ({ name }) as unknown as App);
    const plan = {
      paths: [plugin, file("shop"), file("board")],
      apps: [shop, board] as App[],
      write: async () => await writeText(plugin, "names 2.0"),
    };
    const lockThen = (second: () => Promise<never>) =>
      spyOn(NativeLibraries, "lock").mockImplementation(async (app) => {
        if (app !== shop) return await second();
        await writeText(file("shop"), "locks 2.0");
        return { state: "written" } as NativeLockReport;
      });
    const now = async () => [
      await Bun.file(plugin).text(),
      await Bun.file(file("shop")).text(),
      await Bun.file(file("board")).exists(),
    ];
    return { plan, lockThen, now };
  };

  test("an app that cannot be locked leaves the plugin and every other app as they were", async () => {
    const { plan, lockThen, now } = await added();
    lockThen(() => Promise.reject(new Error("org.example:login:2.0 is in no repository")));
    await expect(new NativeRunner().addNativeLibrary(plan)).rejects.toThrow("is in no repository");
    expect(await now()).toEqual(["names 1.0", "locks 1.0", false]);
  });

  test("so does a Ctrl+C on the way", async () => {
    const { plan, lockThen, now } = await added();
    let press = () => {};
    const exited = Promise.withResolvers<number>();
    const interrupt = new InterruptTeardown({ exit: exited.resolve, listen: (onSignal) => (press = onSignal) });
    lockThen(() => {
      press();
      return new Promise<never>(() => {});
    });
    void new NativeRunner().addNativeLibrary(plan, { interrupt });
    expect(await exited.promise).toBe(130);
    expect(await now()).toEqual(["names 1.0", "locks 1.0", false]);
  });

  test("in a lib it says which apps get the library before it writes, and then what each took on", async () => {
    const plan = {
      library: "org.example:login:1.0",
      plugin: "login",
      folder: "libs/account/native/login",
      created: ["src" as const, "android" as const],
    };
    const [apps, waiting] = [[{ name: "shop" }], [{ name: "board" }]];
    expect(plannedLibraryLines({ ...plan, apps, waiting })).toEqual([
      "org.example:login:1.0 goes into libs/account/native/login",
      "  shop ships the plugin and gets the library",
      '  board leaves it out until its native.plugins names "login"; then run `akan lock-native board`',
    ]);
    expect(plannedLibraryLines({ ...plan, apps: [], waiting: [] })).toEqual([
      "org.example:login:1.0 goes into libs/account/native/login",
      "  no app with a native section uses this lib yet",
    ]);
    expect(addedLibraryLines({ ...plan, apps, waiting }, [])).toEqual([
      "libs/account/native/login/native-plugin.json names org.example:login:1.0",
      '  new in the plugin "login": write its calls in libs/account/native/login/src/index.ts and libs/account/native/login/android',
    ]);
  });
});

describe("NativeCommand", () => {
  test("uses the same native target selector metadata across native commands", async () => {
    const mobileCommandKeys = [
      "buildIos",
      "buildAndroid",
      "buildDesktop",
      "startIos",
      "startAndroid",
      "startDesktop",
      "releaseIos",
      "releaseAndroid",
    ];
    const app = {
      getConfig: async () => ({
        basePaths: new Set(["store", "admin"]),
        native: {
          targets: {
            store: { name: "store", basePath: "store" },
          },
        },
      }),
    };

    for (const key of mobileCommandKeys) {
      const [, optionMetas] = getArgMetas(NativeCommand, key);
      const targetOption = optionMetas.find((meta) => meta.name === "target")?.argsOption;

      expect(targetOption?.ask).toBe("Select native target");
      expect(typeof targetOption?.enum).toBe("function");
      if (typeof targetOption?.enum === "function") {
        await expect(targetOption.enum({ values: {}, app: app as never })).resolves.toEqual(["store"]);
      }
    }
  });
});

describe("NativeScript", () => {
  test("blocks local Android release without explicit opt-in", async () => {
    const script = CommandContainer.get(NativeScript);
    const recorder = createCallRecorder();
    const app = createFakeExecutor(
      "demo",
      {
        scanSync: async (...args: unknown[]) => recorder.record("scanSync", ...args),
      },
      recorder,
    );

    await expect(script.releaseAndroid(app as never, "apk", { env: "local" })).rejects.toThrow(
      "--env local is blocked",
    );
    expect(recorder.names()).toEqual(["scanSync"]);
  });

  test("startIos hands the device and team to the runner for iOS", async () => {
    const script = CommandContainer.get(NativeScript);
    const recorder = createCallRecorder();
    const app = createFakeExecutor(
      "demo",
      { scanSync: async (...args: unknown[]) => recorder.record("scanSync", ...args) },
      recorder,
    );
    script.nativeRunner.startMobile = async (...args: unknown[]) => {
      recorder.record("runner.startMobile", ...args);
    };

    await script.startIos(app as never, { target: "default", device: "iPhone 17", teamId: "TEAM1", write: false });

    expect(recorder.calls).toContainEqual({ name: "scanSync", args: [{ write: false }] });
    expect(recorder.calls).toContainEqual({
      name: "runner.startMobile",
      args: [app, "ios", { target: "default", device: "iPhone 17", teamId: "TEAM1" }],
    });
  });
});

describe("NativeScript store releases", () => {
  const released = async (adHoc: boolean) => {
    const script = CommandContainer.get(NativeScript);
    const recorder = createCallRecorder();
    const app = createFakeExecutor(
      "demo",
      { logger: { info: (...args: unknown[]) => recorder.record("info", ...args) } },
      recorder,
    );
    script.nativeRunner.releaseIos = async () => recorder.record("built");
    script.nativeRunner.releaseAndroid = async () => recorder.record("built");
    script.nativeRunner.storePrivacyNote = async (_, platform) => `declare for ${platform}`;
    await script.releaseIos(app as never, { adHoc });
    await script.releaseAndroid(app as never, "aab");
    return recorder.calls.filter(({ name }) => name === "info" || name === "built");
  };

  test("the privacy form is named once, after the build that goes to the store", async () => {
    const built = { name: "built", args: [] };
    const told = (platform: string) => ({ name: "info", args: [`declare for ${platform}`] });
    expect(await released(false)).toEqual([built, told("ios"), built, told("android")]);
    expect(await released(true)).toEqual([built, built, told("android")]);
  });
});

describe("NativeScript desktop", () => {
  test("startDesktop runs the target on this computer's desktop platform, with no device or team to pick", async () => {
    const script = CommandContainer.get(NativeScript);
    const recorder = createCallRecorder();
    const app = createFakeExecutor(
      "demo",
      { scanSync: async (...args: unknown[]) => recorder.record("scanSync", ...args) },
      recorder,
    );
    const startMobile = script.nativeRunner.startMobile;
    script.nativeRunner.startMobile = async (...args: unknown[]) => {
      recorder.record("runner.startMobile", ...args);
    };
    try {
      await script.startDesktop(app as never, { target: "default", operation: "release", write: false });
    } finally {
      script.nativeRunner.startMobile = startMobile;
    }

    expect(recorder.calls).toContainEqual({ name: "scanSync", args: [{ write: false }] });
    expect(recorder.calls).toContainEqual({
      name: "runner.startMobile",
      args: [app, NativeApp.desktopPlatform(), { target: "default", operation: "release" }],
    });
    const optionNames = getArgMetas(NativeCommand, "startDesktop")[1].map((meta) => meta.name);
    expect(optionNames).toEqual(["target", "env", "release", "write"]);
  });

  const desktopDevHarness = ({
    answers,
    carries = true,
    modes = ["single"],
  }: {
    answers: boolean;
    carries?: boolean;
    modes?: DatabaseMode[];
  }) => {
    const script = CommandContainer.get(NativeScript);
    const recorder = createCallRecorder();
    const app = createFakeExecutor(
      "demo",
      {
        scanSync: async () => undefined,
        getDevPort: async () => 8482,
        getConfig: async () => ({ app: { name: "demo" }, database: { modes } }),
        log: () => undefined,
        workspace: { workspaceRoot: "/workspace" },
      },
      recorder,
    );
    const saved = {
      answers: ApplicationRunner.answers,
      startTarget: NativeRunner.startTarget,
      startOne: script.applicationScript.startOne,
      startDesktop: script.nativeRunner.startDesktop,
      timeout: NativeScript.devServerReadyTimeoutMs,
    };
    const toolchain = spyOn(NativeApi, "assertToolchain").mockResolvedValue(undefined);
    NativeRunner.startTarget = async () => ({
      name: "default",
      config: { desktop: { server: carries } } as never,
    });
    ApplicationRunner.answers = async (url: string, _appName: string, workspaceRoot: string) => {
      recorder.record("answers", url, workspaceRoot);
      return answers;
    };
    script.nativeRunner.startDesktop = async (...args: unknown[]) => {
      recorder.record("runner.startDesktop", ...args);
    };
    const restore = () => {
      toolchain.mockRestore();
      ApplicationRunner.answers = saved.answers;
      NativeRunner.startTarget = saved.startTarget;
      script.applicationScript.startOne = saved.startOne;
      script.nativeRunner.startDesktop = saved.startDesktop;
      NativeScript.devServerReadyTimeoutMs = saved.timeout;
    };
    return { script, recorder, app, restore };
  };

  test("a desktop app carrying its server follows a dev server that already answers, and starts none", async () => {
    const { script, recorder, app, restore } = desktopDevHarness({ answers: true });
    script.applicationScript.startOne = async () => {
      recorder.record("startOne");
      return undefined as never;
    };
    try {
      await script.startDesktop(app as never, { target: "default", write: false });
    } finally {
      restore();
    }

    expect(recorder.names()).toEqual(["answers", "runner.startDesktop"]);
    expect(recorder.calls[0]?.args).toEqual(["http://localhost:8482", "/workspace"]);
    expect(recorder.calls[1]?.args[1]).toMatchObject({ target: "default", interrupt: expect.any(Object) });
  });

  test("a dev session follows the dev server that runs the app, also on a port the next start would not take", async () => {
    const running = spyOn(DevPort, "runningOf").mockResolvedValue({ port: 8555, pid: 1 });
    const { script, recorder, app, restore } = desktopDevHarness({ answers: true });
    try {
      await script.startDesktop(app as never, { target: "default", write: false });
      ApplicationRunner.answers = async (url: string) => {
        recorder.record("answers", url);
        return false;
      };
      await expect(new NativeRunner().startMobile(app as never, "ios")).rejects.toThrow("http://localhost:8555");
    } finally {
      restore();
      running.mockRestore();
    }

    expect(recorder.calls.filter(({ name }) => name === "answers").map(({ args }) => args[0])).toEqual([
      "http://localhost:8555",
      "http://localhost:8555",
    ]);
  });

  test("a desktop app carrying its server needs database mode single in dev too, and says so before a dev server boots", async () => {
    const { script, recorder, app, restore } = desktopDevHarness({ answers: false, modes: ["cluster"] });
    script.applicationScript.startOne = async () => {
      recorder.record("startOne");
      return undefined as never;
    };
    try {
      await expect(script.startDesktop(app as never, { write: false })).rejects.toThrow(
        "only database mode single runs (no Redis or Postgres); apps/demo/akan.config.ts declares cluster",
      );
    } finally {
      restore();
    }

    expect(recorder.names()).toEqual([]);
  });

  test("a desktop app carrying its server stops the local database the dev server brought up when that fails to start", async () => {
    const { script, recorder, app, restore } = desktopDevHarness({ answers: false });
    Object.assign(app, {
      getConfig: async () =>
        ({
          app: { name: "demo" },
          database: { modes: ["multiple", "single"] },
          resolveDatabaseMode: () => "multiple",
          getMissingDatabaseModeDependencySpecs: () => [],
        }) as unknown as AkanAppConfig,
      getEnv: () => "local",
      spinning: () => ({ succeed: () => undefined, fail: () => undefined }),
    });
    const dbup = script.applicationScript.dbScript.dbup;
    const dbdown = script.applicationScript.dbScript.dbdown;
    script.applicationScript.dbScript.dbup = async (...args: unknown[]) => {
      recorder.record("dbup", ...args);
      return false;
    };
    script.applicationScript.dbScript.dbdown = async () => {
      recorder.record("dbdown");
    };
    const start = script.applicationScript.applicationRunner.start;
    script.applicationScript.applicationRunner.start = async () => {
      throw new Error("the dev host did not start");
    };
    try {
      await expect(script.startDesktop(app as never, { write: false })).rejects.toThrow("the dev host did not start");
    } finally {
      restore();
      Object.assign(script, { dbup, dbdown });
      script.applicationScript.applicationRunner.start = start;
    }

    expect(recorder.names()).toEqual(["answers", "dbup", "dbdown"]);
  });

  test("a desktop app carrying its server starts akan start, opens the app once it serves, and stops it when the app ends", async () => {
    const { script, recorder, app, restore } = desktopDevHarness({ answers: false });
    script.applicationScript.startOne = async (_app, options) => {
      recorder.record("startOne", options?.write);
      setTimeout(() => options?.onDevEvent?.({ app: "demo", state: "ready" }), 5);
      return {
        stop: async () => {
          recorder.record("devServer.stop");
        },
      } as never;
    };
    try {
      await script.startDesktop(app as never, { target: "default", write: false });
    } finally {
      restore();
    }

    expect(recorder.names()).toEqual(["answers", "startOne", "runner.startDesktop", "devServer.stop"]);
    expect(recorder.calls[1]?.args).toEqual([false]);
  });

  test("a desktop app carrying its server stops the dev server it started when that never serves", async () => {
    const { script, recorder, app, restore } = desktopDevHarness({ answers: false });
    NativeScript.devServerReadyTimeoutMs = 20;
    script.applicationScript.startOne = async () =>
      ({
        stop: async () => {
          recorder.record("devServer.stop");
        },
      }) as never;
    try {
      await expect(script.startDesktop(app as never, { write: false })).rejects.toThrow(
        "akan start demo did not answer within",
      );
    } finally {
      restore();
    }

    expect(recorder.names()).toEqual(["answers", "devServer.stop"]);
  });

  test("a desktop app carrying its server stops at once when the dev server it started gives up", async () => {
    const { script, recorder, app, restore } = desktopDevHarness({ answers: false });
    script.applicationScript.startOne = async (_app, options) => {
      setTimeout(() => options?.onDevEvent?.({ app: "demo", state: "failed" }), 5);
      return {
        stop: async () => {
          recorder.record("devServer.stop");
        },
      } as never;
    };
    const startedAt = Date.now();
    try {
      await expect(script.startDesktop(app as never, { write: false })).rejects.toThrow(
        "akan start demo gave up restarting its server",
      );
    } finally {
      restore();
    }

    expect(Date.now() - startedAt).toBeLessThan(5_000);
    expect(recorder.names()).toEqual(["answers", "devServer.stop"]);
  });

  test("a desktop app carrying its server asks for one target before it starts a dev server", async () => {
    const { script, recorder, app, restore } = desktopDevHarness({ answers: false });
    NativeRunner.startTarget = async () => {
      throw new Error("start-desktop runs one native target at a time; pass --target <name>.");
    };
    script.applicationScript.startOne = async () => {
      recorder.record("startOne");
      return undefined as never;
    };
    try {
      await expect(script.startDesktop(app as never, { write: false })).rejects.toThrow(
        "start-desktop runs one native target at a time",
      );
    } finally {
      restore();
    }

    expect(recorder.names()).toEqual([]);
  });

  test("a release build starts no dev server: the runner builds the server into the app", async () => {
    const { script, recorder, app, restore } = desktopDevHarness({ answers: false });
    try {
      await script.startDesktop(app as never, { operation: "release", write: false });
    } finally {
      restore();
    }

    expect(recorder.names()).toEqual(["runner.startDesktop"]);
    expect(recorder.calls[0]?.args[1]).toEqual({ operation: "release" });
  });

  test("a desktop app with no server of its own follows akan start without starting one", async () => {
    const { script, recorder, app, restore } = desktopDevHarness({ answers: false, carries: false });
    script.applicationScript.startOne = async () => {
      recorder.record("startOne");
      return undefined as never;
    };
    try {
      await script.startDesktop(app as never, { target: "default", write: false });
    } finally {
      restore();
    }

    expect(recorder.names()).toEqual(["runner.startDesktop"]);
    expect(recorder.calls[0]?.args[1]).toEqual({ target: "default" });
  });

  test("buildDesktop builds the targets for this computer's desktop platform", async () => {
    const script = CommandContainer.get(NativeScript);
    const recorder = createCallRecorder();
    const app = createFakeExecutor(
      "demo",
      { scanSync: async (...args: unknown[]) => recorder.record("scanSync", ...args) },
      recorder,
    );
    const buildMobile = script.nativeRunner.buildMobile;
    script.nativeRunner.buildMobile = async (...args: unknown[]) => {
      recorder.record("runner.buildMobile", ...args);
    };
    const command = CommandContainer.get(NativeCommand);
    const handler = getTargetMetas(NativeCommand).find((meta) => meta.key === "buildDesktop")?.handler;
    try {
      await script.buildDesktop(app as never, { target: "default", env: "develop", profile: "debug", write: false });
      await handler?.call(command, app, "default", "main", false, true, null);
      await handler?.call(
        command,
        app,
        "default",
        "main",
        false,
        false,
        null,
        null,
        false,
        false,
        false,
        "bundle.json",
      );
      await handler?.call(command, app, "default", "main", false, false, "deb", null, false, false, false);
    } finally {
      script.nativeRunner.buildMobile = buildMobile;
    }

    expect(recorder.calls).toContainEqual({ name: "scanSync", args: [{ write: false }] });
    expect(recorder.calls).toContainEqual({
      name: "runner.buildMobile",
      args: [app, NativeApp.desktopPlatform(), { target: "default", env: "develop", profile: "debug" }],
    });
    expect(recorder.calls).toContainEqual({
      name: "runner.buildMobile",
      args: [app, NativeApp.desktopPlatform(), { target: "default", env: "main", profile: "release", installer: true }],
    });
    expect(recorder.calls).toContainEqual({
      name: "runner.buildMobile",
      args: [
        app,
        NativeApp.desktopPlatform(),
        { target: "default", env: "main", profile: "release", installer: false, publicEnv: "bundle.json" },
      ],
    });
    expect(recorder.calls).toContainEqual({
      name: "runner.buildMobile",
      args: [
        app,
        NativeApp.desktopPlatform(),
        { target: "default", env: "main", profile: "release", installer: false, packageAs: "deb" },
      ],
    });
    const optionNames = getArgMetas(NativeCommand, "buildDesktop")[1].map((meta) => meta.name);
    expect(optionNames).toEqual([
      "target",
      "env",
      "debug",
      "installer",
      "package",
      "arch",
      "sign",
      "notarize",
      "write",
      "publicEnv",
    ]);
  });
});

describe("NativeRunner mobile", () => {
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

  test("a dev build needs `akan start` answering first", async () => {
    await expect(new NativeRunner().startMobile(mobileApp({ default: target("default") }), "ios")).rejects.toThrow(
      "No dev server answers on http://localhost:1; run `akan start demo` first.",
    );
  });

  describe("a dev session whose app ends", () => {
    const session = (code: number) => {
      const stops: string[] = [];
      spyOn(ApplicationRunner, "answers").mockResolvedValue(true);
      spyOn(NativeApi, "assertToolchain").mockResolvedValue(undefined);
      spyOn(NativeApp.prototype, "dev").mockResolvedValue({
        exited: Promise.resolve(code),
        stop: async () => void stops.push("stop"),
      } as never);
      return stops;
    };
    const app = Object.assign(mobileApp({ default: target("default") }), { log: () => undefined });
    const interrupt = () => new InterruptTeardown({ listen: () => undefined });

    test("a closed desktop app ends the command with it, and one that crashed says so", async () => {
      const closed = session(0);
      await new NativeRunner().startDesktop(app, { interrupt: interrupt() });
      expect(closed).toEqual(["stop"]);
      const crashed = session(134);
      await expect(new NativeRunner().startDesktop(app, { interrupt: interrupt() })).rejects.toThrow("exit code 134");
      expect(crashed).toEqual(["stop"]);
    });

    test("a phone's app goes on finding its pages, to be opened again from the home screen", async () => {
      const stops = session(0);
      await new NativeRunner().startMobile(app, "android", { interrupt: interrupt() });
      expect(stops).toEqual([]);
    });
  });

  test("a dev server is reused only when it is this app's", async () => {
    const serve = (appName?: string, pid?: number) =>
      Bun.serve({
        port: 0,
        fetch: (req) => {
          const { pathname } = new URL(req.url);
          if (pathname === "/_akan/app/health") return Response.json({ status: "running", ...(pid ? { pid } : {}) });
          if (pathname === "/_akan/app/info" && appName) return Response.json({ appName, environment: "local" });
          return new Response("not found", { status: 404 });
        },
      });
    const own = serve("demo");
    const other = serve("admin");
    const older = serve(undefined, 4242);
    const foreign = serve();
    try {
      expect(await ApplicationRunner.answers(`http://localhost:${own.port}`, "demo", "/repo")).toBe(true);
      await expect(ApplicationRunner.answers(`http://localhost:${other.port}`, "demo", "/repo")).rejects.toThrow(
        `http://localhost:${other.port} is the dev server of admin, not demo.`,
      );
      await expect(ApplicationRunner.answers(`http://localhost:${older.port}`, "demo", "/repo")).rejects.toThrow(
        `http://localhost:${older.port} is an akan dev server (pid 4242) too old to say which app it serves. Stop it (\`akan start demo --kill\` takes the port over)`,
      );
      await expect(ApplicationRunner.answers(`http://localhost:${foreign.port}`, "demo", "/repo")).rejects.toThrow(
        "answers, but not as an akan dev server",
      );
    } finally {
      for (const server of [own, other, older, foreign]) server.stop(true);
    }
    expect(await ApplicationRunner.answers(`http://localhost:${own.port}`, "demo", "/repo")).toBe(false);
  });

  test("a dev server of the same app is followed only from the checkout it runs from", async () => {
    const [here, there] = [track(await createTempApp("demo")).root, track(await createTempApp("demo")).root];
    const serve = (workspaceRoot?: string) =>
      Bun.serve({
        port: 0,
        fetch: (req) => {
          const { pathname } = new URL(req.url);
          if (pathname === "/_akan/app/health") return Response.json({ status: "running" });
          if (pathname === "/_akan/app/info")
            return Response.json({
              appName: "demo",
              operationMode: "local",
              ...(workspaceRoot ? { workspaceRoot } : {}),
            });
          return new Response("not found", { status: 404 });
        },
      });
    const own = serve(here);
    const other = serve(there);
    const unnamed = serve();
    try {
      expect(await ApplicationRunner.answers(`http://localhost:${own.port}`, "demo", here)).toBe(true);
      expect(await ApplicationRunner.answers(`http://localhost:${own.port}`, "demo", `${here}/apps/..`)).toBe(true);
      await expect(ApplicationRunner.answers(`http://localhost:${other.port}`, "demo", here)).rejects.toThrow(
        `http://localhost:${other.port} is the dev server of demo in ${there}, not in ${here}. Stop it (\`akan start demo --kill\` takes the port over)`,
      );
      expect(await ApplicationRunner.answers(`http://localhost:${unnamed.port}`, "demo", here)).toBe(true);
    } finally {
      for (const server of [own, other, unnamed]) server.stop(true);
    }
  });

  test("only a desktop build of a target that declares desktop.server carries the server", () => {
    const carrying = { name: "kiosk", config: { ...target("kiosk"), desktop: { server: true } } };
    expect(NativeStage.carriesServer(carrying, "windows")).toBe(true);
    expect(NativeStage.carriesServer(carrying, "macos")).toBe(true);
    expect(NativeStage.carriesServer(carrying, "android")).toBe(false);
    expect(NativeStage.carriesServer(carrying, "ios")).toBe(false);
    expect(NativeStage.carriesServer({ name: "store", config: target("store") }, "linux")).toBe(false);
    const omitting = { name: "kiosk", config: { ...target("kiosk"), desktop: { server: { omit: ["rclnodejs"] } } } };
    expect(NativeStage.carriesServer(omitting, "macos")).toBe(true);
    expect(NativeStage.carriesServer({ ...omitting, config: { ...target("k"), desktop: { server: false } } })).toBe(
      false,
    );
  });

  test("the targets that carry one build's server agree on its packages, env profile and modules", () => {
    const carrying = (name: string, server: boolean | AkanNativeDesktopServerConfig) => ({
      name,
      config: { ...target(name), desktop: { server } },
    });
    expect(NativeStage.carriedServer([carrying("a", { omit: ["rclnodejs"] })], "macos").omit).toEqual(["rclnodejs"]);
    expect(NativeStage.carriedServer([carrying("a", true), { name: "b", config: target("b") }], "macos")).toEqual({
      omit: [],
      modules: [],
    });
    expect(NativeStage.carriedServer([carrying("a", { profile: "edge", modules: ["@edge"] })], "macos")).toEqual({
      omit: [],
      profile: "edge",
      modules: ["@edge"],
    });
    expect(() =>
      NativeStage.carriedServer([carrying("a", { omit: ["rclnodejs"] }), carrying("b", true)], "macos"),
    ).toThrow("omit different packages (a: rclnodejs; b: none)");
    expect(() => NativeStage.carriedServer([carrying("a", { profile: "edge" }), carrying("b", true)], "macos")).toThrow(
      "name different env profiles (a: edge; b: none)",
    );
    expect(() =>
      NativeStage.carriedServer([carrying("a", { modules: ["@edge"] }), carrying("b", true)], "macos"),
    ).toThrow("mount different modules (a: @edge; b: none)");
    expect(NativeStage.carriedServer([carrying("a", { migrate: true })], "macos").migrate).toBe(true);
    expect(() => NativeStage.carriedServer([carrying("a", { migrate: true }), carrying("b", true)], "macos")).toThrow(
      "migrate differently (a: true; b: none)",
    );
  });

  test("the targets that carry one build's server agree on an env whatever order its keys are written in", () => {
    const carrying = (name: string, env: Record<string, string>) => ({
      name,
      config: { ...target(name), desktop: { server: { env } } },
    });
    const sameEnv = [carrying("a", { SITE: "north", LANE: "2" }), carrying("b", { LANE: "2", SITE: "north" })];
    expect(NativeStage.carriedServer(sameEnv, "macos").env).toEqual({ SITE: "north", LANE: "2" });
    expect(() =>
      NativeStage.carriedServer([carrying("a", { SITE: "north" }), carrying("b", { SITE: "south" })], "macos"),
    ).toThrow('set a different env (a: {"SITE":"north"}; b: {"SITE":"south"})');
  });

  test("a dev build runs one target at a time", async () => {
    const app = mobileApp({ store: target("store"), admin: target("admin") });
    await expect(new NativeRunner().startMobile(app, "android", { target: "all" })).rejects.toThrow(
      "start-android runs one native target at a time",
    );
  });

  test("a desktop dev build names its own command when it is handed several targets", async () => {
    const app = mobileApp({ store: target("store"), admin: target("admin") });
    await expect(new NativeRunner().startDesktop(app, { target: "all" })).rejects.toThrow(
      "start-desktop runs one native target at a time",
    );
  });

  test("a desktop app carries its server only in database mode single, and says so before it builds", async () => {
    const app = {
      name: "demo",
      cwdPath: "/repo/apps/demo",
      workspace: { workspaceRoot: "/repo" },
      dist: { cwdPath: "/repo/dist/apps/demo" },
      logger: { warn: () => undefined },
      getConfig: async () => ({
        app: { name: "demo" },
        basePaths: new Set<string>(),
        database: { modes: ["cluster"] },
        native: { targets: { default: { ...target("default"), desktop: { server: true } } } },
      }),
    } as unknown as AppExecutor;
    spyOn(NativeApi, "assertToolchain").mockResolvedValue(undefined);
    await expect(new NativeRunner().buildDesktop(app)).rejects.toThrow(
      "only database mode single runs (no Redis or Postgres); apps/demo/akan.config.ts declares cluster",
    );
    await expect(new NativeRunner().startDesktop(app, { operation: "release" })).rejects.toThrow(
      "only database mode single runs",
    );
  });

  test("an Android release says which signing keys are missing before it builds anything", async () => {
    const saved = { ...process.env };
    for (const key of Object.keys(process.env)) if (key.startsWith("MYAPP_RELEASE_")) delete process.env[key];
    try {
      await expect(new NativeRunner().releaseAndroid(mobileApp({ default: target("default") }), "aab")).rejects.toThrow(
        "set MYAPP_RELEASE_STORE_FILE, MYAPP_RELEASE_STORE_PASSWORD, MYAPP_RELEASE_KEY_ALIAS",
      );
    } finally {
      Object.assign(process.env, saved);
    }
  });
});
