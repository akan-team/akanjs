import path from "node:path";
import { toError } from "akanjs/common";
import { AppWorkerPath } from "akanjs/server/appWorkerPath";
import { BUILD_ENV_FILE, BUILD_ENV_MODULE } from "akanjs/server/lifecycle/buildEnv";
import { EnvProfile } from "akanjs/server/lifecycle/envProfile";
import { SecretEnv } from "akanjs/server/lifecycle/secretEnv";
import type { BunPlugin } from "bun";
import { AkanBin } from "../akanConfig/akanBin";
import { DOCKER_IGNORED, DOCKER_VARIANT_FILE_PREFIX, dockerProfilesOf } from "../akanConfig/dockerImage";
import { ImageLibs } from "../akanConfig/imageLibs";
import { ProductionLockfile } from "../akanConfig/productionLockfile";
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
import { BuildMetafile } from "../frontendBuild/buildMetafile";
import { BuildTarget } from "../frontendBuild/buildTarget";
import { NativePackageGuard } from "../frontendBuild/nativePackageGuard";
import { ServerBundleSecrets } from "../mobile/serverBundleSecrets";
import { DateLocales } from "../transforms/dateLocales";
import { RouteRuntimeCosts, type RouteRuntimeWarning } from "../transforms/routeRuntimeCosts";
import { RouteRuntimeReport } from "../transforms/routeRuntimeReport";
import { RuntimeImports } from "../transforms/runtimeImports";
import { SecretEnvDeclaration, type SecretEnvDeclared } from "../transforms/secretEnvDeclaration";
import { SecretEnvFile } from "../transforms/secretEnvFile";
import { createServerDirnamePlugin } from "../transforms/serverDirnamePlugin";
import { ServerEnvEvaluationError } from "../transforms/serverEnvEvaluationError";
import { createServerEnvPlugin } from "../transforms/serverEnvPlugin";
import { ServerEnvProfile } from "../transforms/serverEnvProfile";
import { ProjectTypecheck } from "../typecheck/projectTypecheck";
import { Spinner } from "../util/spinner";
import { akanjsFileOf } from "../workspace/akanjsFile";
import { BuildLock } from "../workspace/buildLock";
import { DevEnv, parseEnvFile } from "../workspace/devEnv";
import type { BaseDevEnv, PackageJson } from "../workspace/types";
import { AppBin } from "./appBin";
import {
  type ApplicationBuildPhaseResult,
  type ApplicationBuildProgressReporter,
  ApplicationBuildReporter,
  type ApplicationBuildResult,
} from "./applicationBuildReporter";
import { ClientServerBoundary } from "./clientServerBoundary";
import { RouteFilesReport } from "./routeFilesReport";
import { RouteJsBudget, type RouteJsBudgetMode, type RouteJsBudgetStatus, type RouteJsSize } from "./routeJsBudget";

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

const MAIN_BUNDLE = "main.bundle.js";
const OPS_BUNDLE = "ops.bundle.js";
//? A build without splitting takes a lazy import in, so every gateway would hold the commands of `main.js ops`.
const opsApart: BunPlugin = {
  name: "akan-ops-apart",
  setup(build) {
    build.onResolve({ filter: /^\.\/ops\/opsCommand$/ }, () => ({ path: `./${OPS_BUNDLE}`, external: true }));
  },
};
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

const SSR_RENDER_EXTERNALS = [
  "react",
  "react/jsx-runtime",
  "react/jsx-dev-runtime",
  "react-dom",
  "react-dom/server.browser",
  "react-server-dom-webpack",
  "react-server-dom-webpack/server.node",
  "react-server-dom-webpack/client.node",
  "react-server-dom-webpack/client.browser",
] as const;

// Mangling renames classes, and `this.constructor.name` names loggers, exceptions and guards; `minify.keepNames`
// is a no-op as of Bun 1.4.2.
export const AKAN_BACKEND_MINIFY = { whitespace: true, syntax: true, identifiers: false } as const;

export const AKAN_OPTIONAL_BACKEND_EXTERNALS = ["bullmq", "ioredis", "postgres", "protobufjs"] as const;

export class ApplicationBuildRunner {
  #app: App;
  #fast: boolean;
  #verify: boolean;
  #reporter?: BuildProgressReporter;
  #environment?: string;
  #profile?: string;
  #secretEnv?: "read";
  #image: boolean;
  #secrets: SecretEnvDeclared = { variables: [], unmoved: [], moved: [] };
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
    this.#profile = profile;
    this.#secretEnv = profile ? undefined : secretEnv;
    this.#image = !!secretEnv;
    this.#budget = budget;
  }

  get #target(): BuildTarget {
    this.#buildTarget ??= BuildTarget.production(this.#app, { shipped: !this.#verify });
    return this.#buildTarget;
  }

  get #envDir() {
    return path.join(this.#app.cwdPath, "env");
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
    if (this.#image)
      this.#carriedProfiles = dockerProfilesOf(dockerVariants).filter((profile) => profile !== this.#profile);
    //? Before any phase: a profile that would ship a secret stops the build, not the image after it.
    for (const profile of this.#envProfiles)
      await ServerEnvProfile.assertShippable({ envDir: this.#envDir, environment, profile });
    if (this.#secretEnv) await this.#declareSecrets(environment);
    await this.#runPhase("prepare", "Preparing output directory", () => this.#app.prepareCommand("build", published));
    if (!this.#fast) await this.#runPhase("typecheck", "Typechecking", () => this.typecheck());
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
      () => this.#buildBackend(),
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
    for (const [profile, libEnvs] of this.#libEnvsLeftOut) {
      const leftOut = ServerEnvProfile.leftOutNotice(profile, this.#app.workspace.workspaceRoot, libEnvs);
      if (leftOut) this.#app.logger.debug(leftOut);
    }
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
    this.#reportSecretEnv(environment);
    return this.#resultOf(environment, routeJs);
  }

  async #declareSecrets(environment: string) {
    try {
      this.#secrets = await SecretEnvDeclaration.of(this.#envDir, environment);
    } catch (error) {
      if (!(error instanceof ServerEnvEvaluationError)) throw error;
      throw new Error(
        `${error.message}\nA build leaves the secret values of the server env out of what it writes, and names the variables the server reads them from by loading the env file: with no variable of this shell first, then with them. Make the file load at that line, by setting the variable it reads there in this shell or giving it a fallback, and build again.`,
      );
    }
    //? Before any phase, and by the env's value alone: a search of the files written misses a short or a plain one.
    if (this.#secrets.unmoved.length)
      throw new Error(
        SecretEnvFile.unmovedStop(
          this.#app.name,
          environment,
          path
            .relative(this.#app.workspace.workspaceRoot, path.join(this.#envDir, "env.server.ts"))
            .replaceAll("\\", "/"),
          this.#secrets.unmoved,
        ),
      );
  }

  //? Before the metadata phase: a build that still holds a secret gets no Dockerfile to build an image from.
  async assertSecretsLeftOut() {
    if (!this.#secretEnv || !this.#secrets.moved.length) return;
    const { workspaceRoot } = this.#app.workspace;
    const note = await new ServerBundleSecrets(workspaceRoot, this.#app.cwdPath).assertImageClean(
      this.#app.dist.cwdPath,
      this.#secrets.moved,
    );
    if (note) this.#app.logger.warn(note);
  }

  #reportSecretEnv(environment: string) {
    const { variables } = this.#secrets;
    const { logger, name } = this.#app;
    const names = variables.map((variable) => variable.name).join(", ");
    const count = `${variables.length} secret value${variables.length === 1 ? "" : "s"}`;
    if (this.#carriedProfiles.length)
      logger.info(
        `The server also carries the env ${this.#carriedProfiles.length === 1 ? "profile" : "profiles"} ${this.#carriedProfiles.join(", ")}: ${EnvProfile.key}=<name> starts it on env/env.server.${environment}.<name>.ts, which reads no secret value.`,
      );
    if (variables.length)
      logger.info(
        `The server reads ${count} from its process env when it starts, not from this build, and does not start while one is unset: ${names}. Set them where it is deployed; \`akan secret-env ${name} --env ${environment}\` lists them and writes them from the env file.`,
      );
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
    await typecheck.run(
      [
        "../../main.ts",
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

  async buildAppMeta() {
    const akanConfig = await this.#app.getConfig();
    const environment = this.#environment ?? akanConfig.baseDevEnv.env;
    const image = await ImageLibs.of(this.#app, akanConfig);
    for (const notice of image.notices(this.#app.name, akanConfig.imageParts)) this.#app.logger.info(notice);
    const packageJson = akanConfig.getProductionPackageJson({}, image.parts);
    const lockfile = await this.#pruneLockfile(packageJson);
    const env = { ...akanConfig.getProductionEnv(environment), ...this.#secretEnvList() };
    const carried = await new AppBin(this.#app, akanConfig).stageImage(this.#app.dist.cwdPath);
    if (carried.length)
      this.#app.logger.info(
        typeof akanConfig.docker === "string"
          ? `The build carries ${carried.join(", ")} in ${AppBin.dir}/<TARGETARCH>/; apps/${this.#app.name}/akan.config.ts writes its own Dockerfile, which puts that folder on PATH itself (ENV PATH=${AkanBin.imagePath(AppBin.dir)}).`
          : `The image carries ${carried.join(", ")} from bin, first on its PATH.`,
      );
    const imageParts = {
      parts: image.parts,
      lockfile: lockfile !== null,
      env: { ...(carried.length ? { PATH: AkanBin.imagePath(AppBin.dir) } : {}), ...env },
    };
    const dockerfile = akanConfig.dockerfileFor(environment, imageParts);
    const variants = Object.keys(akanConfig.dockerVariants);
    const { dist } = this.#app;
    const buildInfo = {
      buildId: await this.#resolveBuildId(),
      akanVersion: akanConfig.akanVersion,
      builtAt: new Date().toISOString(),
    };
    const silent = { silent: true };
    await Promise.all([
      dist.writeJson("package.json", packageJson, silent),
      dist.writeJson(BUILD_ENV_FILE, env, silent),
      ...(lockfile !== null
        ? [dist.writeFile(`${dist.cwdPath}/${ProductionLockfile.fileName}`, lockfile, silent)]
        : []),
      dist.writeFile(`${dist.cwdPath}/Dockerfile`, dockerfile, silent),
      ...variants.map((variant) =>
        dist.writeFile(
          `${dist.cwdPath}/${DOCKER_VARIANT_FILE_PREFIX}${variant}`,
          akanConfig.dockerfileFor(environment, {
            ...imageParts,
            //? A variant on a profile reads none of the names, so its Dockerfile asks a deployment for none.
            ...(EnvProfile.key in akanConfig.dockerVariants[variant].env
              ? { env: Object.fromEntries(Object.entries(imageParts.env).filter(([key]) => key !== SecretEnv.listKey)) }
              : {}),
            variant,
          }),
          silent,
        ),
      ),
      //? A build run by hand writes its database beside main.js, and `COPY . .` would carry it into the image.
      dist.writeFile(`${dist.cwdPath}/.dockerignore`, `${DOCKER_IGNORED.join("\n")}\n`, silent),
      dist.writeJson("akan.build.json", buildInfo, silent),
    ]);
  }

  //? Names and kinds alone: the image carries the list of what its deployment owes, never a value.
  #secretEnvList(): Record<string, string> {
    if (!this.#secrets.variables.length) return {};
    return { [SecretEnv.listKey]: SecretEnv.format(this.#secrets.variables) };
  }

  async #pruneLockfile(packageJson: PackageJson): Promise<string | null> {
    try {
      return await ProductionLockfile.prune(this.#app.workspace.workspaceRoot, packageJson);
    } catch (error) {
      this.#app.logger.warn(
        `The image installs its dependencies unlocked, at the newest versions package.json allows: ${toError(error).message}`,
      );
      return null;
    }
  }

  //* Read back at runtime as `buildId` on the ops channel; a deployment's own AKAN_BUILD_ID still wins over it there.
  async #resolveBuildId() {
    const fromEnv = process.env.AKAN_BUILD_ID?.trim();
    if (fromEnv) return fromEnv;
    const root = this.#app.workspace.workspaceRoot;
    const sha = Bun.spawnSync(["git", "rev-parse", "--short=12", "HEAD"], { cwd: root, stderr: "ignore" });
    if (sha.exitCode !== 0) return null;
    const dirty = Bun.spawnSync(["git", "status", "--porcelain", "--untracked-files=no"], {
      cwd: root,
      stderr: "ignore",
    });
    const suffix = dirty.exitCode === 0 && dirty.stdout.toString().trim() ? "-dirty" : "";
    return `${sha.stdout.toString().trim()}${suffix}`;
  }

  #serverEnv: BunPlugin | null = null;
  #carriedProfiles: string[] = [];
  get #envProfiles() {
    return [...(this.#profile ? [this.#profile] : []), ...this.#carriedProfiles];
  }
  #libEnvsLeftOut = new Map<string, Map<string, string[]>>();
  //? One plugin for every server-side bundle of the build: the backend, the RSC worker and the SSR route bundle.
  #serverEnvPlugin(baseEnv: string, branches: Iterable<string>): BunPlugin {
    this.#serverEnv ??= createServerEnvPlugin({
      envDir: this.#envDir,
      environment: this.#environment ?? baseEnv,
      environments: ["local", "testing", ...branches],
      profile: this.#profile,
      profiles: this.#carriedProfiles,
      secrets: this.#secretEnv,
      onLibEnv: (file, { profile, profileFile, stripped }) => {
        if (profileFile || !stripped.length) return;
        const libEnvs = this.#libEnvsLeftOut.get(profile) ?? new Map<string, string[]>();
        this.#libEnvsLeftOut.set(profile, libEnvs.set(file, stripped));
      },
    });
    return this.#serverEnv;
  }

  //? `bun main.js` in dist/apps/<app> is a documented way to run a build, and a verify output has no CSR bundle or
  //? production env file, so its main.js refuses to boot before any app module runs.
  #verifyBanner() {
    const { name, dist, workspace } = this.#app;
    const message = `${path.relative(workspace.workspaceRoot, dist.cwdPath)} holds the partial output of akan verify, not a build. Run \`akan build ${name}\` and start dist/apps/${name}.`;
    return `console.error(${JSON.stringify(message)});process.exit(1);`;
  }

  async #buildBackend() {
    const { externalLibs, web, baseDevEnv, branches, i18n } = await this.#app.getConfig();
    const backendEntryPoints = [`${this.#app.cwdPath}/main.ts`, `${this.#app.cwdPath}/server.ts`];
    for (const entrypoint of backendEntryPoints) {
      if (!(await Bun.file(entrypoint).exists())) throw new Error(`Backend entrypoint not found: ${entrypoint}`);
    }
    const sharedConfig = {
      outdir: this.#app.dist.cwdPath,
      target: "bun",
      minify: AKAN_BACKEND_MINIFY,
      naming: { entry: "[name].[ext]", chunk: "chunk-[hash].[ext]" },
      define: {
        // `akan build` must embed production react-server-dom regardless of the shell's NODE_ENV.
        "process.env.NODE_ENV": JSON.stringify("production"),
        [`process.env.${EnvProfile.carriedKey}`]: JSON.stringify(EnvProfile.format(this.#envProfiles)),
      },
      plugins: [DateLocales.plugin(i18n.locales), RuntimeImports.plugin(this.#app.workspace)],
    } satisfies Omit<Bun.BuildConfig, "entrypoints">;
    const serverEnvPlugin = this.#serverEnvPlugin(baseDevEnv.env, branches);
    const backendConfig = {
      ...sharedConfig,
      metafile: true,
      plugins: [
        ...sharedConfig.plugins,
        this.#createExternalSpecifiersPlugin(externalLibs),
        serverEnvPlugin,
        createServerDirnamePlugin(),
      ],
    };
    const buildEnvResult = await this.#buildOrThrow("build-env", {
      ...sharedConfig,
      entrypoints: [this.#resolveServerFile("lifecycle/loadBuildEnv.ts")],
      naming: { entry: BUILD_ENV_MODULE },
    });
    //* Built apart so main.js keeps its own module copies; splitting moves lazy vendor `import()`s out of the boot parse.
    const [mainResult, opsResult, serverResult] = [
      await this.#buildOrThrow("backend", {
        ...backendConfig,
        entrypoints: [backendEntryPoints[0]],
        naming: { entry: MAIN_BUNDLE },
        plugins: [opsApart, ...backendConfig.plugins],
        ...(this.#verify ? { banner: this.#verifyBanner() } : {}),
      }),
      await this.#buildOrThrow("ops", {
        ...backendConfig,
        entrypoints: [this.#resolveServerFile("ops/opsCommand.ts")],
        naming: { entry: OPS_BUNDLE },
      }),
      await this.#buildOrThrow("backend", { ...backendConfig, entrypoints: [backendEntryPoints[1]], splitting: true }),
    ];
    // Nothing spawns the RSC worker without SSR, so an api-only image does not carry it.
    const rscWorkerResult = web.ssr
      ? await this.#buildOrThrow("rsc-worker", {
          ...backendConfig,
          entrypoints: [this.#resolveRscWorkerBuildEntry()],
          conditions: ["react-server"],
          //? The server has checked every model by the time it starts this worker, which leaves the checks out as a page does.
          define: { ...sharedConfig.define, "process.env.AKAN_BUNDLE_COMMAND": JSON.stringify("build") },
        })
      : null;
    const consoleRuntimeResult = await this.#buildOrThrow("console-runtime", {
      ...sharedConfig,
      entrypoints: [this.#resolveServerFile("console.ts")],
      naming: { entry: "console-runtime.[ext]", chunk: "chunk-[hash].[ext]" },
    });
    await Bun.write(
      path.join(this.#app.dist.cwdPath, "main.js"),
      `import "./${BUILD_ENV_MODULE}";\nawait import("./${MAIN_BUNDLE}");\n`,
    );
    await this.#writeConsoleShim();
    const workerResults = await this.#buildWorkers(backendConfig);
    await NativePackageGuard.assert(
      [mainResult, opsResult, serverResult, rscWorkerResult, ...workerResults].map((result) => result?.metafile),
      this.#app,
    );
    const results = [
      buildEnvResult,
      mainResult,
      opsResult,
      serverResult,
      rscWorkerResult,
      consoleRuntimeResult,
      ...workerResults,
    ];
    return {
      entrypoints: backendEntryPoints.length + (rscWorkerResult ? 3 : 2) + workerResults.length,
      outputs: results.reduce((sum, result) => sum + (result?.outputs.length ?? 0), 2),
    };
  }

  //* Never a chunk of server.js: the process that runs a worker loads nothing of the server, nor the server of it.
  async #buildWorkers(backendConfig: Omit<Bun.BuildConfig, "entrypoints">) {
    const results: Bun.BuildOutput[] = [];
    for (const [name, { owner, entry }] of await this.#app.selectWorkers()) {
      if (!(await Bun.file(entry).exists()))
        throw new Error(
          `${owner}: workers.${name} names ${path.relative(this.#app.workspace.workspaceRoot, entry)}, which does not exist.`,
        );
      results.push(
        await this.#buildOrThrow(`worker ${name}`, {
          ...backendConfig,
          outdir: path.join(this.#app.dist.cwdPath, AppWorkerPath.dir),
          entrypoints: [entry],
          naming: { entry: `${name}.[ext]`, chunk: "chunk-[hash].[ext]" },
        }),
      );
    }
    return results;
  }

  async #writeConsoleShim() {
    await Bun.write(
      path.join(this.#app.dist.cwdPath, "console.js"),
      `process.env.AKAN_COMMAND_TYPE = "console";
const { cnst, db, dict, option, server, sig, srv } = await import("./server.js");
const { assertAkanConsoleAllowed, startAkanConsole } = await import("./console-runtime.js");

const run = async () => {
  assertAkanConsoleAllowed();
  await server.start({ listen: false, web: false });
  try {
    await startAkanConsole(server, { globals: { cnst, db, dict, option, sig, srv } });
  } finally {
    await server.stop();
  }
};

void run().catch((error) => {
  console.error(error);
  process.exit(1);
});
`,
    );
  }

  #resolveRscWorkerBuildEntry(): string {
    const { workspaceRoot } = this.#app.workspace;
    return (
      akanjsFileOf(workspaceRoot, "akanjs/server/rsc-worker") ??
      path.join(workspaceRoot, "pkgs/akanjs/server/worker/rscWorker.tsx")
    );
  }

  #resolveServerFile(file: string): string {
    const { workspaceRoot } = this.#app.workspace;
    return akanjsFileOf(workspaceRoot, "akanjs/server", file) ?? path.join(workspaceRoot, "pkgs/akanjs/server", file);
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
      serverEnv: this.#serverEnvPlugin(baseDevEnv.env, branches),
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

  //? Opt-in and outside `dist/`: a metafile is the size of the module graph, and `dist/` is what the image copies.
  async #buildOrThrow(label: string, config: Bun.BuildConfig): Promise<Bun.BuildOutput> {
    const metafileDir = BuildMetafile.dirOf(this.#app.workspace.workspaceRoot, this.#app.cwdPath);
    const result = await Bun.build(metafileDir ? { ...config, metafile: true } : config);
    if (!result.success) throw new AggregateError(result.logs, `[${label}] Bun.build failed`);
    if (metafileDir && result.metafile) {
      const entry = path.parse(String(config.entrypoints[0] ?? label)).name;
      await BuildMetafile.write(metafileDir, entry, result.metafile);
    }
    return result;
  }

  #createExternalSpecifiersPlugin(externalLibs: readonly string[]): BunPlugin {
    const specifiers = new Set([...externalLibs, ...SSR_RENDER_EXTERNALS, ...AKAN_OPTIONAL_BACKEND_EXTERNALS]);
    const escaped = [...specifiers].map((specifier) => specifier.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
    const filter = new RegExp(`^(${escaped.join("|")})(?:/.*)?$`);
    return {
      name: "akan-backend-externalize-specifiers",
      setup(build) {
        build.onResolve({ filter }, (args) => ({ path: args.path, external: true }));
      },
    };
  }

  static formatBytes = FontPruner.formatBytes;
}
