import { afterEach, beforeEach, describe, expect, mock, spyOn, test } from "bun:test";
import { existsSync } from "node:fs";
import { mkdir, symlink, utimes } from "node:fs/promises";
import path from "node:path";
import type { AkanAppConfig, DatabaseMode } from "@akanjs/devkit/akanConfig";
import {
  type App,
  type ArgMeta,
  CliError,
  CommandContainer,
  getArgMetas,
  getArgumentValue,
  getTargetMetas,
} from "@akanjs/devkit/command";
import { AkanContextAnalyzer } from "@akanjs/devkit/context/akanContext";
import { AppExecutor, LibExecutor, PkgExecutor } from "@akanjs/devkit/executors";
import {
  createCallRecorder,
  createFakeExecutor,
  createTempApp,
  createTempLib,
  createTempPackage,
  isolateEnv,
  tempRoots,
  writeText,
} from "@akanjs/devkit/test/testHelpers";
import { DatabaseModes } from "akanjs/base";
import { Logger } from "akanjs/common";
import { DbCommand } from "../db/db.command";
import { DbRunner } from "../db/db.runner";
import { EnvCommand } from "../env/env.command";
import { NativeCommand } from "../native/native.command";
import { UpdateCommand } from "../update/update.command";
import { ApplicationCommand } from "./application.command";
import { ApplicationRunner } from "./application.runner";
import { ApplicationScript } from "./application.script";
import { DevPortReclaimer } from "./devPortReclaimer";
import { DevSupervisor } from "./devSupervisor";
import { TestTempDir } from "./testTempDir";

type CallRecorder = ReturnType<typeof createCallRecorder>;

const createRecordedWorkspace = (recorder: CallRecorder) =>
  createFakeExecutor(
    "workspace",
    {
      getPackageJson: async (...args: unknown[]) => {
        recorder.record("workspace.getPackageJson", ...args);
        return {};
      },
    },
    recorder,
  );

const stubStart = (script: ApplicationScript, recorder: CallRecorder, { confirmed = true } = {}) => {
  script.dbScript.confirmDatabaseModeDependencyInstall = async (...args: unknown[]) => {
    recorder.record("confirmInstall", ...args);
    return confirmed;
  };
  script.dbScript.dbup = async (...args: unknown[]) => {
    recorder.record("dbup", ...args);
    return true;
  };
  Object.assign(script.applicationRunner, {
    start: async (...args: unknown[]) => {
      recorder.record("runner.start", ...args);
      return {};
    },
  });
};

const createStartApp = ({
  databaseMode = "single",
  modes = [databaseMode],
  installSpecsByMode = {},
}: {
  databaseMode?: DatabaseMode;
  modes?: DatabaseMode[];
  installSpecsByMode?: Partial<Record<DatabaseMode, string[]>>;
} = {}) => {
  const recorder = createCallRecorder();
  const workspace = createRecordedWorkspace(recorder);
  const getMissingDatabaseModeDependencySpecs = mock((mode: DatabaseMode) => installSpecsByMode[mode] ?? []);
  const akanConfig = {
    database: { modes },
    resolveDatabaseMode: () =>
      DatabaseModes.resolve({ requested: process.env.AKAN_DATABASE_MODE, declared: modes.join(","), local: true }),
    getMissingDatabaseModeDependencySpecs,
  } as unknown as AkanAppConfig;
  const app = createFakeExecutor(
    "app",
    {
      getConfig: async () => akanConfig,
      getEnv: () => "local",
      workspace,
    },
    recorder,
  );
  return {
    app,
    akanConfig,
    getMissingDatabaseModeDependencySpecs,
    recorder,
    workspace,
  };
};

afterEach(() => {
  CommandContainer.clear();
  mock.restore();
});
const track = tempRoots();

const noLimitNamed = "--timeout=20000";

describe("ApplicationCommand", () => {
  test("exposes command metadata and delegates normalized app creation", async () => {
    const metas = Object.fromEntries(
      getArgMetas(ApplicationCommand, "createApplication")[0].map((arg) => [arg.idx, arg.type]),
    );
    expect(metas).toEqual({ 0: "Argument", 1: "Option", 2: "Workspace" });

    const command = CommandContainer.get(ApplicationCommand);
    const calls: unknown[] = [];
    command.applicationScript.createApplication = async (...args: unknown[]) => {
      calls.push(args);
    };
    const handler = getTargetMetas(ApplicationCommand).find((meta) => meta.key === "createApplication")?.handler;
    await handler?.call(command, "My App", true, { name: "workspace" });
    expect(calls).toEqual([["my-app", { name: "workspace" }, { start: true }]]);
  });

  test("build takes --env for the environment its server runs in, and leaves it to the workspace .env without one", async () => {
    const env = getArgMetas(ApplicationCommand, "build")[1].find((meta) => meta.name === "env");
    expect(env?.argsOption).toMatchObject({ enum: ["local", "debug", "develop", "main"], nullable: true });

    const command = CommandContainer.get(ApplicationCommand);
    const calls: unknown[] = [];
    command.applicationScript.build = async (...args: unknown[]) => {
      calls.push(args);
    };
    const handler = getTargetMetas(ApplicationCommand).find((meta) => meta.key === "build")?.handler;
    await handler?.call(command, { name: "demo" }, true, false, false, null, "main");
    await handler?.call(command, { name: "demo" }, true, false, false, null, null);
    expect(calls).toEqual([
      [{ name: "demo" }, { write: true, fast: false, quiet: false, env: "main", budget: "report" }],
      [{ name: "demo" }, { write: true, fast: false, quiet: false, budget: "report" }],
    ]);
  });

  test("build takes --check-budget, --update-budget or --raise-budget, off unless given, as one budget mode", async () => {
    const options = getArgMetas(ApplicationCommand, "build")[1];
    for (const name of ["checkBudget", "updateBudget", "raiseBudget"])
      expect(options.find((meta) => meta.name === name)?.argsOption).toMatchObject({ default: false });

    const command = CommandContainer.get(ApplicationCommand);
    const calls: unknown[] = [];
    command.applicationScript.build = async (...args: unknown[]) => {
      calls.push(args);
    };
    const handler = getTargetMetas(ApplicationCommand).find((meta) => meta.key === "build")?.handler;
    await handler?.call(command, { name: "demo" }, true, false, false, null, null, true, false, false);
    await handler?.call(command, { name: "demo" }, true, false, false, null, null, false, true, false);
    await handler?.call(command, { name: "demo" }, true, false, false, null, null, false, false, true);
    expect(calls.map((args) => (args as [unknown, { budget?: string }])[1].budget)).toEqual([
      "enforce",
      "update",
      "raise",
    ]);
    await expect(
      handler?.call(command, { name: "demo" }, true, false, false, null, null, true, false, true),
    ).rejects.toThrow("Pass at most one of --check-budget, --update-budget and --raise-budget.");
    expect(calls).toHaveLength(3);
  });

  test("studio passes the runtime and framework views through, and opens the ERD for anything else", async () => {
    const view = getArgMetas(ApplicationCommand, "studio")[1].find((meta) => meta.name === "view");
    expect(view?.argsOption).toMatchObject({ enum: ["erd", "signals", "changes", "runtime", "framework"] });

    const command = CommandContainer.get(ApplicationCommand);
    const calls: unknown[] = [];
    command.applicationScript.studio = async (...args: unknown[]) => {
      calls.push(args);
    };
    const handler = getTargetMetas(ApplicationCommand).find((meta) => meta.key === "studio")?.handler;
    for (const asked of ["runtime", "framework", "nope"])
      await handler?.call(command, { name: "demo" }, null, asked, null, "vscode", false, "text");
    expect(calls.map((call) => (call as [unknown, { view: string }])[1].view)).toEqual(["runtime", "framework", "erd"]);
  });

  test("the Capacitor-era commands and flags are gone", () => {
    const keys = [ApplicationCommand, NativeCommand, UpdateCommand].flatMap((Command) =>
      getTargetMetas(Command).map((meta) => meta.key),
    );
    for (const removed of ["codepush", "configureApp", "releaseSource"]) expect(keys).not.toContain(removed);
    const optionNames = (key: string) => getArgMetas(NativeCommand, key)[1].map((meta) => meta.name);
    for (const key of ["buildIos", "buildAndroid", "startIos", "startAndroid", "releaseIos", "releaseAndroid"])
      for (const removed of ["regenerate", "open", "allowProvisioningUpdates"])
        expect(optionNames(key)).not.toContain(removed);
    expect(optionNames("startIos")).toEqual(expect.arrayContaining(["device", "team"]));
    expect(optionNames("startAndroid")).toContain("device");
    expect(optionNames("releaseIos")).toEqual(expect.arrayContaining(["team", "adHoc"]));
  });

  test("migrate leaves a bad action to the app, which refuses it as ops migrate does", async () => {
    const action = getArgMetas(ApplicationCommand, "migrate")[0].find(
      (meta): meta is ArgMeta => meta.type === "Argument" && meta.name === "action",
    );
    if (!action) throw new Error("migrate takes an action");
    expect(await getArgumentValue(action, "frobnicate")).toBe("frobnicate");
    expect(await getArgumentValue(action, undefined)).toBe("list");
  });

  test("migrate ends a --json caller's output in the app's result shape when it fails before the app ran", async () => {
    const onFailure = getTargetMetas(ApplicationCommand).find((meta) => meta.key === "migrate")?.targetOption.onFailure;
    if (!onFailure) throw new Error("migrate reports its failures");
    const lines: string[] = [];
    const write = spyOn(process.stdout, "write").mockImplementation(((chunk: string, callback?: () => void) => {
      lines.push(chunk);
      callback?.();
      return true;
    }) as typeof process.stdout.write);
    try {
      await onFailure(new Error("unknown option '--frob'"), { usage: true, given: { json: true } });
      await onFailure(new Error("Unknown app 'shop'"), { usage: false, given: { json: true } });
      await onFailure(new CliError("unknownTarget", "Unknown app 'shop'"), { usage: false, given: { json: true } });
      await onFailure(new CliError("usage", "Missing argument 'action'"), { usage: false, given: { json: true } });
      await onFailure(new Error("unknown option '--frob'"), { usage: true, given: { json: false } });
    } finally {
      write.mockRestore();
    }
    expect(lines.map((line) => JSON.parse(line))).toEqual([
      { ok: false, action: null, code: "usage", error: "unknown option '--frob'", runId: null },
      { ok: false, action: null, code: "failed", error: "Unknown app 'shop'", runId: null },
      { ok: false, action: null, code: "notFound", error: "Unknown app 'shop'", runId: null },
      { ok: false, action: null, code: "usage", error: "Missing argument 'action'", runId: null },
    ]);
  });

  test("test takes the target, then a file list that takes the rest of the line, then its options", async () => {
    expect(getArgMetas(ApplicationCommand, "test")[0].map((arg) => [arg.idx, arg.type])).toEqual([
      [0, "Exec"],
      [1, "Argument"],
      [2, "Option"],
      [3, "Option"],
      [4, "Option"],
      [5, "Option"],
      [6, "Option"],
      [7, "Option"],
      [8, "Option"],
    ]);
    expect(getArgMetas(ApplicationCommand, "test")[0][1]).toMatchObject({
      name: "files",
      argsOption: { multiple: true },
    });

    const command = CommandContainer.get(ApplicationCommand);
    const calls: unknown[] = [];
    command.applicationScript.test = async (...args: unknown[]) => {
      calls.push(args);
    };
    const handler = getTargetMetas(ApplicationCommand).find((meta) => meta.key === "test")?.handler;
    await handler?.call(
      command,
      { name: "demo" },
      ["lib/a/a.test.ts", "lib/b/b.test.ts"],
      false,
      false,
      1,
      null,
      null,
      null,
      false,
    );
    await handler?.call(command, { name: "demo" }, [], true, true, 2, "1/3", "local/junit/demo.xml", 20_000, true);
    expect(calls).toEqual([
      [
        { name: "demo" },
        {
          write: false,
          files: ["lib/a/a.test.ts", "lib/b/b.test.ts"],
          coverage: false,
          parallel: 1,
          shard: null,
          junit: null,
          timeout: null,
          live: false,
        },
      ],
      [
        { name: "demo" },
        {
          write: true,
          files: [],
          coverage: true,
          parallel: 2,
          shard: "1/3",
          junit: "local/junit/demo.xml",
          timeout: 20_000,
          live: true,
        },
      ],
    ]);
  });

  test("typecheck picks an app or a library as sync does, and never offers a package", () => {
    const targetsOf = (key: string) => getArgMetas(ApplicationCommand, key)[2].map((meta) => meta.type);
    expect(targetsOf("typecheck")).toEqual(["Sys"]);
    expect(targetsOf("typecheck")).toEqual(targetsOf("sync"));
  });

  test("no command gives two options the same short flag", () => {
    for (const Command of [ApplicationCommand, NativeCommand, UpdateCommand, DbCommand, EnvCommand])
      for (const { key } of getTargetMetas(Command)) {
        const flags = getArgMetas(Command, key)[1].map(
          (meta) => (meta.argsOption as { flag?: string } | undefined)?.flag ?? meta.name.slice(0, 1).toLowerCase(),
        );
        expect({ key, flags: [...new Set(flags)] }).toEqual({ key, flags });
      }
  });
});

describe("ApplicationScript", () => {
  test("test refuses a file outside its target before preparing anything", async () => {
    const script = CommandContainer.get(ApplicationScript);
    const { root, app } = track(await createTempApp("demo"));
    await writeText(path.join(root, "libs", "shared", "lib", "x.test.ts"), "");
    const scanSync = mock(async () => undefined);
    app.scanSync = scanSync as never;

    await expect(script.test(app, { files: ["libs/shared/lib/x.test.ts"] })).rejects.toThrow("is outside apps/demo");
    expect(scanSync).not.toHaveBeenCalled();
  });

  test("createApplication refuses an app name that is not one plain path segment before writing", async () => {
    const script = CommandContainer.get(ApplicationScript);
    const recorder = createCallRecorder();
    const workspace = createFakeExecutor(
      "workspace",
      { getExecs: async () => [["shop"], ["util"], ["tool"]] },
      recorder,
    );
    script.applicationRunner.createApplication = async (...args) => {
      recorder.record("createApplication", ...args);
      return createFakeExecutor("app", { scanSync: async () => undefined }, recorder) as never;
    };

    for (const name of ["..", "../x", "a/b", "/tmp/x", ""])
      await expect(script.createApplication(name, workspace as never)).rejects.toThrow(
        `${JSON.stringify(name)} is no app name: it becomes a folder and part of a host name`,
      );
    for (const [name, reason] of [
      ["my_app", "Use my-app"],
      ["2048", "starting with a letter"],
      ["class", "reserved word"],
      ["base", "the generated files already use"],
      ["util", "is the name of libs/util"],
      ["tool", "is the name of pkgs/tool"],
      ["page", 'an app has a folder "page" inside'],
      ["dist", "is never searched for apps and libraries"],
    ] as const)
      await expect(script.createApplication(name, workspace as never)).rejects.toThrow(reason);

    expect(recorder.names()).toEqual([]);
  });

  test("createApplication gives an app with a hyphen a module of its own that syncs", async () => {
    const { root, workspace } = track(await createTempApp("demo"));
    await CommandContainer.get(ApplicationScript).createApplication("my-app", workspace);

    const read = async (file: string) => await Bun.file(path.join(root, "apps/my-app", file)).text();
    expect(await read("lib/_myApp/myApp.service.ts")).toContain("class MyAppService extends serve(");
    expect(await read("lib/srv.ts")).toContain("export const myApp = ServiceModel.from(MyAppService);");
    expect(await read("server.ts")).toContain('new AkanServer("my-app", env');
  }, 240_000);

  test("sync leaves the record that doctor reads the freshness of generated files from", async () => {
    const { workspace, app } = track(await createTempApp("demo"));
    const freshness = async () => (await AkanContextAnalyzer.doctor(workspace)).generatedFilesFreshness;
    expect((await freshness()).status).toBe("unknown");

    await CommandContainer.get(ApplicationScript).sync(app);
    expect(await freshness()).toMatchObject({
      status: "fresh",
      message: expect.stringContaining("refreshed for demo at "),
      targets: [{ target: "demo", reason: "Generated files were refreshed by akan sync demo." }],
    });
  }, 240_000);

  test("sync that fails leaves a record too, so doctor names it until the next one passes", async () => {
    const { workspace, app } = track(await createTempApp("demo"));
    const script = CommandContainer.get(ApplicationScript);
    const freshness = async () => (await AkanContextAnalyzer.doctor(workspace)).generatedFilesFreshness;
    await script.sync(app);
    expect((await freshness()).status).toBe("fresh");

    const scan = spyOn(app, "scanSync").mockRejectedValue(new Error("lib/post has two constants"));
    await expect(script.sync(app)).rejects.toThrow("lib/post has two constants");
    expect(await freshness()).toMatchObject({
      status: "stale",
      message: expect.stringContaining("The last sync failed for demo at "),
      refreshCommand: "akan sync demo",
      verifyingCommands: ["akan verify demo"],
      targets: [{ target: "demo", status: "stale", reason: "The last akan sync demo failed." }],
    });

    scan.mockRestore();
    await script.sync(app);
    expect((await freshness()).status).toBe("fresh");
  });

  test("studio prints the URL of the view asked for on the app's running dev server", async () => {
    const script = CommandContainer.get(ApplicationScript);
    const { app } = track(await createTempApp("demo"));
    app.getDevPort = mock(async () => 8654) as never;
    const answers = spyOn(ApplicationRunner, "answers").mockImplementation(async () => true);
    const printed = spyOn(Logger, "rawLog").mockImplementation(() => undefined);
    try {
      await script.studio(app, { module: null, view: "runtime", editor: "cursor", open: false, format: "json" });
      expect(printed.mock.calls[0]?.[0]).toBe(
        JSON.stringify({ url: "http://localhost:8654/_akan/studio?view=runtime&editor=cursor" }),
      );
      await expect(
        script.studio(app, {
          module: null,
          view: "runtime",
          since: "main",
          editor: "vscode",
          open: false,
          format: "text",
        }),
      ).rejects.toThrow("pass `--view changes` with it");
    } finally {
      answers.mockRestore();
      printed.mockRestore();
    }
  });

  test("studio opens the server that runs the app, which a start on the port asked here would refuse to replace", async () => {
    const script = CommandContainer.get(ApplicationScript);
    const { app } = track(await createTempApp("demo"));
    using server = devServerOf(app);
    app.getDevPort = freePort;
    await startedAt(app, server.port);
    await expect(new ApplicationRunner().assertStartable([app])).rejects.toThrow("demo already runs at");

    const printed = spyOn(Logger, "rawLog").mockImplementation(() => undefined);
    try {
      await script.studio(app, { module: null, view: "runtime", editor: "cursor", open: false, format: "json" });
      expect(printed.mock.calls[0]?.[0]).toBe(
        JSON.stringify({ url: `http://localhost:${server.port}/_akan/studio?view=runtime&editor=cursor` }),
      );
    } finally {
      printed.mockRestore();
    }
  });

  test("build hands its --env to the build runner", async () => {
    const script = CommandContainer.get(ApplicationScript);
    const { app } = track(await createTempApp("demo"));
    app.scanSync = mock(async () => undefined) as never;
    const build = spyOn(script.applicationRunner, "build").mockImplementation(async () => {
      throw new Error("stopped");
    });
    try {
      await expect(script.build(app, { quiet: true, env: "main" })).rejects.toThrow("stopped");
      expect(build.mock.calls[0]?.[1]).toMatchObject({ environment: "main" });
    } finally {
      build.mockRestore();
    }
  });

  test("build has the server read its env's secrets from the process env, and a --profile build leaves it to the profile", async () => {
    const script = CommandContainer.get(ApplicationScript);
    const { app } = track(await createTempApp("demo"));
    app.scanSync = mock(async () => undefined) as never;
    const build = spyOn(script.applicationRunner, "build").mockImplementation(async () => {
      throw new Error("stopped");
    });
    try {
      await expect(script.build(app, { quiet: true })).rejects.toThrow("stopped");
      await expect(script.build(app, { quiet: true, profile: "edge" })).rejects.toThrow("stopped");
      expect(build.mock.calls.map(([, options]) => [options?.secretEnv, options?.envProfile])).toEqual([
        ["read", undefined],
        ["read", "edge"],
      ]);
    } finally {
      build.mockRestore();
    }
  });

  test("build prints the route JS budget warnings of a --quiet build, and nothing else of its summary", async () => {
    const script = CommandContainer.get(ApplicationScript);
    const { app } = track(await createTempApp("demo"));
    app.scanSync = mock(async () => undefined) as never;
    const warning = { file: "apps/demo/akan.budget.json", message: "/:lang loads 9 bytes brotli", fix: "shrink it" };
    const build = spyOn(script.applicationRunner, "build").mockImplementation(async () => ({
      phases: [],
      durationMs: 1,
      outputDir: "dist/apps/demo",
      artifactDir: "dist/apps/demo/.akan/artifact",
      environment: "main",
      routeJs: [{ routeId: "/:lang", files: 1, rawBytes: 27, brotliBytes: 9, opened: { files: 0, brotliBytes: 0 } }],
      routeJsWarnings: [warning],
    }));
    const printed = spyOn(Logger, "rawLog").mockImplementation(() => undefined);
    try {
      await script.build(app, { quiet: true });
      expect(printed.mock.calls.map(([line]) => line)).toEqual([
        "demo built in dist/apps/demo",
        "Warning: apps/demo/akan.budget.json: /:lang loads 9 bytes brotli (shrink it)",
      ]);
    } finally {
      build.mockRestore();
      printed.mockRestore();
    }
  });

  test("build told to skip the sync says its per-module runtime files may be stale and what to run", async () => {
    const script = CommandContainer.get(ApplicationScript);
    const { app } = track(await createTempApp("demo"));
    app.scanSync = mock(async () => undefined) as never;
    const warned = spyOn(app.logger, "warn").mockImplementation(() => undefined);
    const build = spyOn(script.applicationRunner, "build").mockImplementation(async () => {
      throw new Error("stopped");
    });
    try {
      await expect(script.build(app, { quiet: true })).rejects.toThrow("stopped");
      expect(warned).not.toHaveBeenCalled();
      await expect(script.build(app, { quiet: true, write: false })).rejects.toThrow("stopped");
      expect(warned.mock.calls.map(([message]) => message)).toEqual([
        expect.stringContaining("Build without `--write false`, or run `akan sync demo` first."),
      ]);
    } finally {
      build.mockRestore();
      warned.mockRestore();
    }
  });

  test("build reports the route JS budget unless handed another budget mode", async () => {
    const script = CommandContainer.get(ApplicationScript);
    const { app } = track(await createTempApp("demo"));
    app.scanSync = mock(async () => undefined) as never;
    const build = spyOn(script.applicationRunner, "build").mockImplementation(async () => {
      throw new Error("stopped");
    });
    try {
      await expect(script.build(app, { quiet: true })).rejects.toThrow("stopped");
      for (const budget of ["enforce", "update", "raise"] as const)
        await expect(script.build(app, { quiet: true, budget })).rejects.toThrow("stopped");
      expect(build.mock.calls.map(([, options]) => options?.budget)).toEqual(["report", "enforce", "update", "raise"]);
    } finally {
      build.mockRestore();
    }
  });

  test("startOne skips dependency install for single database mode", async () => {
    const script = CommandContainer.get(ApplicationScript);
    const { app, getMissingDatabaseModeDependencySpecs, recorder } = createStartApp();
    stubStart(script, recorder);

    await script.startOne(app as never, { write: false });

    expect(getMissingDatabaseModeDependencySpecs).toHaveBeenCalledWith("single");
    expect(recorder.names()).not.toContain("confirmInstall");
    expect(recorder.names()).not.toContain("workspace.spawn");
    expect(recorder.names()).not.toContain("dbup");
    expect(recorder.names()).toContain("runner.start");
  });

  test("startOne confirms and installs missing multiple-mode dependencies before dbup", async () => {
    const script = CommandContainer.get(ApplicationScript);
    const installSpecs = ["bullmq@^5.76.10", "ioredis@^5.10.1"];
    const { app, recorder } = createStartApp({
      databaseMode: "multiple",
      installSpecsByMode: { multiple: installSpecs },
    });
    stubStart(script, recorder);

    await script.startOne(app as never, { write: false });

    expect(recorder.calls).toContainEqual({
      name: "confirmInstall",
      args: ["multiple", installSpecs],
    });
    expect(recorder.calls).toContainEqual({
      name: "workspace.spawn",
      args: ["bun", ["add", ...installSpecs], { stdio: "inherit" }],
    });
    expect(recorder.calls).toContainEqual({
      name: "workspace.getPackageJson",
      args: [{ refresh: true }],
    });
    expect(recorder.names().indexOf("workspace.spawn")).toBeLessThan(recorder.names().indexOf("dbup"));
    expect(recorder.names().indexOf("dbup")).toBeLessThan(recorder.names().indexOf("runner.start"));
  });

  test("startOne aborts before install and startup when dependency install is declined", async () => {
    const script = CommandContainer.get(ApplicationScript);
    const installSpecs = ["ioredis@^5.10.1"];
    const { app, recorder } = createStartApp({
      databaseMode: "multiple",
      installSpecsByMode: { multiple: installSpecs },
    });
    stubStart(script, recorder, { confirmed: false });

    await expect(script.startOne(app as never, { write: false })).rejects.toThrow(
      "Database mode 'multiple' requires missing dependencies",
    );

    expect(recorder.calls).toContainEqual({
      name: "confirmInstall",
      args: ["multiple", installSpecs],
    });
    expect(recorder.names()).not.toContain("workspace.spawn");
    expect(recorder.names()).not.toContain("dbup");
    expect(recorder.names()).not.toContain("runner.start");
  });

  test("startOne does not reinstall existing database-mode dependencies", async () => {
    const script = CommandContainer.get(ApplicationScript);
    const { app, recorder } = createStartApp({ databaseMode: "multiple" });
    stubStart(script, recorder);

    await script.startOne(app as never, { write: false });

    expect(recorder.names()).not.toContain("confirmInstall");
    expect(recorder.names()).not.toContain("workspace.spawn");
    expect(recorder.names()).toContain("dbup");
    expect(recorder.names()).toContain("runner.start");
  });

  test("startOne uses AKAN_DATABASE_MODE override for dependency install", async () => {
    const previousDatabaseMode = process.env.AKAN_DATABASE_MODE;
    process.env.AKAN_DATABASE_MODE = "cluster";
    try {
      const script = CommandContainer.get(ApplicationScript);
      const clusterSpecs = ["bullmq@^5.76.10", "ioredis@^5.10.1", "postgres@^3.4.9"];
      const { app, getMissingDatabaseModeDependencySpecs, recorder } = createStartApp({
        modes: ["multiple", "cluster"],
        installSpecsByMode: { cluster: clusterSpecs },
      });
      stubStart(script, recorder);

      await script.startOne(app as never, { write: false });

      expect(getMissingDatabaseModeDependencySpecs).toHaveBeenCalledWith("cluster");
      expect(recorder.calls).toContainEqual({
        name: "confirmInstall",
        args: ["cluster", clusterSpecs],
      });
      expect(recorder.calls).toContainEqual({
        name: "workspace.spawn",
        args: ["bun", ["add", ...clusterSpecs], { stdio: "inherit" }],
      });
    } finally {
      if (previousDatabaseMode === undefined) delete process.env.AKAN_DATABASE_MODE;
      else process.env.AKAN_DATABASE_MODE = previousDatabaseMode;
    }
  });

  test("startOne refuses a database mode the app does not declare", async () => {
    const previousDatabaseMode = process.env.AKAN_DATABASE_MODE;
    process.env.AKAN_DATABASE_MODE = "cluster";
    try {
      const script = CommandContainer.get(ApplicationScript);
      const { app, recorder } = createStartApp({ databaseMode: "multiple" });
      Object.assign(script.applicationRunner, {
        start: async (...args: unknown[]) => {
          recorder.record("runner.start", ...args);
          return {};
        },
      });

      await expect(script.startOne(app as never, { write: false })).rejects.toThrow('Add "cluster" to database.modes');
      expect(recorder.names()).not.toContain("runner.start");
    } finally {
      if (previousDatabaseMode === undefined) delete process.env.AKAN_DATABASE_MODE;
      else process.env.AKAN_DATABASE_MODE = previousDatabaseMode;
    }
  });

  test("prepares apps, libs, and packages before running tests", async () => {
    const script = CommandContainer.get(ApplicationScript);
    const recorder = createCallRecorder();
    const app = Object.setPrototypeOf(
      createFakeExecutor("app", { type: "app" }, recorder),
      AppExecutor.prototype,
    ) as AppExecutor;
    const lib = Object.setPrototypeOf(
      createFakeExecutor("lib", { type: "lib" }, recorder),
      LibExecutor.prototype,
    ) as LibExecutor;
    const pkg = Object.setPrototypeOf(createFakeExecutor("pkg", {}, recorder), PkgExecutor.prototype) as PkgExecutor;

    script.libraryScript.syncLibrary = async (target: unknown) => {
      recorder.record("syncLibrary", target);
      return undefined as never;
    };
    script.applicationRunner.test = async (target: unknown) => {
      recorder.record("runner.test", target);
    };

    await script.test(app, { write: false });
    await script.test(lib, { write: true });
    await script.test(pkg, { write: true });

    expect(recorder.names()).toEqual([
      "app.spinning",
      "app.scanSync",
      "spinner.succeed",
      "runner.test",
      "syncLibrary",
      "lib.spinning",
      "spinner.succeed",
      "runner.test",
      "pkg.spinning",
      "pkg.scan",
      "spinner.succeed",
      "runner.test",
    ]);
  });

  test("takes a test path from the target or the root, and names the target that runs a file outside it", async () => {
    const { applicationRunner } = CommandContainer.get(ApplicationScript);
    const { root } = track(await createTempPackage());
    const workspace = { workspaceRoot: root };
    const lib = Object.setPrototypeOf(
      createFakeExecutor("shared", { type: "lib", workspace, cwdPath: path.join(root, "libs", "shared") }),
      LibExecutor.prototype,
    ) as LibExecutor;
    for (const file of [
      "libs/shared/a.test.ts",
      "apps/demo/srvkit/b.test.ts",
      "pkgs/@sample/kit/c.test.ts",
      "d.test.ts",
    ])
      await Bun.write(path.join(root, file), "");

    expect(applicationRunner.resolveTestPaths(lib, ["a.test.ts", "libs/shared/a.test.ts"])).toEqual([
      "./a.test.ts",
      "./a.test.ts",
    ]);
    expect(() => applicationRunner.resolveTestPaths(lib, ["apps/demo/srvkit/b.test.ts"])).toThrow(
      "apps/demo/srvkit/b.test.ts is outside libs/shared: akan test shared runs its own tests only, so run it as `akan test demo apps/demo/srvkit/b.test.ts`",
    );
    expect(() => applicationRunner.resolveTestPaths(lib, ["pkgs/@sample/kit/c.test.ts"])).toThrow(
      "run it as `akan test @sample/kit pkgs/@sample/kit/c.test.ts`",
    );
    expect(() => applicationRunner.resolveTestPaths(lib, ["d.test.ts"])).toThrow(
      /^d\.test\.ts is outside libs\/shared: akan test shared runs its own tests only$/,
    );
    expect(() => applicationRunner.resolveTestPaths(lib, ["missing.test.ts"])).toThrow(
      "missing.test.ts names no file or folder in libs/shared",
    );
  });

  test("with coverage, has bun write lcov under local/coverage at the target's own path", async () => {
    const script = CommandContainer.get(ApplicationScript);
    const recorder = createCallRecorder();
    const { root, pkg } = track(await createTempPackage());
    pkg.scan = (async () => undefined) as never;
    const workspace = { workspaceRoot: root };
    const app = Object.setPrototypeOf(
      createFakeExecutor("demo", { type: "app", workspace, cwdPath: path.join(root, "apps", "demo") }, recorder),
      AppExecutor.prototype,
    ) as AppExecutor;
    const lib = Object.setPrototypeOf(
      createFakeExecutor("shared", { type: "lib", workspace, cwdPath: path.join(root, "libs", "shared") }, recorder),
      LibExecutor.prototype,
    ) as LibExecutor;
    script.applicationRunner.resolveTestPaths = () => [];
    script.applicationRunner.test = async (target: { name: string }, _paths?: string[], flags?: string[]) => {
      recorder.record("runner.test", target.name, flags);
    };
    const coverageOf = (...dirs: string[]) => [
      "--coverage",
      "--coverage-reporter=text",
      "--coverage-reporter=lcov",
      `--coverage-dir=${path.join(root, "local", "coverage", ...dirs)}`,
      noLimitNamed,
    ];

    await script.test(app, { write: false, coverage: true });
    await script.test(lib, { write: false, coverage: true });
    await script.test(pkg, { write: false, coverage: true });
    await script.test(pkg, { write: false });

    expect(recorder.calls.filter(({ name }) => name === "runner.test").map(({ args }) => args)).toEqual([
      ["demo", coverageOf("apps", "demo")],
      ["shared", coverageOf("libs", "shared")],
      ["@sample/tool", coverageOf("pkgs", "@sample", "tool")],
      ["@sample/tool", [noLimitNamed]],
    ]);
  });

  test("with --parallel, has bun spread the files over that many processes by the target's own timings", async () => {
    const script = CommandContainer.get(ApplicationScript);
    const { root, pkg } = track(await createTempPackage());
    pkg.scan = (async () => undefined) as never;
    script.applicationRunner.resolveTestPaths = () => [];
    const flagsOf: string[][] = [];
    script.applicationRunner.test = async (_target: unknown, _paths?: string[], flags?: string[]) => {
      flagsOf.push(flags ?? []);
    };

    await script.test(pkg, { write: false, parallel: 2 });
    await script.test(pkg, { write: false, parallel: 1 });
    for (const parallel of [0, 1.5, Number.NaN])
      await expect(script.test(pkg, { write: false, parallel })).rejects.toMatchObject({
        code: "usage",
        exitCode: 2,
        message: expect.stringContaining("--parallel takes a whole number"),
      });

    expect(flagsOf).toEqual([
      [
        "--parallel=2",
        `--timings=${path.join(root, "local", "test-timings", "pkgs", "@sample", "tool", "timings.json")}`,
        "--update-timings",
        noLimitNamed,
      ],
      [noLimitNamed],
    ]);
  });

  test("with --shard, runs that part of the files, cut the same on a machine with other timings", async () => {
    const script = CommandContainer.get(ApplicationScript);
    const { pkg } = track(await createTempPackage());
    pkg.scan = (async () => undefined) as never;
    script.applicationRunner.resolveTestPaths = () => [];
    const flagsOf: string[][] = [];
    script.applicationRunner.test = async (_target: unknown, _paths?: string[], flags?: string[]) => {
      flagsOf.push(flags ?? []);
    };

    await script.test(pkg, { write: false, shard: "2/3" });
    await script.test(pkg, { write: false, shard: "3/3", parallel: 2 });
    for (const shard of ["4/3", "0/3", "3", "1/0", "a/b"])
      await expect(script.test(pkg, { write: false, shard })).rejects.toMatchObject({
        code: "usage",
        exitCode: 2,
        message: expect.stringContaining("--shard takes a part and the number of parts"),
      });

    expect(flagsOf).toEqual([
      ["--shard=2/3", noLimitNamed],
      ["--shard=3/3", "--parallel=2", noLimitNamed],
    ]);
  });

  test("with --parallel, drops a timings file bun would refuse, so the run records it again instead of failing", async () => {
    const script = CommandContainer.get(ApplicationScript);
    const { root, pkg } = track(await createTempPackage());
    pkg.scan = (async () => undefined) as never;
    script.applicationRunner.resolveTestPaths = () => [];
    script.applicationRunner.test = async () => undefined;
    const timings = path.join(root, "local", "test-timings", "pkgs", "@sample", "tool", "timings.json");
    await mkdir(path.dirname(timings), { recursive: true });
    const kept = ["", '{"version":1,"files":{"./a.test.ts":120}}'];
    const dropped = [
      "{bad",
      " ",
      "[]",
      '{"version":2,"files":{}}',
      '{"version":1,"files":[]}',
      '{"version":1,"files":{"a":"x"}}',
    ];

    for (const text of kept) {
      await Bun.write(timings, text);
      await script.test(pkg, { write: false, parallel: 2 });
      expect(await Bun.file(timings).text()).toBe(text);
    }
    for (const text of dropped) {
      await Bun.write(timings, text);
      await script.test(pkg, { write: false, parallel: 2 });
      expect(existsSync(timings)).toBe(false);
    }
  });

  test("with --junit, has bun write the report to that path from the caller's folder, creating its folder", async () => {
    const script = CommandContainer.get(ApplicationScript);
    const { root, pkg } = track(await createTempPackage());
    pkg.scan = (async () => undefined) as never;
    script.applicationRunner.resolveTestPaths = () => [];
    const flagsOf: string[][] = [];
    script.applicationRunner.test = async (_target: unknown, _paths?: string[], flags?: string[]) => {
      flagsOf.push(flags ?? []);
    };
    const outfile = path.join(root, "local", "junit", "tool.xml");

    await script.test(pkg, { write: false, junit: path.relative(process.cwd(), outfile) });

    expect(flagsOf).toEqual([["--reporter=junit", `--reporter-outfile=${outfile}`, noLimitNamed]]);
    expect(existsSync(path.dirname(outfile))).toBe(true);
  });

  test("hands bun the limit of --timeout, or 20 s where bun would take 5, and refuses one that is no whole number of milliseconds", async () => {
    const script = CommandContainer.get(ApplicationScript);
    const { pkg } = track(await createTempPackage());
    pkg.scan = (async () => undefined) as never;
    script.applicationRunner.resolveTestPaths = () => [];
    const flagsOf: string[][] = [];
    script.applicationRunner.test = async (_target: unknown, _paths?: string[], flags?: string[]) => {
      flagsOf.push(flags ?? []);
    };

    await script.test(pkg, { write: false, timeout: 60_000 });
    await script.test(pkg, { write: false });
    for (const timeout of [0, 1.5, Number.NaN])
      await expect(script.test(pkg, { write: false, timeout })).rejects.toThrow("--timeout takes a whole number");

    expect(flagsOf).toEqual([["--timeout=60000"], [noLimitNamed]]);
  });

  test("tests a library with --write false by scanning it, not syncing it", async () => {
    const script = CommandContainer.get(ApplicationScript);
    const recorder = createCallRecorder();
    const lib = Object.setPrototypeOf(
      createFakeExecutor("lib", { type: "lib" }, recorder),
      LibExecutor.prototype,
    ) as LibExecutor;
    script.libraryScript.syncLibrary = async (target: unknown) => {
      recorder.record("syncLibrary", target);
      return undefined as never;
    };
    script.applicationRunner.test = async (target: unknown) => {
      recorder.record("runner.test", target);
    };

    await script.test(lib, { write: false });

    expect(recorder.names()).toEqual(["lib.scan", "lib.spinning", "spinner.succeed", "runner.test"]);
    expect(recorder.calls).toContainEqual({ name: "lib.scan", args: [{ write: false }] });
  });

  test("typecheck passes on what bun check alone refuses, and says so with the way back to tsc", async () => {
    const script = CommandContainer.get(ApplicationScript);
    const recorder = createCallRecorder();
    const lib = Object.setPrototypeOf(
      createFakeExecutor("lib", { type: "lib" }, recorder),
      LibExecutor.prototype,
    ) as LibExecutor;
    script.applicationRunner.typecheckLibrary = async () => [
      { file: "libs/lib/ui/Choice.tsx", line: 3, col: 7, code: "TS2590", severity: "warning", message: "Too complex." },
    ];
    const printed = spyOn(Logger, "rawLog").mockImplementation(() => undefined);
    try {
      await script.typecheck(lib, { write: false });
      const [notice] = printed.mock.calls[0] ?? [];
      expect(notice).toContain("libs/lib/ui/Choice.tsx:3:7 - warning TS2590: Too complex.");
      expect(notice).toContain('"akan": { "typechecker": "tsc" }');
    } finally {
      printed.mockRestore();
    }
  });

  test("typecheck syncs an app or a library first, and with --write false writes neither", async () => {
    const script = CommandContainer.get(ApplicationScript);
    const recorder = createCallRecorder();
    const app = Object.setPrototypeOf(
      createFakeExecutor("app", { type: "app" }, recorder),
      AppExecutor.prototype,
    ) as AppExecutor;
    const lib = Object.setPrototypeOf(
      createFakeExecutor("lib", { type: "lib" }, recorder),
      LibExecutor.prototype,
    ) as LibExecutor;
    script.libraryScript.syncLibrary = async (target: unknown) => {
      recorder.record("syncLibrary", target);
      return undefined as never;
    };
    const checked = (name: string) => async () => {
      recorder.record(name);
      return [];
    };
    script.applicationRunner.typecheck = checked("runner.typecheck");
    script.applicationRunner.typecheckLibrary = checked("runner.typecheckLibrary");

    await script.typecheck(lib, { write: false });
    await script.typecheck(lib, { write: true });
    await script.typecheck(app, { write: false });

    expect(recorder.names().filter((name) => name !== "spinner.succeed" && !name.endsWith(".spinning"))).toEqual([
      "lib.scan",
      "runner.typecheckLibrary",
      "syncLibrary",
      "runner.typecheckLibrary",
      "app.scanSync",
      "runner.typecheck",
    ]);
    expect(recorder.calls).toContainEqual({ name: "lib.scan", args: [{ write: false }] });
    expect(recorder.calls).toContainEqual({ name: "app.scanSync", args: [{ write: false }] });
  });
});

const tempDirOfRun = expect.stringMatching(/[\\/]akt-[A-Za-z0-9]{6}$/);
const tempEnv = { TMPDIR: tempDirOfRun, TMP: tempDirOfRun, TEMP: tempDirOfRun };
const runOptions = { env: { ...process.env, ...tempEnv }, stdio: "inherit" };

const runsPackageTests = async () => {
  const { pkg } = track(await createTempPackage());
  await writeText(path.join(pkg.cwdPath, "src", "a.test.ts"), "");
  const runner = new ApplicationRunner();
  const spawn = mock(async () => "");
  pkg.spawn = spawn as never;

  await runner.test(pkg);
  expect(spawn).toHaveBeenCalledWith("bun", ["test", "--isolate"], runOptions);
};

const runsSignalTargetTests = async ({ live }: { live: boolean }) => {
  const { root, lib } = track(await createTempLib("shared"));
  await writeText(
    `${root}/node_modules/akanjs/package.json`,
    JSON.stringify({
      name: "akanjs",
      version: "0.0.0",
      exports: { "./package.json": "./package.json" },
    }),
  );
  await writeText(`${root}/node_modules/akanjs/test/signalTest.preload.ts`, "export {};\n");
  await writeText(path.join(lib.cwdPath, "lib", "user", "user.signal.test.ts"), "");
  const runner = new ApplicationRunner();
  const spawn = mock(async () => "");
  lib.spawn = spawn as never;

  await runner.test(lib, [], [], { live });

  expect(spawn).toHaveBeenCalledWith(
    "bun",
    [
      "test",
      "--isolate",
      "--preload",
      expect.stringContaining(path.join("node_modules", "akanjs", "test", "signalTest.preload.ts")),
    ],
    {
      env: {
        ...process.env,
        AKAN_TEST_SIGNAL: "1",
        AKAN_TEST_LIVE: live ? "1" : "0",
        AKAN_TEST_TARGET_TYPE: "lib",
        AKAN_TEST_TARGET_NAME: "shared",
        AKAN_TEST_LIBS: "",
        ...tempEnv,
      },
      stdio: "inherit",
    },
  );
};

const devServerOf = (app: App) => {
  const answers: Record<string, object> = {
    "/_akan/app/health": { status: "running", pid: 4242 },
    "/_akan/app/info": { appName: app.name, workspaceRoot: app.workspace.workspaceRoot },
  };
  return Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    fetch: (req) => Response.json(answers[new URL(req.url).pathname] ?? {}),
  });
};
const freePort = async () => {
  await using server = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: () => new Response() });
  return server.port ?? 0;
};
const startedAt = async (app: App, port: number | undefined) =>
  await writeText(path.join(app.workspace.workspaceRoot, "local/apps", app.name, "runtime/dev.port"), `${port}\n`);

describe("ApplicationRunner.start", () => {
  isolateEnv();

  test("refused for the server that already runs, it leaves the files that server reads", async () => {
    const { app } = track(await createTempApp("demo"));
    using server = devServerOf(app);
    app.getDevPort = async () => server.port ?? 0;
    const served = `${app.cwdPath}/.akan/artifact/client/app.js`;
    await writeText(served, "x");

    await expect(new ApplicationRunner().start(app)).rejects.toThrow("demo already runs at");
    app.getDevPort = freePort;
    await startedAt(app, server.port);
    await expect(new ApplicationRunner().start(app)).rejects.toThrow(
      `demo already runs at http://localhost:${server.port}`,
    );

    expect(existsSync(served)).toBe(true);
  });
});

describe("ApplicationScript.start of an app that runs already", () => {
  isolateEnv();
  const startWith = async (apps: App[], options: { kill?: boolean } = {}) => {
    const script = CommandContainer.get(ApplicationScript);
    const one = spyOn(script, "startOne").mockImplementation(async () => ({}) as never);
    const several = spyOn(DevSupervisor.prototype, "run").mockImplementation(async () => undefined);
    const sessions = () => one.mock.calls.length + several.mock.calls.length;
    try {
      await script.start(apps, { plain: true, dbup: false, ...options });
      return { sessions: sessions(), exitCode: 0 };
    } catch (error) {
      return { sessions: sessions(), exitCode: error instanceof CliError ? error.exitCode : error };
    } finally {
      one.mockRestore();
      several.mockRestore();
    }
  };

  test("ends with exit code 4 before it opens a session, of several once all of them run", async () => {
    const { app, root, workspace } = track(await createTempApp("demo"));
    const other = AppExecutor.from(workspace, "other");
    await writeText(`${root}/apps/other/akan.config.ts`, "export default {};\n");
    using server = devServerOf(app);
    using otherServer = devServerOf(other);
    for (const each of [app, other]) each.getDevPort = freePort;
    expect(await startWith([app])).toEqual({ sessions: 1, exitCode: 0 });

    await startedAt(app, server.port);
    expect(await startWith([app])).toEqual({ sessions: 0, exitCode: 4 });
    expect(await startWith([app, other])).toEqual({ sessions: 1, exitCode: 0 });

    await startedAt(other, otherServer.port);
    expect(await startWith([app, other])).toEqual({ sessions: 0, exitCode: 4 });
  });

  test("takes its place with --kill on whatever port it runs", async () => {
    const { app } = track(await createTempApp("demo"));
    const server = devServerOf(app);
    const taken = server.port ?? 0;
    const own = await freePort();
    app.getDevPort = async () => own;
    await startedAt(app, taken);
    const reclaim = spyOn(DevPortReclaimer.prototype, "reclaim").mockImplementation(async () => {
      await server.stop(true);
      return { killed: [], foreign: [] };
    });
    try {
      expect(await startWith([app], { kill: true })).toEqual({ sessions: 1, exitCode: 0 });
      expect(reclaim.mock.calls).toEqual([[[own, taken]]]);
    } finally {
      reclaim.mockRestore();
      await server.stop(true);
    }
  });
});

describe("ApplicationRunner", () => {
  test("validates app script filenames and spawns bun with command env", async () => {
    const { app } = track(await createTempApp("demo"));
    await writeText(`${app.cwdPath}/script/hello.ts`, "export default 1;\n");
    const runner = new ApplicationRunner();
    const spawn = mock(async () => "");
    app.spawn = spawn as never;
    app.getCommandEnv = (env: Record<string, string>) => ({
      ...env,
      AKAN_PUBLIC_APP_NAME: "demo",
    });
    app.getDatabaseModeEnv = async () => ({ AKAN_DATABASE_MODE: "cluster", AKAN_DATABASE_MODES: "single,cluster" });

    await expect(runner.runScript(app, "../secret")).rejects.toThrow("Invalid script filename");
    await expect(runner.runScript(app, "missing")).rejects.toThrow("Script file not found");

    await runner.runScript(app, "hello.ts");
    expect(spawn).toHaveBeenCalledWith("bun", [`${app.cwdPath}/script/hello.ts`], {
      cwd: app.workspace.workspaceRoot,
      env: {
        AKAN_COMMAND_TYPE: "script",
        AKAN_DATABASE_MODE: "cluster",
        AKAN_DATABASE_MODES: "single,cluster",
        AKAN_PUBLIC_APP_NAME: "demo",
      },
      stdio: "inherit",
    });
  });

  test("boots the app from the workspace root, where `akan start` keeps its local database", async () => {
    const { app } = track(await createTempApp("demo"));
    await writeText(`${app.cwdPath}/server.ts`, "export const server = {};\n");
    await writeText(`${app.cwdPath}/script/hello.ts`, "export default 1;\n");
    const runner = new ApplicationRunner();
    const spawn = mock(async () => "");
    app.spawn = spawn as never;
    app.getCommandEnv = (env: Record<string, string>) => env;
    app.getDatabaseModeEnv = async () => ({ AKAN_DATABASE_MODE: "single", AKAN_DATABASE_MODES: "single" });

    await runner.runScript(app, "hello");
    await runner.runConsole(app);
    await new DbRunner().transferDatabase(app, "export", "local/transfer");
    await runner.migrate(app, ["list"]);

    const calls = spawn.mock.calls as unknown as [string, string[], { cwd: string }][];
    expect(calls.map(([, , options]) => options.cwd)).toEqual(Array(4).fill(app.workspace.workspaceRoot));
  });

  test("runs bun test through the resolved executor", runsPackageTests);
  test("runs signal target tests with preload resolved from installed akanjs, sandboxed unless live", async () => {
    await runsSignalTargetTests({ live: false });
    await runsSignalTargetTests({ live: true });
  });

  test("passes the flags it is given to bun test, before the named files", async () => {
    const { pkg } = track(await createTempPackage());
    const runner = new ApplicationRunner();
    const spawn = mock(async () => "");
    pkg.spawn = spawn as never;

    await runner.test(pkg, ["./tool.test.ts"], ["--coverage"]);

    expect(spawn).toHaveBeenCalledWith("bun", ["test", "--isolate", "--coverage", "./tool.test.ts"], runOptions);
  });

  test("a test run has a temp folder of its own, gone when the run ends or fails", async () => {
    const { pkg } = track(await createTempPackage());
    const dirs: string[] = [];
    pkg.spawn = (async (_command: string, _args: string[], { env }: { env: NodeJS.ProcessEnv }) => {
      const dir = env.TMPDIR ?? "";
      await writeText(path.join(dir, "left", "behind.txt"), "x");
      dirs.push(dir);
      if (dirs.length === 2) throw new Error("a test failed");
    }) as never;
    const runner = new ApplicationRunner();

    await runner.test(pkg, ["./tool.test.ts"]);
    await expect(runner.test(pkg, ["./tool.test.ts"])).rejects.toThrow("a test failed");

    expect(new Set(dirs).size).toBe(2);
    expect(dirs.filter((dir) => existsSync(dir))).toEqual([]);
  });

  test("a test run takes along the folder of a run killed just before, and leaves one still running", async () => {
    const { root } = track(await createTempPackage());
    const held = async () => {
      const code = `import { TestTempDir } from ${JSON.stringify(path.join(import.meta.dir, "testTempDir.ts"))};
        await TestTempDir.use(async ({ TMPDIR }) => { console.log(TMPDIR); await Bun.sleep(60_000); }, ${JSON.stringify(root)});`;
      const child = Bun.spawn([process.execPath, "-e", code], { stdout: "pipe", stderr: "inherit" });
      const reader = child.stdout.getReader();
      return { child, dir: new TextDecoder().decode((await reader.read()).value).trim() };
    };
    const running = await held();
    const killed = await held();
    try {
      killed.child.kill("SIGKILL");
      await killed.child.exited;
      expect([killed.dir, running.dir].map((dir) => existsSync(dir))).toEqual([true, true]);

      await TestTempDir.use(async () => undefined, root);

      expect([killed.dir, running.dir].map((dir) => existsSync(dir))).toEqual([false, true]);
    } finally {
      running.child.kill("SIGKILL");
    }
  });

  test("a test run takes along the folder of a run killed a day ago, and no other", async () => {
    const { root } = track(await createTempPackage());
    const [killed, running, other] = ["akt-aaaaaa", "akt-bbbbbb", "akt-notes-of-mine"].map((name) =>
      path.join(root, name),
    );
    for (const dir of [killed, running, other]) await writeText(path.join(dir, "x"), "");
    const twoDaysAgo = new Date(Date.now() - 2 * 24 * 60 * 60_000);
    for (const dir of [killed, other]) await utimes(dir, twoDaysAgo, twoDaysAgo);

    await TestTempDir.use(async () => undefined, root);

    expect([killed, running, other].map((dir) => existsSync(dir))).toEqual([false, true, true]);
  });

  test("names test files to bun as paths inside the target, from the target or the workspace root", async () => {
    const { root, app } = track(await createTempApp("demo"));
    await writeText(path.join(app.cwdPath, "lib", "user", "user.signal.test.ts"), "");
    await writeText(path.join(root, "libs", "shared", "lib", "x.test.ts"), "");
    await writeText(path.join(root, "apps", "other", "x.test.ts"), "");
    const runner = new ApplicationRunner();

    expect(
      runner.resolveTestPaths(app, [
        "lib/user/user.signal.test.ts",
        "apps/demo/lib/user/user.signal.test.ts",
        path.join(app.cwdPath, "lib", "user"),
        "./lib",
      ]),
    ).toEqual(["./lib/user/user.signal.test.ts", "./lib/user/user.signal.test.ts", "./lib/user", "./lib"]);
    expect(() => runner.resolveTestPaths(app, ["libs/shared/lib/x.test.ts"])).toThrow(
      "libs/shared/lib/x.test.ts is outside apps/demo",
    );
    expect(() => runner.resolveTestPaths(app, ["../other/x.test.ts"])).toThrow("is outside apps/demo");
    expect(() => runner.resolveTestPaths(app, [path.join(root, "package.json")])).toThrow("is outside apps/demo");
    expect(() => runner.resolveTestPaths(app, ["lib/user/missing.test.ts"])).toThrow(
      "lib/user/missing.test.ts names no file or folder in apps/demo",
    );
  });

  test("an app with no test file says so and runs nothing, instead of failing in bun", async () => {
    const { app } = track(await createTempApp("demo"));
    await writeText(path.join(app.cwdPath, "lib", "user", "user.signal.ts"), "");
    await writeText(path.join(app.cwdPath, "node_modules", "dep", "dep.test.ts"), "");
    await writeText(path.join(app.cwdPath, ".cache", "x.test.ts"), "");
    const spawn = mock(async () => "");
    app.spawn = spawn as never;
    const printed = spyOn(Logger, "rawLog").mockImplementation(() => undefined);

    await new ApplicationRunner().test(app);

    expect(spawn).not.toHaveBeenCalled();
    expect(printed).toHaveBeenCalledWith(
      "No *.test.ts or *.spec.ts file in apps/demo, so no test ran. A signal test goes beside its module, as lib/<model>/<model>.signal.test.ts, and one that draws a component beside that component, as <Component>.ui.test.tsx.",
    );
  });

  test("a package with no test file says so without the signal test hint", async () => {
    const { pkg } = track(await createTempPackage());
    const spawn = mock(async () => "");
    pkg.spawn = spawn as never;
    const printed = spyOn(Logger, "rawLog").mockImplementation(() => undefined);

    await new ApplicationRunner().test(pkg);

    expect(spawn).not.toHaveBeenCalled();
    expect(printed).toHaveBeenCalledWith("No *.test.ts or *.spec.ts file in pkgs/@sample/tool, so no test ran.");
  });

  test("a test file under any of bun's suffixes still runs bun", async () => {
    for (const name of ["a.spec.tsx", "a_test.js", "a_spec.mts"]) {
      const { pkg } = track(await createTempPackage());
      await writeText(path.join(pkg.cwdPath, "src", "deep", name), "");
      const spawn = mock(async () => "");
      pkg.spawn = spawn as never;

      await new ApplicationRunner().test(pkg);
      expect(spawn).toHaveBeenCalledTimes(1);
    }
  });

  test("a test file bun runs in a linked folder, under an upper-case suffix or a dot name still runs bun", async () => {
    const layouts: ((root: string, cwd: string) => Promise<void>)[] = [
      async (root, cwd) => {
        await writeText(path.join(root, "libs", "shared", "page", "route.test.ts"), "");
        await mkdir(path.join(cwd, "page"), { recursive: true });
        await symlink(path.join(root, "libs", "shared", "page"), path.join(cwd, "page", "shared"));
      },
      async (_root, cwd) => await writeText(path.join(cwd, "src", "User.Test.TS"), ""),
      async (_root, cwd) => await writeText(path.join(cwd, "src", ".user.test.ts"), ""),
    ];
    for (const layout of layouts) {
      const { root, pkg } = track(await createTempPackage());
      await layout(root, pkg.cwdPath);
      const spawn = mock(async () => "");
      pkg.spawn = spawn as never;

      await new ApplicationRunner().test(pkg);
      expect(spawn).toHaveBeenCalledTimes(1);
    }
  });

  test("a linked folder that loops back is read once", async () => {
    const { pkg } = track(await createTempPackage());
    await mkdir(path.join(pkg.cwdPath, "src"), { recursive: true });
    await symlink(pkg.cwdPath, path.join(pkg.cwdPath, "src", "loop"));
    const spawn = mock(async () => "");
    pkg.spawn = spawn as never;
    spyOn(Logger, "rawLog").mockImplementation(() => undefined);

    await new ApplicationRunner().test(pkg);
    expect(spawn).not.toHaveBeenCalled();
  });

  test("named paths reach bun even when the target has no test file, so bun still fails on them", async () => {
    const { pkg } = track(await createTempPackage());
    await writeText(path.join(pkg.cwdPath, "src", "a.ts"), "");
    const spawn = mock(async () => "");
    pkg.spawn = spawn as never;
    const runner = new ApplicationRunner();

    await runner.test(pkg, runner.resolveTestPaths(pkg, ["src"]));
    expect(spawn).toHaveBeenCalledWith("bun", ["test", "--isolate", "./src"], runOptions);
  });

  test("passes the resolved test paths to bun after its own flags", async () => {
    const { pkg } = track(await createTempPackage());
    await writeText(path.join(pkg.cwdPath, "src", "a.test.ts"), "");
    const runner = new ApplicationRunner();
    const spawn = mock(async () => "");
    pkg.spawn = spawn as never;

    await runner.test(pkg, runner.resolveTestPaths(pkg, ["pkgs/@sample/tool/src/a.test.ts"]));
    expect(spawn).toHaveBeenCalledWith("bun", ["test", "--isolate", "./src/a.test.ts"], runOptions);
  });
});

describe("runner prompts on a stdin that is not a terminal", () => {
  const ownIsTTY = Object.getOwnPropertyDescriptor(process.stdin, "isTTY");
  beforeEach(() => {
    Object.defineProperty(process.stdin, "isTTY", { value: undefined, configurable: true });
  });
  afterEach(() => {
    if (ownIsTTY) Object.defineProperty(process.stdin, "isTTY", ownIsTTY);
    else Reflect.deleteProperty(process.stdin, "isTTY");
  });

  test("a script left unnamed is refused with the scripts there are", async () => {
    const { app } = track(await createTempApp("demo"));
    await writeText(path.join(app.cwdPath, "script", "seed.ts"), "");
    await writeText(path.join(app.cwdPath, "script", "migrate.ts"), "");

    await expect(new ApplicationRunner().getScriptFilename(app)).rejects.toThrow(
      /^Missing argument 'filename': stdin is not a terminal to prompt on, so pass it on the command line \(choices: (seed, migrate|migrate, seed)\)\.$/,
    );
  });
});
