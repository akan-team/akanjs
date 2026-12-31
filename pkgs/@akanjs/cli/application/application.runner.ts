import { existsSync, realpathSync } from "node:fs";
import path from "node:path";
import { AkanAppHost, type DevHostEvent } from "@akanjs/devkit/akanApp";
import { DevPort } from "@akanjs/devkit/akanApp/devPort";
import type {
  ApplicationBuildRunnerOptions,
  BuildResult,
  TypecheckOptions,
} from "@akanjs/devkit/app/applicationBuildRunner";
import { resolveSignalTestPreloadPath } from "@akanjs/devkit/app/applicationTestPreload";
import { type App, type Apps, assertPromptable, type Exec, runner, type Workspace } from "@akanjs/devkit/command";
import { AppExecutor, CommandExecutionError, LibExecutor } from "@akanjs/devkit/executors";
import type { DevStdioMode } from "@akanjs/devkit/incrementalBuilder";
import { NewName } from "@akanjs/devkit/workflow/newName";
import { AppInfo } from "@akanjs/devkit/workspace/scanInfo";
import { SlicePlanner } from "@akanjs/devkit/workspace/slicePlanner";
import { Logger, type LogRecord } from "akanjs/common";
import { openBrowser } from "../openBrowser";
import { reportsNoTestFile, signalTestEnv, testOwnerOf, testTargetOf, undrawnTestFlags } from "./testTarget";
import { TestTempDir } from "./testTempDir";

export interface LogsOptions {
  level?: string | null;
  grep?: string | null;
  endpoint?: string | null;
  trace?: string | null;
  child?: string | null;
  role?: string | null;
  origin?: string | null;
  since?: string | null;
  replay?: number;
  json?: boolean;
  follow?: boolean;
  runtimeDir?: string | null;
}

// Lazy, so the `akan start` hot path never loads the build and prompt stacks.
const loadBuildRunner = async () => (await import("@akanjs/devkit/app/applicationBuildRunner")).ApplicationBuildRunner;
const loadPrompts = async () => await import("@inquirer/prompts");

export class ApplicationRunner extends runner("application") {
  async createApplication(appName: string, workspace: Workspace, libs: string[] = []) {
    await workspace.applyTemplate({
      basePath: `apps/${appName}`,
      template: "app",
      dict: { appName },
      options: { libs },
    });
    const module = NewName.ownModuleOf(appName);
    await workspace.applyTemplate({
      basePath: `apps/${appName}/lib/_${module}`,
      template: "service",
      dict: { model: module, serverMode: "batch", sysType: "app" },
    });
    return AppExecutor.from(workspace, appName);
  }
  async planSlice(app: App) {
    return await new SlicePlanner(app).plan();
  }
  async removeApplication(app: App) {
    await app.workspace.removeDir(`apps/${app.name}`);
  }

  async getScriptFilename(app: App) {
    if (!(await app.exists("script"))) {
      await app.mkdir("script");
      throw new Error(`No script files found. make a script file in apps/${app.name}/script folder`);
    }
    const scriptFiles = (await app.readdir("script")).filter((file) => file.endsWith(".ts"));
    assertPromptable("Missing argument 'filename'", {
      choices: scriptFiles.map((file) => file.replace(".ts", "")),
    });
    const scriptFile = await (
      await loadPrompts()
    ).select({
      message: "Select script to run",
      choices: scriptFiles.map((file) => ({ name: file, value: file.replace(".ts", "") })),
    });
    return scriptFile;
  }
  async runScript(app: App, filename: string) {
    const scriptName = filename.endsWith(".ts") ? filename.slice(0, -3) : filename;
    if (scriptName.includes("/") || scriptName.includes("\\") || scriptName.includes("..")) {
      throw new Error(`Invalid script filename: ${filename}`);
    }
    const scriptPath = `script/${scriptName}.ts`;
    if (!(await app.exists(scriptPath))) throw new Error(`Script file not found: apps/${app.name}/${scriptPath}`);
    await ApplicationRunner.spawnFromRoot(app, "script", [`${app.cwdPath}/${scriptPath}`]);
  }
  //* From the workspace root, as `akan start` runs the server: the local SQLite path is resolved from the cwd.
  static async spawnFromRoot(app: App, commandType: "script" | "console", args: string[]) {
    await app.spawn("bun", args, {
      cwd: app.workspace.workspaceRoot,
      env: app.getCommandEnv({ AKAN_COMMAND_TYPE: commandType, ...(await app.getDatabaseModeEnv()) }),
      stdio: "inherit",
    });
  }
  // Must match what `resolveRuntimeDir` answers from the workspace root.
  static runtimeDirOf(app: App, override?: string | null) {
    return path.resolve(
      override ??
        process.env.AKAN_RUNTIME_DIR ??
        path.join(app.workspace.workspaceRoot, "local", "apps", app.name, "runtime"),
    );
  }
  async runLogs(app: App, options: LogsOptions) {
    const { LogControlUnavailableError, LogTailClient } = await import("akanjs/server/logging/logTailClient");
    const { LogQueryMatcher } = await import("akanjs/server/logging/logQuery");
    const runtimeDir = ApplicationRunner.runtimeDirOf(app, options.runtimeDir);
    const socketPath = LogTailClient.socketPath(runtimeDir);
    const { level, grep, endpoint, trace, child, role, origin, since } = options;
    const query = Object.fromEntries(
      Object.entries({ level, grep, endpoint, trace, child, role, origin, since }).filter(
        ([, value]) => value !== undefined && value !== null && value !== "",
      ),
    ) as Record<string, string>;
    const print = (record: LogRecord) =>
      process.stdout.write(options.json ? `${JSON.stringify(record)}\n` : Logger.render(record));
    const note = (text: string) => process.stderr.write(`[akan logs] ${text}\n`);
    const { promise: closed, resolve: finish } = Promise.withResolvers<void>();
    let client: Awaited<ReturnType<typeof LogTailClient.connect>>;
    try {
      client = await LogTailClient.connect(socketPath, {
        onRecord: (entry) => print(entry.record),
        onEvent: (response) => {
          if (response.type === "dropped") note(`${response.count} records dropped (reader too slow)`);
        },
        onClose: () => finish(),
      });
    } catch (error) {
      if (error instanceof LogControlUnavailableError)
        throw new Error(
          `${app.name} is not running (no log control socket at ${socketPath}). Start it with \`akan start ${app.name}\`, or pass --runtime-dir for a built app.`,
        );
      throw error;
    }
    const sinceMs = since ? LogQueryMatcher.parseSince(since) : undefined;
    const noteCoverage = (coverage: { from: number | null; count: number }) => {
      if (sinceMs !== undefined && coverage.from !== null && sinceMs < coverage.from)
        note(
          `${LogTailClient.describeCoverage(coverage as Parameters<typeof LogTailClient.describeCoverage>[0])}; older records are not retained`,
        );
    };
    if (endpoint) note("requests served by the primitive query fast path carry no endpoint and are not shown");
    if (options.follow === false) {
      const { entries, coverage } = await client.history({
        ...query,
        ...(options.replay ? { limit: options.replay } : {}),
      });
      for (const entry of entries) print(entry.record);
      noteCoverage(coverage);
      client.close();
      return;
    }
    const subscribed = await client.subscribe(query, { replay: options.replay });
    noteCoverage(subscribed.coverage);
    const stop = () => client.close();
    process.once("SIGINT", stop);
    process.once("SIGTERM", stop);
    await closed;
  }
  async runConsole(app: App) {
    const serverPath = `${app.cwdPath}/server.ts`;
    if (!(await app.exists("server.ts"))) throw new Error(`Server file not found: apps/${app.name}/server.ts`);
    const runtimeDir = ApplicationRunner.runtimeDirOf(app);
    const code = `
const serverModule = await import(${JSON.stringify(serverPath)});
const { assertAkanConsoleAllowed, startAkanConsole } = await import("akanjs/server");
const server = serverModule.server;
if (!server?.start) throw new Error("server.ts must export server with start()");
assertAkanConsoleAllowed();
await server.start({ listen: false, web: false });
try {
  await startAkanConsole(server, {
    runtimeDir: ${JSON.stringify(runtimeDir)},
    globals: {
      srv: serverModule.srv,
      sig: serverModule.sig,
      db: serverModule.db,
      cnst: serverModule.cnst,
      dict: serverModule.dict,
      option: serverModule.option,
    },
  });
} finally {
  await server.stop();
}
`;
    await ApplicationRunner.spawnFromRoot(app, "console", ["-e", code]);
  }
  async migrate(app: App, argv: string[]) {
    const serverPath = `${app.cwdPath}/server.ts`;
    if (!(await app.exists("server.ts"))) throw new Error(`Server file not found: apps/${app.name}/server.ts`);
    const code = `
const argv = ${JSON.stringify(argv)};
let loaded;
try {
  loaded = await import(${JSON.stringify(serverPath)});
} catch (error) {
  console.error(error);
  const { MigrationCommand } = await import("akanjs/server");
  process.exitCode = await MigrationCommand.print(MigrationCommand.failure(null, error), MigrationCommand.jsonOf(argv));
}
if (loaded) process.exitCode = await loaded.migrations.command(loaded.server, argv, ${JSON.stringify(`akan migrate ${app.name}`)});
`;
    try {
      await ApplicationRunner.spawnFromRoot(app, "script", ["-e", code]);
    } catch (error) {
      //? The child printed its result last, which a `--json` caller parses; its code is the answer, not a crash.
      if (!(error instanceof CommandExecutionError) || error.code === null) throw error;
      process.exitCode = error.code;
    }
  }
  //* UTC, so two people creating migrations in different time zones still order them as they were made.
  async createMigration(app: App, migrationName: string, now = new Date()) {
    const words = migrationName.split(/[^A-Za-z0-9]+/).filter(Boolean);
    const name = words
      .map((word, idx) => (idx ? word.charAt(0).toUpperCase() : word.charAt(0).toLowerCase()) + word.slice(1))
      .join("");
    if (!/^[A-Za-z][A-Za-z0-9]*$/.test(name))
      throw new Error(
        `"${migrationName}" is no migration name; name what it does in camelCase, e.g. bizLicenseOwnership`,
      );
    const migrationId = `${now.toISOString().replace(/\D/g, "").slice(0, 12)}_${name}`;
    const filePath = `${AppInfo.migrationDir}/${migrationId}.ts`;
    if (await app.exists(filePath)) throw new Error(`apps/${app.name}/${filePath} already exists`);
    const title = name.replace(/([a-z0-9])([A-Z])/g, "$1 $2").toLowerCase();
    await app.applyTemplate({
      basePath: AppInfo.migrationDir,
      template: "migration",
      dict: { migrationId, title: title.charAt(0).toUpperCase() + title.slice(1) },
      overwrite: false,
    });
    return migrationId;
  }
  async typecheck(app: App, options: TypecheckOptions = {}) {
    return await new (await loadBuildRunner())(app).typecheck(options);
  }
  async typecheckLibrary(lib: LibExecutor, options: TypecheckOptions = {}) {
    const { ProjectTypecheck } = await import("@akanjs/devkit/typecheck/projectTypecheck");
    const root = lib.workspace.workspaceRoot;
    return await new ProjectTypecheck(lib.cwdPath, root, { ...process.env, AKAN_WORKSPACE_ROOT: root }).run(
      [
        "../../server.ts",
        "../../client.ts",
        "../../index.ts",
        "../../page/**/*.ts",
        "../../page/**/*.tsx",
        "../../../../pkgs/akanjs/*/types/**/*.d.ts",
      ],
      options,
    );
  }
  // Bun takes an argument as a path only behind `./` or `/`; a bare one is a substring filter over every test file.
  resolveTestPaths(exec: Exec, files: string[]) {
    const { root, target } = testTargetOf(exec);
    const isInside = (relative: string) =>
      relative !== ".." && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative);
    return files.map((file) => {
      const candidates = path.isAbsolute(file) ? [file] : [path.resolve(exec.cwdPath, file), path.resolve(root, file)];
      const existing = candidates.filter((candidate) => existsSync(candidate));
      const found = existing.map((candidate) => path.relative(exec.cwdPath, candidate)).find(isInside);
      if (found !== undefined) return `./${found.split(path.sep).join("/")}`;
      const [outside] = existing;
      if (outside === undefined) throw new Error(`${file} names no file or folder in ${target}`);
      const fromRoot = path.relative(root, outside).split(path.sep).join("/");
      const owner = testOwnerOf(fromRoot);
      throw new Error(
        `${file} is outside ${target}: akan test ${exec.name} runs its own tests only${owner ? `, so run it as \`akan test ${owner} ${fromRoot}\`` : ""}`,
      );
    });
  }
  async test(exec: Exec, testPaths: string[] = [], flags: string[] = [], { live = false }: { live?: boolean } = {}) {
    const isSignalTarget = exec instanceof AppExecutor || exec instanceof LibExecutor;
    if (!testPaths.length && reportsNoTestFile(exec)) return;
    const preloadPath = isSignalTarget ? await resolveSignalTestPreloadPath(exec) : null;
    const env = isSignalTarget ? await signalTestEnv(exec, { live }) : {};
    const signalFlags =
      isSignalTarget && preloadPath
        ? ["--preload", preloadPath, ...(await undrawnTestFlags(exec, preloadPath, testPaths))]
        : [];
    const args = ["test", "--isolate", ...flags, ...signalFlags, ...testPaths];
    await TestTempDir.use(
      async (tempEnv) =>
        await exec.spawn("bun", args, { env: { ...process.env, ...env, ...tempEnv }, stdio: "inherit" }),
    );
  }
  async build(
    app: App,
    {
      spinner = false,
      envProfile,
      ...options
    }: Omit<ApplicationBuildRunnerOptions, "profile"> & { spinner?: boolean; envProfile?: string } = {},
  ): Promise<BuildResult> {
    return new (await loadBuildRunner())(app, { ...options, profile: envProfile }).build({ spinner });
  }
  /** Throws what `start` would of an app that runs already; of several, only once there is none left to start. */
  async assertStartable(apps: Apps) {
    const [first] = apps;
    if (!first) return;
    if (apps.length > 1) for (const app of apps) if (!(await DevPort.runningOf(app))) return;
    const env = { ...process.env, AKAN_COMMAND_TYPE: "start", PORT: String(await first.getDevPort()) };
    await new DevPort(env).whenFreeFor(first);
  }
  async start(
    app: App,
    {
      open = false,
      onStart,
      onDevEvent,
      stdio = "inherit",
    }: {
      open?: boolean;
      onStart?: () => void;
      onDevEvent?: (event: DevHostEvent) => void;
      stdio?: DevStdioMode;
    } = {},
  ) {
    const published = await app.publishCommandEnv("start");
    //? Ahead of prepareCommand, which empties the build folder a server already on this port still reads.
    const port = new DevPort(published.env);
    await port.whenFreeFor(app);
    await port.rememberFor(app);
    const { env } = await app.prepareCommand("start", published);
    const appHost = await new AkanAppHost(app, { env, stdio, onDevEvent }).start();
    onStart?.();
    if (open)
      setTimeout(() => openBrowser(`http://localhost:${env.AKAN_PUBLIC_CLIENT_PORT ?? env.PORT ?? "8282"}`), 3000);
    return appHost;
  }

  //? The health and info routes, not the page: the gateway answers them itself, while `/` waits for a cold render (or a
  //? builder that idled out) past these 3 s. Another app's dev server may hold the port, so the name has to match.
  static async answers(url: string, appName: string, workspaceRoot: string) {
    const signal = AbortSignal.timeout(3_000);
    const health = await fetch(new URL("/_akan/app/health", url), { signal }).catch(() => null);
    // Nothing listening, which the caller turns into what to run.
    if (!health) return false;
    const info = (await fetch(new URL("/_akan/app/info", url), { signal })
      .then(async (res) => (res.ok ? await res.json() : null))
      .catch(() => null)) as { appName?: unknown; workspaceRoot?: unknown } | null;
    const stopIt = `Stop it (\`akan start ${appName} --kill\` takes the port over) or give ${appName} another port with AKAN_DEV_PORT`;
    if (info?.appName === appName) {
      if (typeof info.workspaceRoot !== "string" || ApplicationRunner.#sameCheckout(info.workspaceRoot, workspaceRoot))
        return true;
      //? Another checkout's server of the app (a worktree) would hand it that checkout's pages, API and data.
      throw new Error(
        `${url} is the dev server of ${appName} in ${info.workspaceRoot}, not in ${workspaceRoot}. ${stopIt}.`,
      );
    }
    if (typeof info?.appName === "string")
      throw new Error(`${url} is the dev server of ${info.appName}, not ${appName}. ${stopIt}.`);
    //? An akan older than /_akan/app/info still puts its pid in the health answer.
    const { pid } = ((await health.json().catch(() => null)) ?? {}) as { pid?: unknown };
    throw new Error(
      typeof pid === "number"
        ? `${url} is an akan dev server (pid ${pid}) too old to say which app it serves. ${stopIt}.`
        : `${url} answers, but not as an akan dev server. Stop what holds the port or give ${appName} another port with AKAN_DEV_PORT.`,
    );
  }
  static #sameCheckout(reported: string, own: string) {
    const canonical = (root: string) => {
      try {
        return realpathSync.native(root);
      } catch {
        return path.resolve(root);
      }
    };
    return canonical(reported) === canonical(own);
  }
}
