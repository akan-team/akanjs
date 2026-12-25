import type { AkanI18nConfig } from "akanjs/common";
import type { AkanImageConfig } from "akanjs/server";
import type { AkanNativeAppConfig, AkanNativeAppResult, AkanNativeValue, NativePermission } from "./nativeAppConfig";
import type { AppPipelineConfig, WorkspacePipelineConfig } from "./pipelineConfig";

export const archs = ["amd64", "arm64"] as const;
export type Arch = (typeof archs)[number];

/** The object form runs only on the matching `TARGETARCH` leg of a multi-arch build. */
export type DockerRun = string | { [key in Arch]?: string };

export interface DockerImageConfig {
  image: string | { [key in Arch]?: string };
  /** Runs before `bun install`, so a system package a native dependency needs is there for the install. */
  preRuns: DockerRun[];
  /** Runs in the layer of `bun install`, so what a step deletes from `node_modules` never reaches the image. */
  installRuns: DockerRun[];
  /** Runs after `bun install`, before the app files are copied. */
  postRuns: DockerRun[];
  command: string[];
  /**
   * Installs in a stage of the build machine's own architecture, for the target's: `docker buildx build --platform`
   * for another architecture then never runs Bun emulated. A dependency's lifecycle script runs on the build machine.
   */
  crossBuild: boolean;
  /**
   * False when `image` was built with the base step already run (`DOCKER_BASE_RUNS` in `@akanjs/devkit/akanConfig`),
   * so a builder with no layer cache does not repeat `apt-get` on every build.
   */
  baseSetup: boolean;
  /**
   * `ENV` lines laid over the build's own, as the image's defaults. The config is tracked and the image shows them,
   * so never a secret.
   */
  env: Record<string, string>;
}

/** The string form is taken verbatim: nothing is merged into it, not even a lib's `docker` steps. */
export type DockerConfig = string | DockerImageConfig;

/**
 * The app's `docker` with the fields it names replaced and its `env` laid over the app's key by key, written beside
 * the Dockerfile as `Dockerfile.<name>`. `profile` names a server env profile: the build carries
 * `env/env.server.<env>.<profile>.ts` beside the environment's own env file, and the variant's `AKAN_ENV_PROFILE`
 * picks it when the server starts.
 */
export type DockerVariantOption = Partial<DockerImageConfig> & { profile?: string };

export type DockerOption =
  | string
  | (Partial<DockerImageConfig> & {
      /**
       * Whose `externalLibs`, `trustedDependencies` and docker steps the image carries: every lib's of the workspace
       * (`"all"`, the default), or only those of the libs the app uses. Nothing sees a program the app spawns, so check
       * before `"used"` that it runs none another lib installs. It holds for the variants too, which share one
       * `package.json`; a Dockerfile written as a string gets every lib's packages.
       */
      libs?: "all" | "used";
      variants?: Record<string, DockerVariantOption>;
    });

/** Steps the apps of the workspace inherit (`docker.libs`); a lib never picks the base image or the command. */
export interface LibDockerConfig {
  preRuns: DockerRun[];
  installRuns: DockerRun[];
  postRuns: DockerRun[];
}

/** `${process.platform}-${process.arch}` of the computer a desktop app is built on, which is the one it runs on. */
export const binPlatforms = [
  "darwin-arm64",
  "darwin-x64",
  "linux-arm64",
  "linux-x64",
  "win32-arm64",
  "win32-x64",
] as const;
export type BinPlatform = (typeof binPlatforms)[number];

/** Downloaded when the desktop app is built; the file must hash to `sha256`, so plain http is as safe as https. */
export interface AkanBinUrlSource {
  url: string;
  sha256: string;
  /** The executable inside the archive `url` names (.zip, .tar.gz, .tgz, .tar.xz, .tar.bz2, .tar). */
  file?: string;
}

/** A file on the building computer, relative to the `akan.config.ts` that declares it. */
export interface AkanBinPathSource {
  path: string;
  /** The executable inside the archive `path` names. */
  file?: string;
}

export type AkanBinSource = AkanBinUrlSource | AkanBinPathSource;

/**
 * Executables a desktop app carries, by the name its code spawns and then by platform. Their folder comes first on
 * the app's PATH, so the carried server's `spawn("ffmpeg")` runs the carried file; a native plugin finds it in
 * `ctx.binDir`.
 */
export type AkanBinConfig = Record<string, { [platform in BinPlatform]?: AkanBinSource }>;

/**
 * Entry files `akan build` bundles apart from the server, each to `workers/<name>.js`, by the name
 * `AppWorker.spawn(name)` runs as a process of its own. A path is relative to the `akan.config.ts` that declares it.
 */
export type AkanWorkersConfig = Record<string, string>;

export interface AkanRouteDomains {
  main?: string[];
  develop?: string[];
  debug?: string[];
  [branch: string]: string[] | undefined;
}

export interface AkanRouteConfig {
  basePath?: string;
  domains: AkanRouteDomains;
  /** The lib pages this `basePath` mounts in place of the app's `syncPageLibs`: `false` none, an array exactly those libs. */
  syncPageLibs?: string[] | boolean;
}

/** `ssr`: the RSC/SSR renderer with its bundles and RSC worker; `csr`: the SPA shell the native apps ship and `/__csr` serves. */
export interface AkanWebConfig {
  ssr: boolean;
  csr: boolean;
}

/**
 * `false` is an API-only app, `true` (the default) both surfaces; the object form toggles only CSR, because the CSR
 * bundle inlines the stylesheet the SSR build compiles.
 */
export type AkanWebOption = boolean | { csr: boolean };

/** Trims only the build's own copy of `public/`; source trees keep every file. */
export interface AkanAssetsConfig {
  /** Drops fonts no built surface references; an `optimize` font is served subset from `/_akan/fonts`. */
  pruneFonts: boolean;
  /** Globs relative to the owning app's or lib's `public/`, for fonts a scan cannot see (a runtime-built URL). */
  keepFonts: string[];
  /**
   * Files and folders of the owning app's or lib's `public/`, by name or glob, that the web serves and no phone or
   * desktop app carries.
   */
  webOnly: string[];
}

/** A lib speaks for its own `public/` alone; whether to prune at all belongs to the app. */
export type LibAssetsConfig = Pick<AkanAssetsConfig, "keepFonts" | "webOnly">;

export type DatabaseMode = "single" | "multiple" | "cluster";

// Structural, so the devkit scan classes (AppInfo/LibInfo) satisfy it without a dependency.
export interface AkanScanInfo {
  /** Transitive lib dependencies of the app (or direct deps of a lib). */
  getLibs(): string[];
  getDatabaseModules(): string[];
  getServiceModules(): string[];
  getScalarModules(): string[];
}

// Structural, so the devkit executors satisfy it without a dependency; paths are relative to `cwdPath`.
export interface AkanExecutor {
  readonly name: string;
  readonly type: "app" | "lib";
  readonly cwdPath: string;
  getPath(rel: string): string;
  exists(rel: string): Promise<boolean>;
  readFile(rel: string): Promise<string>;
  writeFile(rel: string, content: string, opts?: { overwrite?: boolean; silent?: boolean }): Promise<unknown>;
  mkdir(rel: string): Promise<unknown>;
  removeDir(rel: string): Promise<unknown>;
  cp(src: string, dest: string): Promise<void>;
  readdir(rel: string): Promise<string[]>;
  getFilesAndDirs(rel: string): Promise<{ files: string[]; dirs: string[] }>;
  scan(options?: { refresh?: boolean; write?: boolean }): Promise<AkanScanInfo>;
}

export interface AkanSyncContext {
  readonly appName: string;
  readonly appPath: string;
  readonly executor: AkanExecutor;
  getPath(rel: string): string;
  fileExists(rel: string): Promise<boolean>;
  readFile(rel: string): Promise<string>;
  writeFile(rel: string, content: string, opts?: { overwrite?: boolean }): Promise<void>;
  /** Resolves `env/env.client.ts` and returns its exported `env`, or null when absent/invalid. */
  readEnvClient(): Promise<Record<string, unknown> | null>;
}

/** What a plugin adds to a native app whose target asks for its permission; the native build merges every one. */
export interface AkanPluginNativeConfig {
  permission: NativePermission;
  /** Native runtime plugins, by builtin id (`"camera"`). */
  plugins?: string[];
  /** iOS usage texts by description name (`cameraUsageDescription`); `$(PRODUCT_NAME)` becomes the app name. */
  usageDescriptions?: Record<string, string>;
  infoPlist?: Record<string, AkanNativeValue>;
  entitlements?: Record<string, AkanNativeValue>;
  /** `uses-permission` names, without the `android.permission.` prefix. */
  androidPermissions?: string[];
  /** `uses-feature` names, declared as not required. */
  androidFeatures?: string[];
}

/** Read live by the CLI at build time; it carries functions, so it stays out of the serializable config results. */
export interface AkanPlugin {
  name: string;
  native?: AkanPluginNativeConfig;
  /** Build-time asset generation (e.g. `public/firebase-messaging-sw.js`). */
  syncAssets?: (ctx: AkanSyncContext) => Promise<void>;
}

export interface AkanPreviewSignIn {
  /** The dev server the preview opens its pages on. */
  origin: string;
  /** What `akan preview --as <name>` named, for an app with more than one kind of account. */
  as: string | null;
}

/** Read live by `akan preview`; it carries a function, so it stays out of the serializable config results. */
export interface AkanPreviewConfig {
  /**
   * Signs in the pages a preview opens: the sign-in answer, whose `Set-Cookie` pairs become their cookies, or the
   * cookies by name. Credentials are read from the environment here, never written in this file.
   */
  signIn?: (signIn: AkanPreviewSignIn) => Promise<Response | Record<string, string>>;
  /** One concrete path per `[param]` route, without the locale, for `akan preview --changed` to open. */
  examples?: string[];
}

export interface AkanApiConfig {
  /** Where signal endpoints are mounted. Defaults to `/api`. */
  prefix: string;
  /** Where the websocket upgrade sits under `prefix`. Defaults to `/ws`. */
  websocketPrefix: string;
}

export interface AkanDatabaseConfig {
  /**
   * The build carries each mode's drivers; a deployment picks one with `AKAN_DATABASE_MODE` (required when there are
   * several), and `akan start` runs the first unless the shell names another.
   */
  modes: DatabaseMode[];
}

export interface AppConfigResult {
  docker: DockerConfig;
  database: AkanDatabaseConfig;
  /**
   * Baked into every client bundle, since a prebuilt CSR shell or mobile bundle never asks the server;
   * `new AkanApp({ prefix })` still overrides the server and every server-rendered page.
   */
  api: AkanApiConfig;
  /** Web surfaces built into the app and mounted at boot. Both default to `true`. */
  web: AkanWebConfig;
  routes?: AkanRouteConfig[];
  /**
   * Mounts `libs/<lib>/page` under `page/(libs)/(<lib>)` on sync: `true` every lib dependency with a `page` folder, an
   * array exactly those libs, `false` (the default) nothing, removing what a previous sync created.
   */
  syncPageLibs?: string[] | boolean;
  externalLibs: string[];
  /** Dependencies whose install scripts `bun install --production` runs, in the image and in a desktop app's server. */
  trustedDependencies: string[];
  /** Every desktop build, run and dev session carries these, server or not; the image installs through `docker`. */
  bin: AkanBinConfig;
  /** Code that runs in a process of its own, such as a native addon the server must not load. */
  workers: AkanWorkersConfig;
  barrelImports: string[];
  optimizeImports: string[];
  images: AkanImageConfig;
  i18n: AkanI18nConfig;
  publicEnv: string[];
  native: AkanNativeAppResult;
  secrets: string[];
  assets: AkanAssetsConfig;
}

export interface LibConfigResult {
  externalLibs: string[];
  trustedDependencies: string[];
  /** Carried by the desktop app of every app that depends on this lib; an app's own entry of the same name wins. */
  bin: AkanBinConfig;
  /** Built and spawned by name in every app that depends on this lib; an app's own entry of the same name wins. */
  workers: AkanWorkersConfig;
  /** Image steps every app that mounts this lib inherits, unless that app declares a whole Dockerfile. */
  docker: LibDockerConfig;
  /** Which of this lib's own public fonts every app that mounts it must keep. */
  assets: LibAssetsConfig;
}

export type DeepPartial<T> = {
  [P in keyof T]?: T[P] extends unknown[] ? T[P] : T[P] extends object ? DeepPartial<T[P]> : T[P];
};

export interface AppConfigContext {
  readonly name: string;
  readonly type: "app";
}

export interface LibConfigContext {
  readonly name: string;
  readonly type: "lib";
}

export type * from "./nativeAppConfig";
export * from "./pipelineConfig";

export type AppConfigInput = Omit<DeepPartial<AppConfigResult>, "docker" | "web" | "bin" | "native"> & {
  docker?: DockerOption;
  web?: AkanWebOption;
  bin?: AkanBinConfig;
  native?: AkanNativeAppConfig;
  plugins?: AkanPlugin[];
  pipeline?: AppPipelineConfig;
  preview?: AkanPreviewConfig;
};
export type LibConfigInput = Omit<DeepPartial<LibConfigResult>, "bin"> & {
  bin?: AkanBinConfig;
  plugins?: AkanPlugin[];
};
export interface SubspaceDeclaration {
  /** Short name used on the command line and as the git remote suffix. */
  name: string;
  repo: string;
  /** Apps this subspace serves. Libraries are never listed — they are derived from each app's closure. */
  apps: string[];
  /** The subspace's own `AKAN_WORKSPACE_ID`, not this workspace's: `akan subspace upload-env` and `--subspace` read it. */
  workspaceId?: string;
}

/** The repos this workspace mirrors to, on whichever branch the workspace is on. */
export interface SubspaceConfigInput {
  /** A feature branch is refused: pushing it would copy this workspace's branch namespace into every customer repo. */
  pushableBranches?: string[];
  /** Workspace-root names or `dir/` prefixes kept out of every subspace, on top of the ones that always are. */
  exclude?: string[];
  subspaces: SubspaceDeclaration[];
}

/** The cloud a workspace's CLI talks to when a command names no `--host`: a self-hosted control plane, say. */
export interface WorkspaceCloudConfig {
  /** The cloud's origin, e.g. `https://cloud.example.com`. Default: Akan Cloud. */
  host?: string;
}

/** The workspace root's `akan.config.ts`. It never reaches a subspace, and app or lib settings are refused in it. */
export interface WorkspaceConfig {
  subspace?: SubspaceConfigInput;
  pipeline?: WorkspacePipelineConfig;
  cloud?: WorkspaceCloudConfig;
}

export type AppConfig = AppConfigInput | ((app: AppConfigContext) => AppConfigInput);
export type LibConfig = LibConfigInput | ((lib: LibConfigContext) => LibConfigInput);
/** @internal */
export type AkanConfigFile = object;

export interface FileConventionScanResult {
  constant: { databases: string[]; scalars: string[] };
  dictionary: { databases: string[]; services: string[]; scalars: string[] };
  document: { databases: string[]; scalars: string[] };
  service: { databases: string[]; services: string[] };
  signal: { databases: string[]; services: string[] };
  store: { databases: string[]; services: string[] };
  template: { databases: string[]; services: string[]; scalars: string[] };
  unit: { databases: string[]; services: string[]; scalars: string[] };
  util: { databases: string[]; services: string[]; scalars: string[] };
  view: { databases: string[]; services: string[]; scalars: string[] };
  zone: { databases: string[]; services: string[]; scalars: string[] };
}

/**
 * The live form of `FileConventionScanResult` on `AppInfo.file`/`LibInfo.file` (every reader calls `.has()`); the
 * arrays above are its JSON form, which lists only the kinds each file type can hold.
 */
export interface FileConventionScanSet {
  all: Set<string>;
  databases: Set<string>;
  services: Set<string>;
  scalars: Set<string>;
}
export type FileConventionScanSets = { [key in keyof FileConventionScanResult]: FileConventionScanSet };

/** @internal */
export interface ScanResult {
  name: string;
  type: "app" | "lib";
  repoName: string;
  serveDomain: string;
  files: FileConventionScanResult;
  libDeps: string[];
  pkgDeps: string[];
  dependencies: string[];
  devDependencies: string[];
}

/** @internal */
export interface AppScanResult extends ScanResult {
  akanConfig: AppConfigResult;
  routes: string[];
}

/** @internal */
export interface LibScanResult extends ScanResult {
  akanConfig: LibConfigResult;
}

/** @internal */
export interface PkgScanResult {
  name: string;
  pkgDeps: string[];
  dependencies: string[];
}

/** @internal */
export interface WorkspaceScanResult {
  appNames: string[];
  libNames: string[];
  pkgNames: string[];
  apps: { [key: string]: AppScanResult };
  libs: { [key: string]: LibScanResult };
  pkgs: { [key: string]: PkgScanResult };
}

export interface AppInfo {
  readonly name: string;
  readonly type: "app";
  readonly database: Map<string, Set<string>>;
  readonly service: Map<string, Set<string>>;
  readonly scalar: Map<string, Set<string>>;
  readonly file: FileConventionScanSets;
  /** `script/migration/*.ts` by id, each with its source's sha256. */
  readonly migrations: readonly { id: string; checksum: string }[];
  /** The texts of `lib/__locale/<lang>.json`, by language and dotted key. */
  readonly localeTexts: Readonly<Record<string, Readonly<Record<string, string>>>>;
  /** `i18n.defaultLocale` of the app's config. */
  readonly defaultLocale: string;
  getLibs(): string[];
  getLibInfos(): Map<string, LibInfo>;
  getDatabaseModules(): string[];
  getScalarModules(): string[];
  getServiceModules(): string[];
}

export interface LibInfo {
  readonly name: string;
  readonly type: "lib";
  readonly database: Map<string, Set<string>>;
  readonly service: Map<string, Set<string>>;
  readonly scalar: Map<string, Set<string>>;
  readonly file: FileConventionScanSets;
  getLibs(): string[];
  getLibInfos(): Map<string, LibInfo>;
  getLibInfo(libName: string): LibInfo | undefined;
  getDatabaseModules(): string[];
  getScalarModules(): string[];
  getServiceModules(): string[];
}
