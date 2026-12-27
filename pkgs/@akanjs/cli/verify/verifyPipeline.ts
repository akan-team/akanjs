import { existsSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { ApplicationBuildReporter } from "@akanjs/devkit/app/applicationBuildReporter";
import type { Workspace } from "@akanjs/devkit/command";
import { AppExecutor, LibExecutor, PkgExecutor } from "@akanjs/devkit/executors";
import { FmtConfig } from "@akanjs/devkit/lint/fmtConfig";
import { Formatter } from "@akanjs/devkit/lint/formatter";
import { Linter } from "@akanjs/devkit/lint/linter";
import { NativeLibraries } from "@akanjs/devkit/mobile";
import { AkanQualityScanner } from "@akanjs/devkit/quality/qualityScanner";
import { WorkspaceSourceFiles } from "@akanjs/devkit/quality/workspaceSourceFiles";
import { RuntimeModuleFacts } from "@akanjs/devkit/routeAnalysis/runtimeModuleFacts";
import { UnreadSignalNames } from "@akanjs/devkit/routeAnalysis/unreadSignalNames";
import type { RouteRuntimeWarning } from "@akanjs/devkit/transforms/routeRuntimeCosts";
import { ProjectTypecheck } from "@akanjs/devkit/typecheck/projectTypecheck";
import { TypecheckFailure } from "@akanjs/devkit/typecheck/typecheckFailure";
import { ChangedSources, type VerifiedApp } from "@akanjs/devkit/verify/changedSources";
import { type AddedComment, VerifyComments } from "@akanjs/devkit/verify/verifyComments";
import { VerifyDeadClasses } from "@akanjs/devkit/verify/verifyDeadClasses";
import { type VerifyDiagnostic, VerifyDiagnostics, type VerifyStepName } from "@akanjs/devkit/verify/verifyDiagnostics";
import { VerifyListEquals } from "@akanjs/devkit/verify/verifyListEquals";
import { VerifyLostWrites } from "@akanjs/devkit/verify/verifyLostWrites";
import { VerifyMigrations } from "@akanjs/devkit/verify/verifyMigrations";
import { VerifyOldBuilds } from "@akanjs/devkit/verify/verifyOldBuilds";
import { VerifyPrivateMethods } from "@akanjs/devkit/verify/verifyPrivateMethods";
import { VerifyStyleClasses } from "@akanjs/devkit/verify/verifyStyleClasses";
import { VerifyUnchosenDates } from "@akanjs/devkit/verify/verifyUnchosenDates";
import { recordGeneratedSync } from "@akanjs/devkit/workflow/artifacts";
import { IgnoredLayerPaths } from "@akanjs/devkit/workspace/ignoredLayerPaths";
import type { ApplicationRunner } from "../application/application.runner";
import { WorkspaceRunner } from "../workspace/workspace.runner";
import { VerifyCommentLedger } from "./verifyCommentLedger";
import { VerifyDrivers } from "./verifyDrivers";
import { VerifyLibraries } from "./verifyLibraries";
import { VerifyPagesLoad } from "./verifyPagesLoad";
import type { VerifyResult, VerifyStepResult } from "./verifyReport";
import { VerifyScope, type VerifyTarget } from "./verifyScope";
import { VerifyServerStart } from "./verifyServerStart";

export interface VerifyPipelineOptions {
  lintOnly?: boolean;
  build?: boolean;
  repeatComments?: boolean;
}

interface StepOutcome {
  diagnostics: VerifyDiagnostic[];
  fixed?: number;
}

export class VerifyPipeline {
  //? A tsc worker on a large app holds 1-2.5 GB beside the linter and the editor, so each one is budgeted 4 GiB of RAM.
  static concurrencyOf(cpus: number, memoryBytes: number) {
    return Math.max(1, Math.min(4, Math.max(2, cpus - 1), Math.floor(memoryBytes / 2 ** 32)));
  }
  static readonly #concurrency = VerifyPipeline.concurrencyOf(os.availableParallelism(), os.totalmem());
  readonly #workspace: Workspace;
  readonly #workspaceRunner: WorkspaceRunner;
  readonly #applicationRunner: ApplicationRunner;
  readonly #steps = new Map<VerifyStepName, VerifyStepResult>();
  readonly #diagnostics: VerifyDiagnostic[] = [];
  readonly #comments: AddedComment[] = [];
  readonly #apps: (VerifiedApp & { native: boolean })[] = [];

  constructor(workspace: Workspace, workspaceRunner: WorkspaceRunner, applicationRunner: ApplicationRunner) {
    this.#workspace = workspace;
    this.#workspaceRunner = workspaceRunner;
    this.#applicationRunner = applicationRunner;
  }

  get #root() {
    return this.#workspace.workspaceRoot;
  }

  async run(
    changed: VerifyScope,
    { lintOnly = false, build = true, repeatComments = true }: VerifyPipelineOptions = {},
  ): Promise<VerifyResult> {
    const startedAt = performance.now();
    const scope = lintOnly ? changed : await this.#withDependents(changed);
    const systems = scope.targets.filter((target) => target.type !== "pkg");
    const edited = scope.targets.filter((target) => !target.dependent);
    if (!lintOnly)
      await this.#each("sync", systems, (target) =>
        recordGeneratedSync(this.#workspace, target, () => this.#sync(target)),
      );
    const synced = !this.#failed("sync");
    const servers = scope.targets.filter((target) => target.type === "app");
    if (!lintOnly && synced)
      this.#diagnostics.push(
        ...(await this.#ignoredByGit(systems)),
        ...(await VerifyDrivers.found(servers.map((target) => AppExecutor.from(this.#workspace, target.name)))),
      );
    //? Before typecheck starts, so it reads the renamed files: a rename can clash with an inherited member.
    const renames = new Map<VerifyTarget, Map<string, string>>();
    for (const target of edited.filter((target) => target.type !== "pkg"))
      renames.set(
        target,
        await VerifyPrivateMethods.fix(this.#root, target.dir, target.files).catch(() => new Map<string, string>()),
      );
    await Promise.all([
      this.#each(
        "lint",
        edited,
        (target) =>
          this.#lint(target, { full: !lintOnly, rewritten: renames.get(target) ?? new Map<string, string>() }),
        VerifyPipeline.#concurrency,
      ),
      lintOnly || !synced
        ? null
        : this.#each("typecheck", scope.targets, (target) => this.#typecheck(target), VerifyPipeline.#concurrency),
    ]);
    if (!lintOnly && !synced) this.#skip("typecheck");
    if (!lintOnly)
      this.#diagnostics.push(
        ...(await VerifyCommentLedger.settle(
          this.#root,
          edited.flatMap((target) => target.files),
          this.#comments,
          { repeat: repeatComments },
        )),
        ...(await this.#sinceForkPoint()),
      );
    //? Every app of the scope, one that only uses an edited lib as well: two layers can each be right and clash together.
    if (!lintOnly && synced)
      await this.#each("native", await this.#withNativeLibraries(servers), (app) => this.#lock(app));
    if (!lintOnly && servers.length) {
      if (this.#clean)
        await this.#each("server", servers, (target) => this.#server(target), VerifyPipeline.#concurrency);
      else this.#skip("server");
    }
    const apps = edited.filter((target) => target.type === "app");
    if (!lintOnly && build && apps.length) {
      if (this.#clean) await this.#each("build", apps, (target) => this.#build(target, scope));
      else this.#skip("build");
    }
    if (!lintOnly && scope.touchesTsx) await this.#each("ssr", [null], () => this.#ssr(scope));
    return {
      ok: this.#clean,
      targets: scope.targets.map((target) => target.name),
      ms: Math.round(performance.now() - startedAt),
      steps: [...this.#steps.values()],
      diagnostics: this.#diagnostics,
    };
  }

  async #withDependents(scope: VerifyScope) {
    if (!scope.changedLibs.length) return scope;
    const [apps, libs, pkgs] = await this.#workspace.getExecs();
    const names = { apps, libs, pkgs };
    return scope.withDependents(names, await VerifyScope.libDepsIn(this.#root, names));
  }

  //? Sync and build stay one at a time: a sync rewrites the barrels of the libs it uses, and two Bun.build at once
  //? are unstable.
  async #each<T>(name: VerifyStepName, items: T[], step: (item: T) => Promise<StepOutcome>, concurrency = 1) {
    if (!items.length) return;
    const startedAt = performance.now();
    const outcomes: StepOutcome[] = [];
    let next = 0;
    const worker = async () => {
      while (next < items.length) {
        const idx = next++;
        outcomes[idx] = await step(items[idx] as T).catch((error: unknown): StepOutcome => ({
          diagnostics: VerifyDiagnostics.fromMessages(name, ApplicationBuildReporter.formatError(error, this.#root)),
        }));
      }
    };
    await Promise.all(Array.from({ length: Math.min(concurrency, items.length) }, worker));
    const fixed = outcomes.reduce((sum, outcome) => sum + (outcome.fixed ?? 0), 0);
    //? An app's typecheck reports the errors of each lib it uses, which the lib's own typecheck reported already.
    const diagnostics = [
      ...new Map(
        outcomes.flatMap((outcome) => outcome.diagnostics).map((entry) => [JSON.stringify(entry), entry]),
      ).values(),
    ];
    this.#diagnostics.push(...diagnostics);
    const failed = diagnostics.some((diagnostic) => diagnostic.severity === "error");
    const ms = Math.round(performance.now() - startedAt);
    this.#steps.set(name, { name, status: failed ? "fail" : "pass", ms, fixed });
  }

  #skip(name: VerifyStepName) {
    this.#steps.set(name, { name, status: "skip", ms: 0, fixed: 0 });
  }

  #failed(name: VerifyStepName) {
    return this.#steps.get(name)?.status === "fail";
  }

  get #clean() {
    return !this.#diagnostics.some((diagnostic) => diagnostic.severity === "error");
  }

  async #sync(target: VerifyTarget): Promise<StepOutcome> {
    if (target.type === "app") {
      const app = AppExecutor.from(this.#workspace, target.name);
      const libs = (await app.scanSync()).getLibs();
      this.#apps.push({ name: target.name, libs, native: (await app.getConfig()).hasNativeConfig });
    } else await LibExecutor.from(this.#workspace, target.name).scan();
    return { diagnostics: [] };
  }

  //? The steps log nowhere, so what a sync warns of is told here.
  async #ignoredByGit(targets: VerifyTarget[]): Promise<VerifyDiagnostic[]> {
    const libs = this.#apps.flatMap((app) => app.libs).map((name) => `libs/${name}`);
    const dirs = [...new Set([...targets.map((target) => target.dir), ...libs])];
    const ignored = await IgnoredLayerPaths.of(this.#root, ...dirs.map((dir) => path.join(this.#root, dir)));
    return IgnoredLayerPaths.hintsOf(ignored).map((hint) => ({
      ...VerifyDiagnostics.fromMessage("sync", hint, "akan.file.ignored"),
      severity: "warning",
    }));
  }

  /** What the whole branch did, committed or not, to the rows and the builds that outlive it. */
  async #sinceForkPoint(): Promise<VerifyDiagnostic[]> {
    if (!this.#apps.length) return [];
    const native = this.#apps.filter((app) => app.native);
    const sources = ChangedSources.since(this.#root);
    const unread =
      (what: string, code: string) =>
      (error: unknown): VerifyDiagnostic[] => {
        const message = `the ${what} were not compared: ${ApplicationBuildReporter.formatError(error, this.#root)}`;
        return [{ ...VerifyDiagnostics.fromMessage("lint", message, code), severity: "warning" }];
      };
    const found = await Promise.all([
      sources
        .then((read) => (read ? VerifyMigrations.found(read, this.#apps) : []))
        .catch(unread("stored fields", VerifyMigrations.code)),
      native.length
        ? sources
            .then((read) => (read ? VerifyOldBuilds.found(read, native) : []))
            .catch(unread("endpoints", VerifyOldBuilds.code))
        : [],
    ]);
    return found.flat();
  }

  //? Only the apps whose plugins name outside libraries, so no other app pays for loading the native build.
  async #withNativeLibraries(targets: VerifyTarget[]) {
    const apps = targets.map((target) => AppExecutor.from(this.#workspace, target.name));
    //? Plugins that cannot be read are told by the step itself, and only of an app that has a native section.
    const declared = await Promise.all(
      apps.map((app) => NativeLibraries.declaredIn(app).catch(async () => (await app.getConfig()).hasNativeConfig)),
    );
    return apps.filter((_, index) => declared[index]);
  }

  async #lock(app: AppExecutor): Promise<StepOutcome> {
    const problem = await NativeLibraries.problem(app);
    return { diagnostics: problem ? [VerifyDiagnostics.fromMessage("native", problem, "akan.native-lock")] : [] };
  }

  async #lint(
    target: VerifyTarget,
    { full, rewritten }: { full: boolean; rewritten: Map<string, string> },
  ): Promise<StepOutcome> {
    Linter.assertConfigured(this.#root);
    FmtConfig.assertConfigured(this.#root);
    //? Asked before the formatter writes. A warning in a library as its release left it is not this workspace's to mend,
    //? and an edit made for it would be a conflict in the next update.
    const isReleased = target.type === "lib" && (await VerifyLibraries.isAsReleased(this.#workspace, target.name));
    const files = target.files.length
      ? target.files.filter((file) => existsSync(path.join(this.#root, file)))
      : [target.dir];
    const formatted = files.length ? await this.#format(files) : { diagnostics: [], fixed: 0 };
    //? After the formatter, so a finding names the line the file now has. The rules that need types load the whole
    //? project, which the hook run on one saved file leaves out.
    const found = files.length ? await this.#found(files, VerifyPipeline.#cssDirsOf(target), full) : [];
    const formattedAfter = await this.#changedSince(rewritten);
    const exec = this.#execOf(target);
    const sources = new WorkspaceSourceFiles(this.#root);
    const gates = await this.#workspaceRunner.lintGateFailures(exec, true, sources);
    if (full && target.files.length && !isReleased) {
      const own =
        target.type === "lib" ? await VerifyLibraries.ownLines(this.#workspace, target.name, target.files) : null;
      this.#comments.push(...(await VerifyComments.found(this.#root, target.files, own)));
    }
    const diagnostics = [
      ...formatted.diagnostics,
      ...found,
      ...gates.messages.map((message) => VerifyDiagnostics.fromMessage("lint", message, "akan.lint")),
      ...VerifyDiagnostics.fromMaintainability(gates.maintainability),
      ...(full ? await this.#unreadSignals(target) : []),
      ...(full && target.type !== "pkg"
        ? [
            ...(await VerifyLostWrites.found(this.#root, target.dir, target.files, sources)),
            ...(await VerifyListEquals.found(this.#root, target.dir, target.files, sources)),
          ]
        : []),
      ...(full && target.type !== "pkg"
        ? await VerifyUnchosenDates.found(this.#root, target.dir, target.files, sources)
        : []),
    ];
    return {
      diagnostics: isReleased
        ? diagnostics.filter(({ severity }) => severity === "error")
        : target.type === "lib"
          ? await VerifyLibraries.ownWarnings(this.#workspace, target.name, diagnostics)
          : diagnostics,
      fixed: (formatted.fixed ?? 0) + rewritten.size - formattedAfter,
    };
  }

  //? A lib is built by no verify of its own, so its signal files are read here; an app's build names the rest.
  async #unreadSignals({ dir, files }: VerifyTarget): Promise<VerifyDiagnostic[]> {
    const signals = files.length
      ? files
      : [...new Bun.Glob(`${dir}/lib/*/*.signal.ts`).scanSync({ cwd: this.#root })].sort();
    const sources = await Promise.all(
      signals
        .filter((file) => RuntimeModuleFacts.moduleFileOf(dir, file)?.role === "signal")
        .filter((file) => existsSync(path.join(this.#root, file)))
        .map(async (file) => ({ file, text: await Bun.file(path.join(this.#root, file)).text() })),
    );
    return sources
      .flatMap((source) => UnreadSignalNames.inText(source))
      .map((warning) => VerifyDiagnostics.fromRouteRuntime(warning, "lint"));
  }

  static #cssDirsOf(target: VerifyTarget) {
    if (target.type === "pkg") return [];
    return target.type === "app" ? [target.dir, "libs"] : ["libs"];
  }

  //? The formatter counts the files it changed, so a renamed file it also reformatted is one file fixed, not two.
  async #changedSince(rewritten: Map<string, string>) {
    let changed = 0;
    for (const [file, text] of rewritten)
      if ((await Bun.file(path.join(this.#root, file)).text()) !== text) changed += 1;
    return changed;
  }

  async #format(files: string[]): Promise<StepOutcome> {
    try {
      const { files: written, diagnostics } = await Formatter.run({ root: this.#root, targets: files, write: true });
      return { diagnostics: VerifyDiagnostics.fromLint(diagnostics, this.#root), fixed: written.length };
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      return { diagnostics: [VerifyDiagnostics.fromMessage("lint", message, "format")] };
    }
  }

  async #found(files: string[], cssDirs: string[], typeAware: boolean): Promise<VerifyDiagnostic[]> {
    const diagnostics = await Linter.run({ root: this.#root, targets: files, typeAware });
    return VerifyDiagnostics.fromLint(
      await VerifyStyleClasses.dropDefined(this.#root, diagnostics, cssDirs),
      this.#root,
    );
  }

  async #typecheck(target: VerifyTarget): Promise<StepOutcome> {
    try {
      const bunOnly = await this.#typecheckOf(target);
      return {
        diagnostics: await VerifyLibraries.withUpdates(this.#workspace, VerifyDiagnostics.fromBunOnly(bunOnly)),
      };
    } catch (error) {
      if (error instanceof TypecheckFailure)
        return {
          diagnostics: await VerifyLibraries.withUpdates(
            this.#workspace,
            VerifyDiagnostics.fromTypecheck(error.records),
          ),
        };
      throw error;
    }
  }

  async #typecheckOf(target: VerifyTarget) {
    const options = { tests: true, report: "records" } as const;
    if (target.type === "app")
      return await this.#applicationRunner.typecheck(AppExecutor.from(this.#workspace, target.name), options);
    if (target.type === "lib")
      return await this.#applicationRunner.typecheckLibrary(LibExecutor.from(this.#workspace, target.name), options);
    const tsconfigPath = path.join(this.#root, target.dir, "tsconfig.json");
    if (!existsSync(tsconfigPath)) return [];
    return await new ProjectTypecheck(path.join(this.#root, target.dir), this.#root, process.env).checkIncremental(
      tsconfigPath,
      path.join(this.#root, ".akan", "typecheck", target.dir),
      "records",
    );
  }

  async #server(target: VerifyTarget): Promise<StepOutcome> {
    return { diagnostics: await VerifyServerStart.check(AppExecutor.from(this.#workspace, target.name)) };
  }

  async #build(target: VerifyTarget, scope: VerifyScope): Promise<StepOutcome> {
    const app = AppExecutor.from(this.#workspace, target.name);
    const {
      routeJsWarnings = [],
      runtimeWarnings = [],
      artifactDir,
    } = await this.#applicationRunner.build(app, {
      verify: true,
    });
    const libs = app.getScanInfo({ allowEmpty: true })?.getLibs() ?? [];
    const dirs = [target.dir, ...libs.map((lib) => `libs/${lib}`)];
    //? None of its own files changed: the whole app is asked for.
    const files = target.files.length
      ? [...scope.changedFiles].filter((file) => dirs.some((dir) => file.startsWith(`${dir}/`)))
      : [];
    const isSaid = ({ file, line }: RouteRuntimeWarning) =>
      this.#diagnostics.some(
        (said) => said.code === VerifyDiagnostics.wholeRuntime && said.file === file && said.line === line,
      );
    return {
      diagnostics: [
        ...(await VerifyPagesLoad.check(app, artifactDir)),
        ...routeJsWarnings.map((warning) => VerifyDiagnostics.fromRouteJsBudget(warning)),
        ...runtimeWarnings
          .filter((warning) => !isSaid(warning))
          .map((warning) => VerifyDiagnostics.fromRouteRuntime(warning)),
        ...(await VerifyDeadClasses.found(app, files)),
      ],
    };
  }

  async #ssr(scope: VerifyScope): Promise<StepOutcome> {
    const dirs = scope.targets
      .filter((target) => target.type !== "pkg" && target.files.some((file) => file.endsWith(".tsx")))
      .map((target) => target.dir);
    const warnings = await new AkanQualityScanner().scanSsr(this.#root, dirs);
    let diagnostics = VerifyDiagnostics.fromQuality(warnings, scope.changedFiles);
    for (const { type, name } of scope.targets)
      if (type === "lib") diagnostics = await VerifyLibraries.ownWarnings(this.#workspace, name, diagnostics);
    return { diagnostics };
  }

  #execOf(target: VerifyTarget) {
    if (target.type === "app") return AppExecutor.from(this.#workspace, target.name);
    if (target.type === "lib") return LibExecutor.from(this.#workspace, target.name);
    return PkgExecutor.from(this.#workspace, target.name);
  }
}
