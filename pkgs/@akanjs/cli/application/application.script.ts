import { mkdir, rm } from "node:fs/promises";
import path from "node:path";
import type { DevHostEvent } from "@akanjs/devkit/akanApp";
import { DevPort } from "@akanjs/devkit/akanApp/devPort";
import type { DatabaseMode } from "@akanjs/devkit/akanConfig";
import { ApplicationBuildReporter } from "@akanjs/devkit/app/applicationBuildReporter";
import type { TypecheckOptions } from "@akanjs/devkit/app/applicationBuildRunner";
import type { RouteJsBudgetMode } from "@akanjs/devkit/app/routeJsBudget";
import {
  type App,
  type Apps,
  CliError,
  type Exec,
  type Lib,
  markCliErrorPrinted,
  script,
  type Sys,
  type Workspace,
} from "@akanjs/devkit/command";
import { AppExecutor, LibExecutor, PkgExecutor, SysExecutor } from "@akanjs/devkit/executors";
import type { DevStdioMode } from "@akanjs/devkit/incrementalBuilder";
import { BunOnlyErrors } from "@akanjs/devkit/typecheck/bunOnlyErrors";
import { recordGeneratedSync } from "@akanjs/devkit/workflow/artifacts";
import { NewName } from "@akanjs/devkit/workflow/newName";
import { ScaffoldTarget } from "@akanjs/devkit/workflow/scaffoldTarget";
import { formatSlicePlan } from "@akanjs/devkit/workspace/slicePlanner";
import { Logger, toError } from "akanjs/common";
import { DbScript } from "../db/db.script";
import { LibraryScript } from "../library/library.script";
import { openBrowser } from "../openBrowser";
import { ApplicationRunner, type LogsOptions } from "./application.runner";
import { AppPreview, type AppPreviewOptions } from "./appPreview";
import { DevPortReclaimer } from "./devPortReclaimer";
import { DevShares } from "./devShares";
import { DevStreamView } from "./devStreamView";
import { DevSupervisor, type DevUiMode } from "./devSupervisor";
import { InterruptTeardown } from "./interruptTeardown";
import { PreviewReport } from "./previewReport";

interface StartOptions {
  open?: boolean;
  dbup?: boolean;
  share?: boolean;
  write?: boolean;
  plain?: boolean;
  kill?: boolean;
  /** `null` is "nobody said", which `DevBootConcurrency` answers from the machine. */
  concurrency?: number | null;
}
interface StartOneOptions {
  open?: boolean;
  dbup?: boolean;
  stdio?: DevStdioMode;
  write?: boolean;
  onDevEvent?: (event: DevHostEvent) => void;
}

export class ApplicationScript extends script("application", [ApplicationRunner, LibraryScript, DbScript]) {
  readonly interrupt = new InterruptTeardown();
  async createApplication(
    appName: string,
    workspace: Workspace,
    { start = false, libs = [] }: { start?: boolean; libs?: string[] } = {},
  ) {
    NewName.assert(NewName.appProblem(appName, await NewName.takenBeside(workspace, "app")));
    NewName.assert(await ScaffoldTarget.sysProblem(workspace, "app", appName));
    const spinner = workspace.spinning("Creating application...");
    const app = await this.applicationRunner.createApplication(appName, workspace, libs);
    spinner.succeed(`Application created in apps/${app.name}`);
    await app.scanSync();
    if (start) await this.startOne(app, { open: true });
  }
  async removeApplication(app: App) {
    const spinner = app.spinning("Removing application...");
    await this.applicationRunner.removeApplication(app);
    spinner.succeed(`Application ${app.name} (apps/${app.name}) removed`);
  }
  async planSlice(app: App, format: "text" | "json" = "text") {
    const spinner = app.spinning("Planning distributable slice...");
    const plan = await this.applicationRunner.planSlice(app);
    spinner.succeed(`Slice planned (${plan.libs.length} libs, ${plan.warnings.length} warnings)`);
    Logger.rawLog(format === "json" ? JSON.stringify(plan, null, 2) : formatSlicePlan(plan));
  }
  async sync(sys: Sys) {
    await recordGeneratedSync(sys.workspace, sys, async () => {
      if (sys.type === "app") await (sys as App).scanSync();
      else await this.libraryScript.syncLibrary(sys as Lib);
    });
  }

  async script(app: App, filename: string | null) {
    const scriptFilename = filename ?? (await this.applicationRunner.getScriptFilename(app));
    await app.scanSync();
    await this.applicationRunner.runScript(app, scriptFilename);
  }

  async console(app: App) {
    await app.scanSync();
    await this.applicationRunner.runConsole(app);
  }

  async migrate(app: App, argv: string[]) {
    await app.scanSync();
    await this.applicationRunner.migrate(app, argv);
  }

  async createMigration(app: App, migrationName: string) {
    const migrationId = await this.applicationRunner.createMigration(app, migrationName);
    Logger.rawLog(
      `Created apps/${app.name}/script/migration/${migrationId}.ts; plan it with \`akan migrate ${app.name} plan ${migrationId}\``,
    );
  }

  async logs(app: App, options: LogsOptions) {
    await this.applicationRunner.runLogs(app, options);
  }

  async preview(app: App, { format = "text", ...options }: AppPreviewOptions & { format?: "text" | "json" }) {
    const report = await AppPreview.run(app, {
      ...options,
      onServerStarted: (stop) =>
        this.interrupt.add(stop, `Abandoning the dev server this preview started for ${app.name}.`, 130),
    }).finally(async () => await this.interrupt.unlessInterrupted());
    Logger.rawLog(format === "json" ? JSON.stringify(report, null, 2) : PreviewReport.render(report));
    if (!report.pages.some((page) => page.failed)) return;
    const failure = new CliError("checkFailed", "preview found broken pages");
    markCliErrorPrinted(failure);
    throw failure;
  }

  async studio(
    app: App,
    {
      module,
      view,
      since = null,
      editor,
      open,
      format,
    }: {
      module: string | null;
      view: "erd" | "signals" | "changes" | "runtime" | "framework";
      since?: string | null;
      editor: "vscode" | "cursor";
      open: boolean;
      format: "text" | "json";
    },
  ) {
    if (since && view !== "changes")
      throw new Error("`--since` picks what the Change Map compares with; pass `--view changes` with it.");
    const origin = `http://localhost:${await DevPort.currentOf(app)}`;
    if (!(await ApplicationRunner.answers(origin, app.name, app.workspace.workspaceRoot)))
      throw new Error(`No dev server answers ${origin}. Run \`akan start ${app.name}\` first.`);
    const search = new URLSearchParams({ view, editor });
    if (module) search.set("module", module);
    if (since) search.set("since", since);
    const url = `${origin}/_akan/studio?${search.toString()}`;
    if (open) await openBrowser(url);
    Logger.rawLog(format === "json" ? JSON.stringify({ url }) : url);
  }

  async build(
    app: App,
    {
      write = true,
      fast = false,
      quiet = false,
      profile,
      env,
      budget = "report",
    }: {
      write?: boolean;
      fast?: boolean;
      quiet?: boolean;
      profile?: string;
      env?: string;
      budget?: Exclude<RouteJsBudgetMode, "off">;
    } = {},
  ) {
    await app.scanSync({ write });
    if (!write)
      app.logger.warn(
        `[client-runtime] This build skipped the sync, so its pages load the per-module runtime files of ${app.name} and its libs as they were last written, and one written before a model, store or signal changed can leave a page without what it names. Build without \`--write false\`, or run \`akan sync ${app.name}\` first.`,
      );
    if (!quiet) Logger.rawLog(`Creating an optimized production build for ${app.name}...`);
    try {
      const result = await this.applicationRunner.build(app, {
        fast,
        spinner: !quiet,
        envProfile: profile,
        environment: env,
        budget,
        secretEnv: "read",
      });
      Logger.rawLog(`${app.name} built in dist/apps/${app.name}`);
      if (quiet) ApplicationBuildReporter.printRouteJsWarnings(result);
      else ApplicationBuildReporter.printSummary(result);
    } catch (error) {
      Logger.rawLog(`${app.name} build failed in dist/apps/${app.name}`, undefined, "error");
      Logger.rawLog(ApplicationBuildReporter.formatError(error), undefined, "error");
      markCliErrorPrinted(error);
      throw error;
    }
  }

  async typecheck(
    exec: App | Exec,
    { write = true, clean = false, incremental = true, tests = false }: TypecheckOptions & { write?: boolean } = {},
  ) {
    if (!(exec instanceof AppExecutor) && !(exec instanceof LibExecutor))
      throw new Error(
        `akan typecheck takes an app or a library; ${exec.name} is a package, checked by its own tsconfig.`,
      );
    if (exec instanceof AppExecutor) await exec.scanSync({ write });
    else if (write) await this.libraryScript.syncLibrary(exec);
    else await exec.scan({ write: false });
    const spinner = exec.spinning(`Typechecking ${exec.name}${tests ? " with its tests" : ""}...`);
    try {
      const options = { clean, incremental, tests };
      const bunOnly =
        exec instanceof LibExecutor
          ? await this.applicationRunner.typecheckLibrary(exec, options)
          : await this.applicationRunner.typecheck(exec, options);
      spinner.succeed(`${exec.name} typechecked`);
      if (bunOnly.length) Logger.rawLog(BunOnlyErrors.notice(bunOnly), undefined, "error");
    } catch (error) {
      spinner.fail(`${exec.name} typecheck failed`);
      Logger.rawLog(ApplicationBuildReporter.formatError(error), undefined, "error");
      markCliErrorPrinted(error);
      throw error;
    }
  }

  async test(
    exec: Exec,
    {
      write = true,
      files = [],
      coverage = false,
      parallel = 1,
      shard,
      junit,
      timeout,
      live = false,
    }: {
      write?: boolean;
      files?: string[];
      coverage?: boolean;
      parallel?: number;
      shard?: string | null;
      junit?: string | null;
      timeout?: number | null;
      live?: boolean;
    } = {},
  ) {
    if (!Number.isInteger(parallel) || parallel < 1)
      throw new CliError("usage", `--parallel takes a whole number of bun processes, 1 or more; got ${parallel}`);
    if (shard && !ApplicationScript.#isShard(shard))
      throw new CliError("usage", `--shard takes a part and the number of parts, such as 1/3; got ${shard}`);
    if (typeof timeout === "number" && (!Number.isInteger(timeout) || timeout < 1))
      throw new CliError("usage", `--timeout takes a whole number of milliseconds, 1 or more; got ${timeout}`);
    const testPaths = this.applicationRunner.resolveTestPaths(exec, files);
    const flags = [
      ...(coverage ? ApplicationScript.#coverageFlagsOf(exec) : []),
      ...(shard ? [`--shard=${shard}`] : []),
      ...(parallel > 1 ? await ApplicationScript.#parallelFlagsOf(exec, parallel, !!shard) : []),
      ...(junit ? await ApplicationScript.#junitFlagsOf(junit) : []),
      `--timeout=${timeout ?? ApplicationScript.#testTimeoutMs}`,
    ];
    if (exec instanceof LibExecutor) {
      if (write) await this.libraryScript.syncLibrary(exec);
      else await exec.scan({ write: false });
      exec.spinning(`Preparing ${exec.name}...`).succeed(`${exec.name} prepared`);
      await this.applicationRunner.test(exec, testPaths, flags, { live });
      return;
    }

    const spinner = exec.spinning(`Preparing ${exec.name}...`);
    try {
      if (exec instanceof PkgExecutor) await exec.scan({ refresh: true });
      else await (exec as App).scanSync({ write });
      spinner.succeed(`${exec.name} prepared`);
    } catch (error) {
      spinner.fail(`${exec.name} prepare failed`);
      throw error;
    }
    await this.applicationRunner.test(exec, testPaths, flags, { live });
  }

  //? A limit is there for a test that never ends. Bun's five seconds fail one that only has to wait for a busy machine.
  static readonly #testTimeoutMs = 20_000;

  static #localDirOf(exec: Exec, kind: string) {
    const root = exec instanceof SysExecutor || exec instanceof PkgExecutor ? exec.workspace.workspaceRoot : null;
    return root ? path.join(root, "local", kind, path.relative(root, exec.cwdPath)) : `local/${kind}`;
  }

  static #coverageFlagsOf(exec: Exec) {
    const dir = ApplicationScript.#localDirOf(exec, "coverage");
    return ["--coverage", "--coverage-reporter=text", "--coverage-reporter=lcov", `--coverage-dir=${dir}`];
  }

  static #isShard(shard: string) {
    const [part, parts] = /^([1-9]\d*)\/([1-9]\d*)$/.exec(shard)?.slice(1).map(Number) ?? [];
    return part !== undefined && parts !== undefined && part <= parts;
  }

  //? Bun balances the files over its processes by the durations it recorded here on the last parallel run. It would cut
  //? the shards by them as well, and two machines with other recordings would then leave a file to neither.
  static async #parallelFlagsOf(exec: Exec, parallel: number, isSharded: boolean) {
    if (isSharded) return [`--parallel=${parallel}`];
    const timings = path.join(ApplicationScript.#localDirOf(exec, "test-timings"), "timings.json");
    if (!(await ApplicationScript.#readsAsTimings(timings))) {
      await rm(timings, { force: true });
      Logger.warn(`${timings} was not a timings file bun reads, so it was dropped; this run records it again`);
    }
    return [`--parallel=${parallel}`, `--timings=${timings}`, "--update-timings"];
  }

  //? Bun 1.4.4 runs no test when the file is neither empty nor `version` 1 with a string-free `files` object.
  static async #readsAsTimings(timings: string) {
    const file = Bun.file(timings);
    if (!(await file.exists())) return true;
    const text = await file.text();
    if (text === "") return true;
    try {
      const parsed = JSON.parse(text) as { version?: unknown; files?: unknown } | null;
      const files = parsed?.files;
      return (
        parsed?.version === 1 &&
        typeof files === "object" &&
        files !== null &&
        !Array.isArray(files) &&
        Object.values(files).every((ms) => typeof ms !== "string")
      );
    } catch {
      return false;
    }
  }

  //? Resolved here because bun runs in the target's folder; bun fails the report rather than create its folder.
  static async #junitFlagsOf(junit: string) {
    const outfile = path.resolve(junit);
    await mkdir(path.dirname(outfile), { recursive: true });
    return ["--reporter=junit", `--reporter-outfile=${outfile}`];
  }

  async start(
    apps: Apps,
    {
      open = false,
      dbup = true,
      write = true,
      plain = false,
      kill = false,
      share = false,
      concurrency = null,
    }: StartOptions = {},
  ) {
    const first = apps[0];
    if (!first) throw new Error("No app selected to start");
    const { mode, downgraded } = DevSupervisor.resolveDevUi(plain);
    if (downgraded) first.workspace.log("no sized terminal to draw on; printing prefixed lines instead");
    if (kill) await this.reclaimDevPorts(apps);
    await this.applicationRunner.assertStartable(apps);
    const shares = share ? await this.#shareOnInterrupt(apps) : null;
    //? `--plain` on one app keeps the pre-supervisor path: no extra process, own stdio and Ctrl+C handling.
    if (mode === "stream" && apps.length === 1)
      return await this.startOne(first, { open, dbup, write, ...DevSupervisor.childHooks() });
    this.interrupt.ownsExit = false;
    await this.#startMany(apps, { open, dbup, write, mode, concurrency, shares });
  }

  async startOne(
    app: App,
    { open = false, dbup = true, stdio = "inherit", write = true, onDevEvent }: StartOneOptions = {},
  ) {
    await app.scanSync({ write });
    const akanConfig = await app.getConfig();
    const databaseMode = akanConfig.resolveDatabaseMode();
    await this.dbScript.syncDatabaseModeDependencies(app, akanConfig, databaseMode);
    if (app.getEnv() === "local" && dbup && databaseMode !== "single") {
      const wasDbAlreadyUp = await this.dbScript.dbup(app.workspace, databaseMode);
      if (!wasDbAlreadyUp) this.#stopDatabaseOnInterrupt(app.workspace);
    }
    const spinner = app.spinning("Preparing backend...");
    return await this.applicationRunner.start(app, {
      open,
      onStart: () => spinner.succeed(`${app.name} prepared, ready to start`),
      onDevEvent,
      stdio,
    });
  }

  // Reported line by line: the holder is often another checkout's dev server, which must be explainable from here.
  async reclaimDevPorts(apps: Apps) {
    const workspace = apps[0]?.workspace;
    if (!workspace) return;
    const ports = await Promise.all(
      apps.map(async (app) => [await app.getDevPort(), (await DevPort.runningOf(app))?.port ?? []].flat()),
    );
    const { killed, foreign } = await new DevPortReclaimer().reclaim(ports.flat());
    for (const holder of killed)
      workspace.log(`freed port ${holder.port} — killed pid ${holder.pid} (${holder.command})`);
    for (const holder of foreign)
      Logger.rawLog(
        `port ${holder.port} is held by pid ${holder.pid} and was left alone: ${holder.command}`,
        undefined,
        "error",
      );
    if (killed.length === 0 && foreign.length === 0) workspace.log("dev ports are free; nothing to kill");
  }

  // Children get `--dbup false`: a child's `docker compose down` on Ctrl+C would take the other apps' database.
  async #startMany(
    apps: Apps,
    {
      open,
      dbup,
      write,
      mode,
      concurrency,
      shares,
    }: Required<Omit<StartOptions, "plain" | "kill" | "share">> & {
      mode: DevUiMode;
      shares: DevShares | null;
    },
  ) {
    const workspace = apps[0]?.workspace;
    if (!workspace) throw new Error("No app selected to start");
    const startedDatabase = dbup ? await this.#prepareSharedDatabase(apps) : false;
    const supervisor = new DevSupervisor({ apps, mode, concurrency, open, write, shares });
    // `ink` stays behind `import()`: entryModuleGraph.test.ts fails if the CLI entry reaches it eagerly.
    const view =
      mode === "tui"
        ? new (await import("./devTui")).DevTui(supervisor)
        : new DevStreamView(apps.map((app) => app.name));
    await supervisor.run(view);
    //* Only what this session brought up: the compose project is workspace-wide, shared with other checkouts.
    if (startedDatabase) await this.dbScript.stopDatabase(workspace);
  }

  // A union of services, not a choice: one compose project serves every app, whatever mode each declares.
  async #prepareSharedDatabase(apps: Apps): Promise<boolean> {
    const workspace = apps[0]?.workspace;
    if (!workspace) return false;
    const modes = new Set<DatabaseMode>();
    for (const app of apps) {
      if (app.getEnv() !== "local") continue;
      const akanConfig = await app.getConfig();
      const mode = akanConfig.resolveDatabaseMode();
      await this.dbScript.syncDatabaseModeDependencies(app, akanConfig, mode);
      if (mode !== "single") modes.add(mode);
    }
    let started = false;
    for (const mode of modes) if (!(await this.dbScript.dbup(workspace, mode))) started = true;
    return started;
  }

  // Runs in this process, so dev server restarts do not touch it; until the port opens, requests are refused.
  async #shareOnInterrupt(apps: Apps): Promise<DevShares> {
    const shares: { close: () => Promise<void> }[] = [];
    const opened = new DevShares();
    this.interrupt.add(async () => {
      await Promise.all(shares.map(async (share) => await share.close()));
    }, "Abandoning the tunnel release; the shares expire on their own.");
    await Promise.all(
      apps.map(async (app) => {
        const { TunnelShare } = await import("../tunnel/TunnelShare");
        const share = await TunnelShare.open(app, {
          workspace: app.workspace,
          onLost: (reason) => opened.lost(app.name, reason),
          onEnded: (reason) => opened.ended(app.name, reason),
        });
        shares.push(share);
        opened.add(app.name, share.url);
        // For `--plain`; the full-screen view's first repaint wipes this, so its header carries the URL.
        Logger.rawLog(`${app.name} is shared at ${share.url}`);
        Logger.rawLog(TunnelShare.exposureNotice(app.name, false));
      }),
    ).catch((error: unknown) => {
      Logger.rawLog(`Could not open the tunnel: ${toError(error).message}`, undefined, "error");
    });
    return opened;
  }

  #stopDatabaseOnInterrupt(workspace: Workspace) {
    this.interrupt.add(async () => {
      await this.dbScript.stopDatabase(workspace);
    }, "Abandoning the local database teardown; containers are left running.");
  }
}
