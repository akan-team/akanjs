import path from "node:path";
import { dockerProfilesOf } from "../akanConfig/dockerImage";
import type { App } from "../command";
import { LibExecutor } from "../executors";
import {
  AllRoutesBuilder,
  type BuildAllRoutesResult,
  CsrArtifactBuilder,
  FontPruner,
  NARROWABLE_VENDOR_SPECIFIERS,
  precompressArtifacts,
  SsrBaseArtifactBuilder,
  VendorImportScanner,
} from "../frontendBuild";
import { BuildTarget } from "../frontendBuild/buildTarget";
import { RouteRuntimeCosts, type RouteRuntimeWarning } from "../transforms/routeRuntimeCosts";
import { RouteRuntimeReport } from "../transforms/routeRuntimeReport";
import { BunOnlyErrors } from "../typecheck/bunOnlyErrors";
import { ProjectTypecheck } from "../typecheck/projectTypecheck";
import { Spinner } from "../util/spinner";
import { BuildLock } from "../workspace/buildLock";
import { DevEnv, parseEnvFile } from "../workspace/devEnv";
import type { BaseDevEnv } from "../workspace/types";
import {
  type ApplicationBuildPhaseResult,
  type ApplicationBuildProgressReporter,
  ApplicationBuildReporter,
  type ApplicationBuildResult,
} from "./applicationBuildReporter";
import { BackendBuild } from "./backendBuild";
import { BuildServerEnv } from "./buildServerEnv";
import { ClientServerBoundary } from "./clientServerBoundary";
import { ImageFiles } from "./imageFiles";
import { RouteFilesReport } from "./routeFilesReport";
import { RouteJsBudget, type RouteJsBudgetMode, type RouteJsBudgetStatus, type RouteJsSize } from "./routeJsBudget";
import { SecretReport } from "./secretReport";

export { AKAN_BACKEND_MINIFY, AKAN_OPTIONAL_BACKEND_EXTERNALS } from "./backendBuild";

export interface TypecheckOptions {
  clean?: boolean;
  incremental?: boolean;
  /** The app's own tests, specs and `script/` files too (`akan typecheck`); a build leaves them out. */
  tests?: boolean;
  report?: "pretty" | "records";
}

export type BuildPhaseId =
  | "prepare"
  | "typecheck"
  | "boundary"
  | "backend"
  | "ssr"
  | "csr"
  | "assets"
  | "compress"
  | "budget"
  | "metadata";

type RouteJsMeasure = RouteJsBudgetStatus & { sizes: RouteJsSize[] };

export type BuildPhaseResult = ApplicationBuildPhaseResult & { id: BuildPhaseId };
export type BuildResult = ApplicationBuildResult;
export type BuildProgressReporter = ApplicationBuildProgressReporter;
export interface ApplicationBuildRunnerOptions {
  fast?: boolean;
  /** `akan verify`'s build stops after the SSR route compile and the route JS budget, so its `dist/` is not deployable. */
  verify?: boolean;
  reporter?: BuildProgressReporter;
  /** The backend env the build is for, when it is not the workspace's own (a mobile or desktop build's `--env`). */
  environment?: string;
  /** Bundles `env/env.server.<environment>.<profile>.ts`, which may hold no secret, in place of the environment's file. */
  profile?: string;
  /**
   * An image build's: `read` leaves the server env's secret strings out of the server, which reads each from its process
   * env. Unset, as for the server a desktop app carries, or under a `profile`, the env files are bundled as written.
   */
  secretEnv?: "read";
  /**
   * `enforce` fails on an overage, a route with no entry, or a missing or unreadable akan.budget.json; `update` and
   * `raise` rewrite the file first; `report` only warns.
   */
  budget?: RouteJsBudgetMode;
}
export interface BuildOptions {
  spinner?: boolean;
}
export interface BuildPhaseRunOptions {
  spinner?: boolean;
}

const BUILD_PHASE_EMOJIS: Record<BuildPhaseId, string> = {
  prepare: "🧹",
  typecheck: "🔎",
  boundary: "🚧",
  backend: "📦",
  ssr: "🧭",
  csr: "🎨",
  assets: "✂️",
  compress: "🗜️",
  budget: "📏",
  metadata: "📝",
};

export class ApplicationBuildRunner {
  #app: App;
  #fast: boolean;
  #verify: boolean;
  #reporter?: BuildProgressReporter;
  #environment?: string;
  #secretEnv?: "read";
  #image: boolean;
  #serverEnv: BuildServerEnv;
  #secrets: SecretReport;
  #budget: RouteJsBudgetMode;
  #modulesByRoute?: Record<string, string[]>;
  #openedByRoute: Record<string, string[]> = {};
  #runtimeWarnings: RouteRuntimeWarning[] = [];
  #spinner?: boolean;
  #startedAt = Date.now();
  #buildTarget: BuildTarget | null = null;
  #phases: BuildPhaseResult[] = [];

  constructor(
    app: App,
    {
      fast = false,
      verify = false,
      reporter,
      environment,
      profile,
      secretEnv,
      budget = "report",
    }: ApplicationBuildRunnerOptions = {},
  ) {
    this.#app = app;
    this.#fast = fast || verify;
    this.#verify = verify;
    this.#reporter = reporter;
    this.#environment = environment;
    this.#secretEnv = profile ? undefined : secretEnv;
    this.#image = !!secretEnv;
    this.#serverEnv = new BuildServerEnv(app, { environment, profile, secretEnv: this.#secretEnv });
    this.#secrets = new SecretReport(app, this.#serverEnv);
    this.#budget = budget;
  }

  get #target(): BuildTarget {
    this.#buildTarget ??= BuildTarget.production(this.#app, { shipped: !this.#verify });
    return this.#buildTarget;
  }

  //? The shell and `.env` lack `--env` and the defaults an unset repo name or serve domain takes: a page built from
  //? them alone drops the image's tokens as foreign or dials another serve domain.
  #imageEnv(baseDevEnv: BaseDevEnv, environment: string) {
    const imageEnv = {
      AKAN_PUBLIC_ENV: environment,
      AKAN_PUBLIC_REPO_NAME: baseDevEnv.repoName,
      AKAN_PUBLIC_SERVE_DOMAIN: baseDevEnv.serveDomain,
    };
    const dotenv = parseEnvFile(path.join(this.#app.workspace.workspaceRoot, ".env"));
    const overridden = Object.entries(imageEnv).filter(([key, value]) => {
      if (!dotenv[key] || dotenv[key] === value || DevEnv.publicEnvPin?.[key]) return false;
      return !(key === "AKAN_PUBLIC_ENV" && this.#environment);
    });
    if (overridden.length)
      this.#app.logger.warn(
        `The shell (or a .env.local) outranks the workspace .env: the bundles and the image take ${overridden
          .map(([key, value]) => `${key}=${value} (.env: ${dotenv[key]})`)
          .join(", ")}. Unset it there to build what the .env says.`,
      );
    return imageEnv;
  }

  async build({ spinner = false }: BuildOptions = {}): Promise<BuildResult> {
    // serial build is needed because of Bun.build is unstable for parallel build
    //? ora writes to stderr, and to a file or a pipe it prints each phase twice, the end line in colour.
    this.#spinner = spinner && process.stderr.isTTY;
    if (spinner && !this.#spinner) this.#reporter ??= ApplicationBuildReporter.create();
    if (this.#verify) this.#app.useVerifyDist();
    return await BuildLock.run(this.#app, () => this.#buildAlone());
  }

  async #buildAlone(): Promise<BuildResult> {
    const { web, assets, baseDevEnv, dockerVariants } = await this.#app.getConfig();
    const environment = this.#environment ?? baseDevEnv.env;
    DevEnv.assertDeployable(baseDevEnv, environment, "akan build");
    const published = await this.#app.publishCommandEnv("build", { image: this.#imageEnv(baseDevEnv, environment) });
    //? Under `--profile` too: each variant's Dockerfile names its profile whichever env file the build starts on.
    if (this.#image) this.#serverEnv.carry(dockerProfilesOf(dockerVariants));
    //? Before any phase: a profile that would ship a secret stops the build, not the image after it.
    await this.#serverEnv.assertShippable(environment);
    if (this.#secretEnv) await this.#secrets.declare(environment);
    await this.#runPhase("prepare", "Preparing output directory", () => this.#app.prepareCommand("build", published));
    if (!this.#fast) {
      const bunOnly = await this.#runPhase("typecheck", "Typechecking", () => this.typecheck());
      if (bunOnly.length) this.#app.logger.warn(BunOnlyErrors.notice(bunOnly));
    }
    if (!this.#verify)
      await this.#runPhase(
        "boundary",
        "Checking client imports",
        () => this.assertClientBoundary(),
        (files) => `${files} client files`,
      );
    await this.#runPhase(
      "backend",
      "Compiling backend",
      () => new BackendBuild(this.#app, this.#serverEnv, { verify: this.#verify }).build(),
      (result) => `${result.entrypoints} entrypoints, ${result.outputs} outputs`,
    );
    await this.#runPhase(
      "ssr",
      "Building SSR route artifacts",
      async () => (web.ssr ? await this.#buildSsr() : null),
      (result) =>
        result
          ? ApplicationBuildRunner.#ssrSummary(result.allRoutes)
          : web.ssr
            ? "skipped"
            : "disabled by akan.config.ts web.ssr",
    );
    this.#serverEnv.tellLibEnvsLeftOut();
    if (this.#verify) {
      const routeJs = await this.#runBudgetPhase(environment);
      await this.#app.dist.writeJson(
        "akan.build.json",
        { profile: "verify", builtAt: new Date().toISOString() },
        { silent: true },
      );
      return this.#resultOf(environment, routeJs);
    }
    await this.#runPhase(
      "csr",
      "Building CSR assets",
      async () => (web.csr ? await new CsrArtifactBuilder(this.#app, this.#target).build() : null),
      (result) => result?.outputDir ?? (web.csr ? "skipped" : "disabled by akan.config.ts web.csr"),
    );
    await this.#runPhase(
      "assets",
      "Trimming unread static assets",
      async () =>
        assets.pruneFonts ? await new FontPruner(this.#app, { ...assets, buildTarget: this.#target }).prune() : null,
      (result) =>
        result
          ? `${result.removed.length} font file(s) dropped, ${ApplicationBuildRunner.formatBytes(result.freedBytes)} freed; ${result.kept.length} kept`
          : "disabled by akan.config.ts assets.pruneFonts",
    );
    await this.#runPhase(
      "compress",
      "Compressing static assets",
      () => precompressArtifacts(this.#app),
      (result) =>
        result.files > 0
          ? `${result.files} files, ${ApplicationBuildRunner.formatBytes(result.inputBytes)} -> gzip ${ApplicationBuildRunner.formatBytes(result.outputBytes)} / br ${ApplicationBuildRunner.formatBytes(result.brotliBytes)}`
          : "no files",
    );
    const routeJs = await this.#runBudgetPhase(environment);
    await this.assertSecretsLeftOut();
    await this.#runPhase("metadata", "Writing production metadata", () => this.buildAppMeta());
    this.#secrets.tell(environment);
    return this.#resultOf(environment, routeJs);
  }

  //? Before the metadata phase: a build that still holds a secret gets no Dockerfile to build an image from.
  assertSecretsLeftOut() {
    return this.#secrets.assertLeftOut();
  }

  #runBudgetPhase(environment: string) {
    return this.#runPhase(
      "budget",
      "Measuring route JS",
      () => this.#measureRouteJs(environment),
      (result) => result?.summary ?? (this.#budget === "off" ? "off for this build" : "no server pages"),
    );
  }

  #resultOf(environment: string, routeJs: RouteJsMeasure | null): BuildResult {
    return {
      phases: this.#phases,
      ...(routeJs ? { routeJs: routeJs.sizes } : {}),
      ...(routeJs?.warnings ? { routeJsWarnings: routeJs.warnings } : {}),
      ...(this.#runtimeWarnings.length ? { runtimeWarnings: this.#runtimeWarnings } : {}),
      durationMs: Date.now() - this.#startedAt,
      outputDir: this.#app.dist.cwdPath,
      artifactDir: this.#target.artifactDir,
      environment,
    };
  }

  async typecheck(options: TypecheckOptions = {}) {
    await this.#app.getPageKeys({ refresh: true });
    const typecheck = new ProjectTypecheck(
      this.#app.cwdPath,
      this.#app.workspace.workspaceRoot,
      this.#app.getCommandEnv(),
    );
    //* TypeScript's `include` globs do not cross a symlink, so synced lib pages need their real path.
    const libPageIncludes = (await this.#app.getPageRoots())
      .filter((root) => root.keyPrefix)
      .flatMap((root) => {
        const rel = path.relative(typecheck.typecheckDir, root.realDir).split(path.sep).join("/");
        return [`${rel}/**/*.ts`, `${rel}/**/*.tsx`];
      });
    return await typecheck.run(
      [
        "../../main.ts",
        "../../background.ts",
        "../../server.ts",
        "../../client.ts",
        "../../page/**/*.ts",
        "../../page/**/*.tsx",
        ...libPageIncludes,
        "../../../../pkgs/akanjs/*/types/**/*.d.ts",
      ],
      options,
    );
  }

  async assertClientBoundary() {
    const scanInfo = this.#app.getScanInfo({ allowEmpty: true }) ?? (await this.#app.scan({ write: false }));
    const libs = scanInfo.getLibs().map((lib) => LibExecutor.from(this.#app, lib).cwdPath);
    return await ClientServerBoundary.assert([this.#app.cwdPath, ...libs], this.#app.workspace.workspaceRoot);
  }

  static #ssrSummary({ manifest, runtimeReport }: BuildAllRoutesResult) {
    const built = `${manifest.routeIds.length} routes, ${manifest.knownEntries.length} entries`;
    return runtimeReport ? `${built}; ${RouteRuntimeReport.summary(runtimeReport)}` : built;
  }

  async #runPhase<T>(
    id: BuildPhaseId,
    label: string,
    task: () => Promise<T>,
    summarize?: (result: T) => string | undefined,
  ) {
    this.#reporter?.phaseStart?.({ id, label });
    const phaseStartedAt = Date.now();
    const spinner = this.#spinner
      ? new Spinner(label, { prefix: `${BUILD_PHASE_EMOJIS[id]} ${id}` }).start()
      : undefined;
    try {
      const result = await task();
      const phase = { id, label, durationMs: Date.now() - phaseStartedAt, summary: summarize?.(result) };
      this.#phases.push(phase);
      spinner?.succeed(`${label}${phase.summary ? `: ${phase.summary}` : ""}`);
      this.#reporter?.phaseDone?.(phase);
      return result;
    } catch (error) {
      spinner?.fail(`${label} failed`);
      this.#reporter?.phaseFail?.({ id, label }, error);
      throw error;
    }
  }

  buildAppMeta() {
    return new ImageFiles(this.#app, this.#environment).write(this.#secrets.list());
  }

  async #buildSsr() {
    const pageKeys = await this.#app.getPageKeys();
    if (pageKeys.length === 0) {
      this.#app.log(`[cli] no route files under ${this.#app.cwdPath}/page — skipping SSR build`);
      return null;
    }
    const { baseDevEnv, branches } = await this.#app.getConfig();
    //? Routes first: the vendor entries export only the names the route bundles import.
    const routes = new AllRoutesBuilder(this.#app, this.#target);
    const allRoutes = await routes.build();
    if (allRoutes.runtimeReport) this.#runtimeWarnings = RouteRuntimeCosts.warnings(allRoutes.runtimeReport);
    const vendorExports = await VendorImportScanner.exportsUsedIn(
      path.join(this.#target.artifactDir, "client"),
      NARROWABLE_VENDOR_SPECIFIERS,
      Object.values(allRoutes.manifest.clientManifest).map(({ id }) => id),
    );
    const base = await new SsrBaseArtifactBuilder(this.#app, this.#target, {
      serverEnv: this.#serverEnv.plugin(baseDevEnv.env, branches),
      vendorExports,
      vendorsByRoute: routes.vendorsByRoute(),
      dictionaryRoutes: allRoutes.dictionaryRoutes,
      dictionaryLate: allRoutes.dictionaryLate,
      clientManifest: allRoutes.manifest.clientManifest,
    }).build();
    const preloads = await routes.writeModulePreloads(base.runtimeChunks);
    this.#modulesByRoute = preloads.modulesByRoute();
    this.#openedByRoute = routes.openedByRoute(preloads, base.lateChunkUrlsByModule);
    return { base, allRoutes };
  }

  //? After `compress`: a route is measured by the brotli bytes it is served as, read from the `.br` sidecars, which a
  //? verify build skips writing and measures in memory instead.
  async #measureRouteJs(environment: string): Promise<RouteJsMeasure | null> {
    if (this.#budget === "off" || !this.#modulesByRoute) return null;
    const lists = [this.#modulesByRoute, this.#openedByRoute];
    const urls = lists.flatMap((urlsByRoute) => Object.values(urlsByRoute).flat());
    const sizeByUrl = await RouteJsBudget.fileSizes(
      this.#target.artifactDir,
      { all: urls },
      {
        precompressed: !this.#verify,
      },
    );
    const sizes = RouteJsBudget.sizesOf(this.#modulesByRoute, sizeByUrl, this.#openedByRoute);
    await RouteFilesReport.write(
      this.#app.cwdPath,
      RouteFilesReport.build(this.#app.name, this.#modulesByRoute, sizeByUrl, this.#openedByRoute),
    );
    const budgetPath = path.join(this.#app.cwdPath, RouteJsBudget.fileName);
    const { summary: status, warnings } = await RouteJsBudget.check(sizes, {
      mode: this.#budget,
      app: this.#app.name,
      budgetPath,
      source: path.relative(this.#app.workspace.workspaceRoot, budgetPath),
      environment,
    });
    const largest = sizes[0];
    const { formatBytes } = ApplicationBuildRunner;
    return {
      sizes,
      summary: largest
        ? `${sizes.length} routes, largest ${largest.routeId} ${formatBytes(largest.brotliBytes)} brotli (${formatBytes(largest.rawBytes)} raw); ${status}`
        : status,
      ...(warnings ? { warnings } : {}),
    };
  }

  static formatBytes = FontPruner.formatBytes;
}
