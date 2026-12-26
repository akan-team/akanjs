import path from "node:path";
import type { AkanPlugin, AkanPreviewConfig } from "akanjs";
import { DatabaseModes, normalizeRoutePrefix } from "akanjs/base";
import { type AkanI18nConfig, resolveAkanI18nConfig } from "akanjs/common";
import type { AkanImageConfig } from "akanjs/server/buildContract";
import type { App, Lib } from "../command";
import { DevEnv } from "../workspace/devEnv";
import type { BaseDevEnv, PackageJson } from "../workspace/types";
import { AkanBin } from "./akanBin";
import { AkanConfigKeys } from "./akanConfigKeys";
import { AkanPreview } from "./akanPreview";
import { AkanWorkers, type LibWorkers } from "./akanWorkers";
import { AppRoutes } from "./appRoutes";
import { AppTimeZone } from "./appTimeZone";
import { AppImageParts, type ImageParts, imagePartsOf, type LibImageParts, mergeLibImageParts } from "./imageParts";
import { InstalledAkanjs } from "./installedAkanjs";
import { NativeConfigResolver } from "./nativeConfigResolver";
import { type DockerfileOptions, ProductionImage } from "./productionImage";
import type {
  AkanApiConfig,
  AkanAssetsConfig,
  AkanBinConfig,
  AkanDatabaseConfig,
  AkanNativeAppConfig,
  AkanNativeAppResult,
  AkanRouteConfig,
  AkanWebConfig,
  AkanWebOption,
  AkanWorkersConfig,
  AppConfigResult,
  DatabaseMode,
  DeepPartial,
  DockerConfig,
  DockerImageConfig,
  DockerOption,
  LibAssetsConfig,
  LibConfigResult,
  LibDockerConfig,
} from "./types";

export { deriveDefaultAppId } from "./nativeConfigResolver";

const DEFAULT_BARREL_IMPORTS = ["akanjs/webkit", "akanjs/common", "akanjs/ui", "akanjs/server", "akanjs/client/native"];
const DEFAULT_OPTIMIZE_IMPORTS = [
  "lucide-react date-fns lodash-es ramda antd react-bootstrap ahooks @ant-design/icons @headlessui/react",
  "@headlessui-float/react @heroicons/react/20/solid @heroicons/react/24/solid @heroicons/react/24/outline",
  "@visx/visx @tremor/react rxjs @mui/material @mui/icons-material recharts react-use @material-ui/core",
  "@material-ui/icons @tabler/icons-react mui-core react-icons/*",
].flatMap((line) => line.split(" "));
const WORKSPACE_BARREL_FACETS = ["ui", "webkit", "common", "client", "server"] as const;
const DEFAULT_AKAN_IMAGE_CONFIG: AkanImageConfig = {
  deviceSizes: [640, 750, 828, 1080, 1200, 1920, 2048, 3840],
  imageSizes: [32, 48, 64, 96, 128, 256, 384],
  formats: ["image/webp"],
  qualities: [75],
  minimumCacheTTL: 14400,
  remotePatterns: [],
  localPatterns: [{ pathname: "/**" }],
  dangerouslyAllowSVG: false,
  maximumRedirects: 3,
  fetchTimeoutMs: 7000,
  maxRemoteBytes: 25 * 1024 * 1024,
  maxConcurrency: 0,
};

type AppConfigDeclaration = Omit<DeepPartial<AppConfigResult>, "docker" | "web" | "bin" | "native"> & {
  docker?: DockerOption;
  web?: AkanWebOption;
  bin?: AkanBinConfig;
  native?: AkanNativeAppConfig;
};

type LibConfigDeclaration = Omit<DeepPartial<LibConfigResult>, "bin"> & { bin?: AkanBinConfig };

export interface LibContributions {
  externalLibs: string[];
  trustedDependencies?: string[];
  /** Per lib, since an app carries only the entries of the libs it depends on. */
  bin?: { lib: string; bin: AkanBinConfig }[];
  workers?: LibWorkers[];
  docker: LibDockerConfig;
  /** The three above by lib, so the image can leave out those of a lib the app does not use. */
  byLib?: LibImageParts[];
  /** Both rewritten to the app's own `public/`, where `akan sync` mounts each lib's assets. */
  keepFonts?: string[];
  webOnly?: string[];
}

const emptyLibContributions = (): LibContributions => ({
  externalLibs: [],
  trustedDependencies: [],
  bin: [],
  workers: [],
  docker: { preRuns: [], installRuns: [], postRuns: [] },
  keepFonts: [],
  webOnly: [],
});

const normalizePackageNames = (names: unknown, owner: string): string[] => {
  if (names === undefined) return [];
  if (!Array.isArray(names) || names.some((name) => typeof name !== "string" || !name.trim()))
    throw new Error(`${owner}: trustedDependencies lists package names`);
  return [...new Set(names.map((name: string) => name.trim()))];
};

const normalizePublicGlobs = (globs: string[] | undefined) => [
  ...new Set((globs ?? []).map((glob) => glob.trim().split("/").filter(Boolean).join("/")).filter(Boolean)),
];

class LibConfigRefusal extends Error {}

export class AkanAppConfig implements AppConfigResult {
  app: App;
  rootPackageJson: PackageJson;
  docker: DockerConfig;
  /** The Dockerfile `akan build` writes: the declared string verbatim, or one assembled from the parts. */
  dockerfile: string;
  /** Each is the app's `docker` with the variant's fields replaced; a lib's steps reach every one. */
  dockerVariants: Record<string, DockerImageConfig>;
  database: AkanDatabaseConfig;
  web: AkanWebConfig;
  externalLibs: string[];
  trustedDependencies: string[];
  /** The app's own entries; the libs' are in `libBins`. */
  bin: AkanBinConfig;
  libBins: { lib: string; bin: AkanBinConfig }[];
  /** The app's own entries; `App.selectWorkers` adds those of the libs it depends on. */
  workers: AkanWorkersConfig;
  barrelImports: string[];
  optimizeImports: string[];
  images: AkanImageConfig;
  i18n: AkanI18nConfig;
  api: AkanApiConfig;
  publicEnv: string[];
  native: AkanNativeAppResult;
  /** True only when the app's akan.config.ts declares a `native` section (vs. the synthesized default target). */
  hasNativeConfig: boolean;
  secrets: string[];
  assets: AkanAssetsConfig;
  /** Raw setting, resolved against the app's lib deps at sync time. */
  syncPageLibs: string[] | boolean;
  baseDevEnv: BaseDevEnv;
  libs: string[];
  /** Live-only: plugins declared in this app's `akan.config.ts` (never serialized). */
  plugins: AkanPlugin[];
  /** Live-only: `akan preview` reads it from this app's `akan.config.ts` (never serialized). */
  preview: AkanPreviewConfig = {};
  routes: AkanRouteConfig[];
  domains: Set<string>;
  subRoutes: Map<string, Set<string>>;
  basePaths: Set<string>;
  /** Live-only: `ImageLibs` takes the image's parts from it. */
  imageParts: AppImageParts;
  branches: Set<string>;
  readonly #image = new ProductionImage(this);
  constructor(
    app: App,
    libs: string[],
    rootPackageJson: PackageJson,
    config: AppConfigDeclaration,
    baseDevEnv: BaseDevEnv,
    plugins: AkanPlugin[] = [],
    libContributions: LibContributions = emptyLibContributions(),
  ) {
    this.app = app;
    this.rootPackageJson = rootPackageJson;
    this.libs = libs;
    this.baseDevEnv = baseDevEnv;
    this.plugins = plugins;
    this.routes = config?.routes ?? [];
    const routes = new AppRoutes(this.routes, { app: app.name, serveDomain: baseDevEnv.serveDomain });
    this.domains = routes.domains;
    this.subRoutes = routes.subRoutes;
    this.basePaths = routes.basePaths;
    this.branches = routes.branches;
    this.database = AkanAppConfig.#database(app, config);
    const owner = `apps/${app.name}/akan.config.ts`;
    const own = {
      externalLibs: config?.externalLibs ?? [],
      trustedDependencies: normalizePackageNames(config?.trustedDependencies, owner),
      docker: config?.docker,
    };
    this.imageParts = new AppImageParts(own, libContributions.byLib ?? []);
    const { externalLibs, trustedDependencies, docker, dockerVariants } = imagePartsOf(own, libContributions);
    this.externalLibs = externalLibs;
    this.trustedDependencies = trustedDependencies;
    this.docker = docker;
    this.dockerVariants = dockerVariants;
    this.bin = AkanBin.parse(config?.bin, owner, app.cwdPath);
    this.libBins = libContributions.bin ?? [];
    this.workers = AkanWorkers.parse(config?.workers, owner, app.cwdPath);
    //? The dependency scan reads this config, so every workspace lib's entry is published; a start, test or build names the mounted ones.
    AkanWorkers.publish(
      AkanWorkers.select({ owner, workers: this.workers }, libContributions.workers ?? [], libs, { strict: false }),
    );
    this.barrelImports = [
      ...DEFAULT_BARREL_IMPORTS,
      ...WORKSPACE_BARREL_FACETS.map((facet) => `@apps/${app.name}/${facet}`),
      ...libs.flatMap((lib) => WORKSPACE_BARREL_FACETS.map((facet) => `@libs/${lib}/${facet}`)),
      ...(config?.barrelImports ?? []),
    ];
    this.optimizeImports = [...new Set([...DEFAULT_OPTIMIZE_IMPORTS, ...(config?.optimizeImports ?? [])])];
    this.images = mergeImageConfig(config?.images as Partial<AkanImageConfig> | undefined);
    this.i18n = AppTimeZone.added(resolveAkanI18nConfig(config?.i18n), config?.i18n?.timeZone, owner);
    this.api = {
      prefix: normalizeRoutePrefix(config?.api?.prefix) ?? "/api",
      websocketPrefix: normalizeRoutePrefix(config?.api?.websocketPrefix) ?? "/ws",
    };
    this.publicEnv = (config?.publicEnv as string[] | undefined) ?? ([] as string[]);
    this.secrets = (config?.secrets as string[] | undefined) ?? ([] as string[]);
    this.assets = {
      pruneFonts: config?.assets?.pruneFonts ?? true,
      keepFonts: [
        ...normalizePublicGlobs(config?.assets?.keepFonts as string[] | undefined),
        ...(libContributions.keepFonts ?? []),
      ],
      webOnly: [
        ...normalizePublicGlobs(config?.assets?.webOnly as string[] | undefined),
        ...(libContributions.webOnly ?? []),
      ],
    };
    this.syncPageLibs = (config?.syncPageLibs as string[] | boolean | undefined) ?? false;
    if ((config as { mobile?: unknown }).mobile !== undefined)
      throw new Error(
        `apps/${this.app.name}/akan.config.ts declares \`mobile\`, which is now \`native\`: the platform settings sit in native.ios, native.android and native.desktop, and a target overrides them under native.targets.<name>.`,
      );
    const stray = AkanConfigKeys.problemInApp(config, owner);
    if (stray) throw new Error(stray);
    this.hasNativeConfig = Boolean(config.native);
    this.native = new NativeConfigResolver({
      app: app.name,
      repoName: baseDevEnv.repoName,
      basePaths: this.basePaths,
    }).resolve(config.native);
    this.web = this.#resolveWebConfig(config.web);
    this.dockerfile = this.#image.dockerfile();
  }
  #resolveWebConfig(web: AkanWebOption | undefined): AkanWebConfig {
    const resolved = typeof web === "object" ? { ssr: true, csr: web.csr } : { ssr: web ?? true, csr: web ?? true };
    // `akan build-ios` / `build-android` copy `dist/apps/<app>/csr/<target>.html` into the native project.
    if (!resolved.csr && this.hasNativeConfig)
      throw new Error(
        `apps/${this.app.name}/akan.config.ts turns the CSR bundle off but declares a native section; the native apps ship that bundle. Drop the native section or leave CSR on.`,
      );
    return resolved;
  }
  /** What the built server runs with in its image; a desktop app's carried server starts from the same values. */
  getProductionEnv(environment?: string): Record<string, string> {
    return this.#image.env(environment);
  }
  static readonly localImageGuard = ProductionImage.localGuard;
  dockerfileFor(environment: string, options: DockerfileOptions = {}): string {
    return this.#image.dockerfile(environment, options);
  }
  static #importGeneration = 0;
  // Bun caches dynamic imports by path; a fresh query string re-evaluates the config module (its imports stay cached).
  static async importConfigModule<T = unknown>(
    cwdPath: string,
    { bustImportCache = false }: { bustImportCache?: boolean } = {},
  ): Promise<T> {
    const configPath = `${cwdPath}/akan.config.ts`;
    const importPath = bustImportCache
      ? `${configPath}?akanConfigGeneration=${++AkanAppConfig.#importGeneration}`
      : configPath;
    return (await import(importPath).then((mod: { default: T }) => mod.default)) as T;
  }

  static async from(app: App, { bustImportCache = false }: { bustImportCache?: boolean } = {}) {
    const [configImp, baseDevEnv, libs, rootPackageJson] = await Promise.all([
      AkanAppConfig.importConfigModule(app.cwdPath, { bustImportCache }),
      DevEnv.read(path.join(app.workspace.workspaceRoot, ".env")),
      app.workspace.getLibs(),
      app.workspace.getPackageJson(),
    ]);
    const resolved = typeof configImp === "function" ? configImp(app) : configImp;
    //* `pipeline` is read by `akan pipeline` alone, from the module itself: off the instance, it never reaches akan.app.json.
    const {
      plugins,
      pipeline: _pipeline,
      preview,
      ...config
    } = (resolved ?? {}) as AppConfigDeclaration & {
      plugins?: AkanPlugin[];
      pipeline?: unknown;
      preview?: unknown;
    };
    if ("subspace" in config)
      throw new Error(
        `apps/${app.name}/akan.config.ts declares \`subspace\`, a workspace setting: it belongs in the workspace root akan.config.ts.`,
      );
    const libContributions = await AkanAppConfig.#collectLibContributions(app, libs, bustImportCache);
    const appConfig = new AkanAppConfig(
      app,
      libs,
      rootPackageJson,
      config,
      baseDevEnv,
      plugins ?? [],
      libContributions,
    );
    appConfig.preview = AkanPreview.parse(preview, `apps/${app.name}/akan.config.ts`);
    return appConfig;
  }
  //* Every workspace lib is read, not just this app's lib deps: narrowing the set needs the dependency
  //* scan, and the incremental page rebundle re-reads this config on every file change. `ImageLibs` narrows the image.
  static async #collectLibContributions(app: App, libs: string[], bustImportCache: boolean): Promise<LibContributions> {
    //? Imported on use: sysExecutor.ts imports this file, so a static import would load a SysExecutor subclass first.
    const { LibExecutor } = await import("../executors/libExecutor");
    const libConfigs = await Promise.all(
      libs.map(async (libName) =>
        AkanLibConfig.from(LibExecutor.from(app, libName), { bustImportCache }).catch((error: unknown) => {
          //? Skipping a refused lib config would build the image without its docker steps, and the build would pass.
          if (error instanceof LibConfigRefusal) throw error;
          app.logger.warn(`Skipped libs/${libName}/akan.config.ts contributions: ${String(error)}`);
          return null;
        }),
      ),
    );
    const byLib = libConfigs.flatMap((libConfig) => {
      if (!libConfig) return [];
      const { externalLibs, trustedDependencies, docker } = libConfig;
      return [{ lib: libConfig.lib.name, externalLibs, trustedDependencies, docker }];
    });
    return {
      ...mergeLibImageParts(byLib),
      byLib,
      bin: libConfigs.flatMap((libConfig) =>
        libConfig && Object.keys(libConfig.bin).length ? [{ lib: libConfig.lib.name, bin: libConfig.bin }] : [],
      ),
      workers: libConfigs.flatMap((libConfig) =>
        libConfig && Object.keys(libConfig.workers).length
          ? [{ lib: libConfig.lib.name, workers: libConfig.workers }]
          : [],
      ),
      //* A lib writes the glob against its own `public/`; `akan sync` mounts that at `public/libs/<lib>`.
      keepFonts: libConfigs.flatMap((libConfig) =>
        (libConfig?.assets.keepFonts ?? []).map((glob) => `libs/${libConfig?.lib.name}/${glob}`),
      ),
      webOnly: libConfigs.flatMap((libConfig) =>
        (libConfig?.assets.webOnly ?? []).map((glob) => `libs/${libConfig?.lib.name}/${glob}`),
      ),
    };
  }
  getDatabaseModeRuntimePackages(databaseMode: DatabaseMode) {
    return this.#image.drivers(databaseMode);
  }
  getMissingDatabaseModeDependencySpecs(databaseMode: DatabaseMode) {
    return this.#image.missingDriverSpecs(databaseMode);
  }
  /** The mode a CLI command runs this app in: the shell's `AKAN_DATABASE_MODE` if the app declares it, else the first. */
  resolveDatabaseMode() {
    return DatabaseModes.resolve({
      requested: process.env.AKAN_DATABASE_MODE,
      declared: this.database.modes.join(","),
      local: true,
    });
  }
  static #database(app: App, config: AppConfigDeclaration): AkanDatabaseConfig {
    const declared = config?.database?.modes?.filter((mode): mode is DatabaseMode => !!mode);
    const modes = declared?.length ? declared : ["single"];
    return { modes: DatabaseModes.parseList(modes.join(","), `database.modes in apps/${app.name}/akan.config.ts`) };
  }
  //? What a build bundles, where the static one below is the akanjs beside this CLI.
  get akanVersion() {
    return InstalledAkanjs.of(this.baseDevEnv).version;
  }
  static get akanVersion() {
    return InstalledAkanjs.besideCli().version;
  }
  getProductionPackageJson(data: Partial<PackageJson> = {}, parts: ImageParts = this): PackageJson {
    return this.#image.packageJson(data, parts);
  }
}

function mergeImageConfig(config: Partial<AkanImageConfig> = {}): AkanImageConfig {
  return {
    ...DEFAULT_AKAN_IMAGE_CONFIG,
    ...config,
    deviceSizes: config.deviceSizes ?? DEFAULT_AKAN_IMAGE_CONFIG.deviceSizes,
    imageSizes: config.imageSizes ?? DEFAULT_AKAN_IMAGE_CONFIG.imageSizes,
    formats: config.formats ?? DEFAULT_AKAN_IMAGE_CONFIG.formats,
    qualities: config.qualities ?? DEFAULT_AKAN_IMAGE_CONFIG.qualities,
    remotePatterns: config.remotePatterns ?? DEFAULT_AKAN_IMAGE_CONFIG.remotePatterns,
    localPatterns: config.localPatterns ?? DEFAULT_AKAN_IMAGE_CONFIG.localPatterns,
  };
}

export class AkanLibConfig implements LibConfigResult {
  lib: Lib;
  externalLibs: string[];
  trustedDependencies: string[];
  bin: AkanBinConfig;
  workers: AkanWorkersConfig;
  docker: LibDockerConfig;
  assets: LibAssetsConfig;
  /** Live-only: plugins declared in this lib's `akan.config.ts` (never serialized). */
  plugins: AkanPlugin[];
  constructor(lib: Lib, config: LibConfigDeclaration, plugins: AkanPlugin[] = []) {
    this.lib = lib;
    this.externalLibs = config?.externalLibs ?? [];
    const owner = `libs/${lib.name}/akan.config.ts`;
    this.trustedDependencies = normalizePackageNames(config?.trustedDependencies, owner);
    this.bin = AkanBin.parse(config?.bin, owner, lib.cwdPath);
    this.workers = AkanWorkers.parse(config?.workers, owner, lib.cwdPath);
    this.docker = {
      preRuns: config?.docker?.preRuns ?? [],
      installRuns: config?.docker?.installRuns ?? [],
      postRuns: config?.docker?.postRuns ?? [],
    };
    this.assets = {
      keepFonts: normalizePublicGlobs(config?.assets?.keepFonts as string[] | undefined),
      webOnly: normalizePublicGlobs(config?.assets?.webOnly as string[] | undefined),
    };
    this.plugins = plugins;
  }
  static async from(lib: Lib, { bustImportCache = false }: { bustImportCache?: boolean } = {}) {
    const configImp = await AkanAppConfig.importConfigModule(lib.cwdPath, { bustImportCache });
    const resolved = typeof configImp === "function" ? configImp(lib) : configImp;
    const { plugins, ...config } = (resolved ?? {}) as LibConfigDeclaration & { plugins?: AkanPlugin[] };
    if ("pipeline" in config)
      throw new LibConfigRefusal(
        `libs/${lib.name}/akan.config.ts declares \`pipeline\`, which a lib does not take: pipelines belong to apps and the workspace root, and a lib's build-time work goes in an akan build plugin.`,
      );
    if ("subspace" in config)
      throw new LibConfigRefusal(
        `libs/${lib.name}/akan.config.ts declares \`subspace\`, a workspace setting: it belongs in the workspace root akan.config.ts.`,
      );
    const stray = AkanConfigKeys.problemInLib(config, `libs/${lib.name}/akan.config.ts`);
    if (stray) throw new LibConfigRefusal(stray);
    return new AkanLibConfig(lib, config, plugins ?? []);
  }
}
