import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { AkanPlugin, AkanPreviewConfig } from "akanjs";
import { DatabaseModes, normalizeRoutePrefix } from "akanjs/base";
import { type AkanI18nConfig, resolveAkanI18nConfig, trimSlashes } from "akanjs/common";
import type { AkanImageConfig } from "akanjs/server/buildContract";
import { FetchCap } from "akanjs/server/lifecycle/fetchCap";
import type { App, Lib } from "../command";
import { akanjsFileOf } from "../workspace/akanjsFile";
import { DevEnv } from "../workspace/devEnv";
import type { BaseDevEnv, PackageJson } from "../workspace/types";
import { AkanBin } from "./akanBin";
import { AkanConfigKeys } from "./akanConfigKeys";
import { AkanPreview } from "./akanPreview";
import { AkanWorkers, type LibWorkers } from "./akanWorkers";
import { DesktopServerConfig } from "./desktopServerConfig";
import { dockerfileOf } from "./dockerImage";
import { AppImageParts, type ImageParts, imagePartsOf, type LibImageParts, mergeLibImageParts } from "./imageParts";
import { NativeFileSettings } from "./nativeFileSettings";
import { nativeKeys } from "./nativeKeys";
import type {
  AkanApiConfig,
  AkanAssetsConfig,
  AkanBinConfig,
  AkanDatabaseConfig,
  AkanNativeAppConfig,
  AkanNativeAppResult,
  AkanNativeDeepLinks,
  AkanNativeSettings,
  AkanNativeTarget,
  AkanNativeUpdatesConfig,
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

const DEFAULT_BARREL_IMPORTS = ["akanjs/webkit", "akanjs/common", "akanjs/ui", "akanjs/server", "akanjs/client/native"];
const DEFAULT_OPTIMIZE_IMPORTS = [
  "lucide-react date-fns lodash-es ramda antd react-bootstrap ahooks @ant-design/icons @headlessui/react",
  "@headlessui-float/react @heroicons/react/20/solid @heroicons/react/24/solid @heroicons/react/24/outline",
  "@visx/visx @tremor/react rxjs @mui/material @mui/icons-material recharts react-use @material-ui/core",
  "@material-ui/icons @tabler/icons-react mui-core react-icons/*",
].flatMap((line) => line.split(" "));
const WORKSPACE_BARREL_FACETS = ["ui", "webkit", "common", "client", "server"] as const;
const SSR_RUNTIME_PACKAGES = ["react", "react-dom", "react-server-dom-webpack"] as const;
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

const normalizeIndexPath = (indexPath: string | undefined): string | undefined => {
  const normalized = indexPath?.trim();
  if (!normalized) return undefined;
  const path = `/${normalized.replace(/^\/+|\/+$/g, "")}`;
  return path === "/" ? "/" : path;
};

const normalizeStringList = (values: string[] | undefined) => {
  const normalized = values?.map((value) => value.trim()).filter(Boolean) ?? [];
  return normalized.length > 0 ? [...new Set(normalized)] : undefined;
};

// A reverse-DNS / Android package segment: lowercase alphanumerics, never empty, never starting with a digit.
const sanitizeAppIdSegment = (value: string): string => {
  const cleaned = value.toLowerCase().replace(/[^a-z0-9]+/g, "");
  if (!cleaned) return "app";
  return /^[a-z]/.test(cleaned) ? cleaned : `app${cleaned}`;
};

// The repo name is the org segment: a bare `com.<appName>.app` is routinely already claimed on Apple's portal.
export const deriveDefaultAppId = (orgName: string, appName: string): string =>
  `com.${sanitizeAppIdSegment(orgName)}.${sanitizeAppIdSegment(appName)}`;

const normalizeDeepLinkDomain = (domain: string) => {
  const normalized = domain.trim();
  if (!normalized) return "";
  try {
    const url = new URL(normalized.includes("://") ? normalized : `https://${normalized}`);
    return url.host.toLowerCase();
  } catch {
    return normalized
      .replace(/^https?:\/\//, "")
      .replace(/\/+$/g, "")
      .toLowerCase();
  }
};

const normalizeDeepLinks = (deepLinks: AkanNativeDeepLinks | undefined): AkanNativeDeepLinks | undefined => {
  const schemes = normalizeStringList(deepLinks?.schemes);
  const domains = normalizeStringList(deepLinks?.domains?.map(normalizeDeepLinkDomain));
  if (!schemes && !domains) return undefined;
  return { ...(schemes ? { schemes } : {}), ...(domains ? { domains } : {}) };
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
  domains = new Set<string>();
  subRoutes = new Map<string, Set<string>>();
  basePaths = new Set<string>();
  /** Live-only: `ImageLibs` takes the image's parts from it. */
  imageParts: AppImageParts;
  branches = new Set<string>(["debug", "develop", "main"]);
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
    this.#applyRoutes(this.routes);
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
    this.i18n = resolveAkanI18nConfig(config?.i18n);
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
    this.native = this.#resolveNativeConfig(config.native);
    this.web = this.#resolveWebConfig(config.web);
    this.dockerfile = this.#makeDockerfile();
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
  #resolveNativeConfig(native: AkanNativeAppConfig | undefined): AkanNativeAppResult {
    const configPath = `apps/${this.app.name}/akan.config.ts`;
    const { targets: rawTargets, audit, ...root } = native ?? {};
    AkanAppConfig.#assertNativeKeys(root, "native", configPath);
    NativeFileSettings.assert(root, "native", configPath);
    const appName = root.appName ?? this.app.name;
    const appId = root.appId ?? deriveDefaultAppId(this.baseDevEnv.repoName, this.app.name);
    const version = root.version ?? "0.0.1";
    const buildNum = root.buildNum ?? 1;
    const named = rawTargets !== undefined && Object.keys(rawTargets).length > 0;
    const entries: [string, AkanNativeSettings][] = named
      ? Object.entries(rawTargets)
      : [[this.basePaths.has(this.app.name) ? this.app.name : "default", {}]];
    const targets = Object.fromEntries(
      entries.map(([name, own]) => {
        const where = named ? `native.targets.${name}` : "native";
        AkanAppConfig.#assertNativeKeys(own ?? {}, where, configPath);
        const merged = AkanAppConfig.#overlay(root, own ?? {});
        const fallbackBasePath = !named && this.basePaths.has(name) ? name : undefined;
        const basePath = (merged.basePath ?? fallbackBasePath)?.replace(/^\/+|\/+$/g, "") || undefined;
        if (basePath && !this.basePaths.has(basePath))
          throw new Error(`Native target '${name}' uses unknown basePath '${basePath}' in ${configPath}`);
        const { updates } = merged;
        if (updates && (!updates.url || !(updates.publicKey || updates.publicKeys?.length)))
          throw new Error(
            `${where}.updates in ${configPath} has no url or publicKeys${named ? "; give them in native.updates or the target's own" : ""}.`,
          );
        //? NativeConfig prefers publicKeys to publicKey, so a target's own key beside the section's list would be lost.
        if (updates?.publicKey !== undefined && updates.publicKeys !== undefined)
          throw new Error(
            `${where}.updates in ${configPath} has both publicKey and publicKeys${named ? ", native.updates merged in: give one, in native.updates' own form when overriding its keys" : ": give one"}.`,
          );
        if (merged.incoming && !merged.incoming.page?.startsWith("/"))
          throw new Error(
            `${where}.incoming in ${configPath} has no page: name the route that shows what arrived, such as "/incoming".`,
          );
        if (merged.incoming && !merged.incoming.share && !merged.incoming.documents)
          throw new Error(`${where}.incoming in ${configPath} takes nothing: set share, documents or both.`);
        NativeFileSettings.assert(own ?? {}, where, configPath);
        const {
          basePath: _basePath,
          indexPath: rawIndexPath,
          deepLinks: rawDeepLinks,
          updates: _updates,
          ...rest
        } = merged;
        const indexPath = normalizeIndexPath(rawIndexPath);
        const deepLinks = normalizeDeepLinks(rawDeepLinks);
        const { teamId: rawTeamId, ...iosRest } = AkanAppConfig.#platformIndexPath(merged.ios ?? {});
        const teamId = rawTeamId?.trim();
        const { sha256CertFingerprints: rawFingerprints, ...androidRest } = AkanAppConfig.#platformIndexPath(
          merged.android ?? {},
        );
        const fingerprints = normalizeStringList(rawFingerprints);
        const target: AkanNativeTarget = {
          ...rest,
          name,
          ...(basePath ? { basePath } : {}),
          ...(indexPath ? { indexPath } : {}),
          ...(deepLinks ? { deepLinks } : {}),
          ...(merged.ios ? { ios: { ...iosRest, ...(teamId ? { teamId } : {}) } } : {}),
          ...(merged.android
            ? { android: { ...androidRest, ...(fingerprints ? { sha256CertFingerprints: fingerprints } : {}) } }
            : {}),
          ...(merged.desktop
            ? {
                desktop: DesktopServerConfig.resolve(
                  AkanAppConfig.#platformIndexPath(merged.desktop),
                  `${where}.desktop.server`,
                  configPath,
                ),
              }
            : {}),
          appName: merged.appName ?? this.app.name,
          appId: merged.appId ?? appId,
          version: merged.version ?? version,
          buildNum: merged.buildNum ?? buildNum,
          ...(updates ? { updates: updates as AkanNativeUpdatesConfig } : {}),
        };
        return [name, target];
      }),
    );
    return {
      appName,
      appId,
      ...(root.fileName ? { fileName: root.fileName } : {}),
      version,
      buildNum,
      ...(audit === undefined ? {} : { audit }),
      targets,
    };
  }
  static #platformIndexPath<T extends { indexPath?: string }>(section: T): T {
    const { indexPath: rawIndexPath, ...rest } = section;
    const indexPath = normalizeIndexPath(rawIndexPath);
    return { ...rest, ...(indexPath ? { indexPath } : {}) } as T;
  }
  /** `own` over `base`: plain objects merge key by key, and any other value, a list included, replaces. */
  static #overlay(base: AkanNativeSettings, own: AkanNativeSettings): AkanNativeSettings {
    const merge = (kept: unknown, value: unknown, top: boolean, key: string): unknown => {
      if (!AkanAppConfig.#isPlainObject(kept) || !AkanAppConfig.#isPlainObject(value)) return value;
      //? An icon or splash given as an object is one value: its image and color go together.
      if (top && (key === "icon" || key === "splash" || key === "backgroundColor")) return value;
      const out: Record<string, unknown> = { ...kept };
      for (const [inner, next] of Object.entries(value))
        if (next !== undefined) out[inner] = merge(out[inner], next, false, inner);
      return out;
    };
    const out: Record<string, unknown> = { ...base };
    for (const [key, value] of Object.entries(own))
      if (value !== undefined) out[key] = merge(out[key], value, true, key);
    return out as AkanNativeSettings;
  }
  static #isPlainObject(value: unknown): value is Record<string, unknown> {
    return typeof value === "object" && value !== null && !Array.isArray(value);
  }
  //* Settings that moved when `mobile` became `native` are named with where they went, instead of "unknown".
  static readonly #movedKeys: Readonly<Record<string, string>> = {
    native: "the platform sections and plugins sit directly in the native section: ios, android, desktop, plugins",
    assets: "icon and splash sit directly in the native section",
    files:
      "ios.files (keyed by the path in the app bundle) or android.files (keyed res/<type>/<file> or assets/<path>)",
    push: "android.push",
    privacy: "ios.privacy",
    "deepLinks.ios": "ios.teamId",
    "deepLinks.android": "android.sha256CertFingerprints",
  };
  static #assertNativeKeys(section: object, where: string, configPath: string) {
    const check = (value: unknown, known: readonly string[], at: string, kind: string) => {
      if (!AkanAppConfig.#isPlainObject(value)) return;
      for (const key of Object.keys(value)) {
        if (known.includes(key)) continue;
        const moved = AkanAppConfig.#movedKeys[kind === "native" ? key : `${kind}.${key}`];
        throw new Error(
          moved
            ? `${at}.${key} in ${configPath} has moved: ${moved}.`
            : `${at}.${key} in ${configPath} is not a native setting. Known: ${known.join(", ")}.`,
        );
      }
    };
    check(section, nativeKeys.native, where, "native");
    const settings = section as AkanNativeSettings;
    check(settings.ios, nativeKeys.ios, `${where}.ios`, "ios");
    check(settings.android, nativeKeys.android, `${where}.android`, "android");
    check(settings.desktop, nativeKeys.desktop, `${where}.desktop`, "desktop");
    check(settings.desktop?.server, nativeKeys.desktopServer, `${where}.desktop.server`, "desktopServer");
    check(settings.desktop?.dmg, nativeKeys.dmg, `${where}.desktop.dmg`, "dmg");
    check(settings.desktop?.msix, nativeKeys.msix, `${where}.desktop.msix`, "msix");
    check(settings.desktop?.externalView, nativeKeys.externalView, `${where}.desktop.externalView`, "externalView");
    check(settings.deepLinks, nativeKeys.deepLinks, `${where}.deepLinks`, "deepLinks");
    check(settings.widgets, nativeKeys.widgets, `${where}.widgets`, "widgets");
    check(settings.incoming, nativeKeys.incoming, `${where}.incoming`, "incoming");
    check(settings.incoming?.share, nativeKeys.incomingShare, `${where}.incoming.share`, "incomingShare");
    settings.incoming?.documents?.forEach?.((document, i) => {
      check(document, nativeKeys.incomingDocument, `${where}.incoming.documents[${i}]`, "incomingDocument");
    });
    settings.shortcuts?.forEach?.((shortcut, i) => {
      check(shortcut, nativeKeys.shortcut, `${where}.shortcuts[${i}]`, "shortcut");
      check(shortcut?.icon, nativeKeys.shortcutIcon, `${where}.shortcuts[${i}].icon`, "shortcutIcon");
    });
    check(settings.serverUrl, nativeKeys.serverUrl, `${where}.serverUrl`, "serverUrl");
    check(
      settings.allowedServerOrigins,
      nativeKeys.allowedServerOrigins,
      `${where}.allowedServerOrigins`,
      "allowedServerOrigins",
    );
  }
  #applyRoutes(routes: AkanRouteConfig[]) {
    const routePageLibs = new Map<string, string[] | boolean>();
    for (const route of routes) {
      const basePath = route.basePath ? trimSlashes(route.basePath) : null;
      if (basePath !== null) this.basePaths.add(basePath);
      if (route.syncPageLibs !== undefined) {
        if (basePath === null)
          throw new Error(
            `A route in apps/${this.app.name}/akan.config.ts sets syncPageLibs without a basePath: only a basePath has lib pages of its own, so set the app's syncPageLibs.`,
          );
        const earlier = routePageLibs.get(basePath);
        if (earlier !== undefined && JSON.stringify(earlier) !== JSON.stringify(route.syncPageLibs))
          throw new Error(
            `Two routes in apps/${this.app.name}/akan.config.ts share basePath "${basePath}" and set different syncPageLibs: a basePath mounts one set of lib pages, so set it on one of them.`,
          );
        routePageLibs.set(basePath, route.syncPageLibs);
      }
      const domains = basePath !== null ? this.subRoutes.getOrInsert(basePath, new Set()) : this.domains;
      for (const branch of Object.keys(route.domains)) this.branches.add(branch);
      for (const domain of Object.values(route.domains).flat())
        if (domain) domains.add(domain.toLowerCase().replace(/:\d+$/, ""));
    }
    const appName = this.app.name.toLowerCase();
    const serveDomain = this.baseDevEnv.serveDomain.toLowerCase();
    if (this.subRoutes.size === 0)
      this.branches.forEach((branch) => void this.domains.add(`${appName}-${branch}.${serveDomain}`));
    else
      Array.from(this.subRoutes.entries()).forEach(([basePath, domains]) => {
        this.branches.forEach((domain) => void domains.add(`${basePath}-${domain}.${serveDomain}`));
      });
  }
  /** What the built server runs with in its image; a desktop app's carried server starts from the same values. */
  getProductionEnv(environment: string = this.baseDevEnv.env): Record<string, string> {
    return {
      PORT: "8282",
      NODE_ENV: "production",
      AKAN_PUBLIC_REPO_NAME: this.baseDevEnv.repoName,
      AKAN_PUBLIC_SERVE_DOMAIN: this.baseDevEnv.serveDomain,
      AKAN_PUBLIC_APP_NAME: this.app.name,
      AKAN_PUBLIC_ENV: environment,
      ...(this.basePaths.size ? { AKAN_PUBLIC_BASE_PATHS: [...this.basePaths].join(",") } : {}),
      AKAN_PUBLIC_DEFAULT_LOCALE: this.i18n.defaultLocale,
      AKAN_PUBLIC_LOCALES: this.i18n.locales.join(","),
      ...(this.i18n.localePrefix === "as-needed" ? { AKAN_PUBLIC_LOCALE_PREFIX: this.i18n.localePrefix } : {}),
      AKAN_PUBLIC_API_PREFIX: this.api.prefix,
      AKAN_PUBLIC_WS_PREFIX: this.api.websocketPrefix,
      AKAN_PUBLIC_OPERATION_MODE: "cloud",
      AKAN_DATABASE_MODES: this.database.modes.join(","),
      // File logging is off: a container's writable layer is ephemeral and stdout is the collection path.
      AKAN_LOG_TO_FILE: "0",
      // The web env matches what was built (a deployment can only narrow it).
      ...(this.web.ssr ? {} : { AKAN_SSR: "false" }),
      ...(this.web.csr ? {} : { AKAN_CSR: "false" }),
      [FetchCap.key]: String(FetchCap.most),
    };
  }
  //? An image runs where the build cannot see, and AKAN_PUBLIC_ENV=local turns off its rate limits and boot checks there.
  static readonly localImageGuard = [
    "ARG AKAN_ALLOW_LOCAL_IMAGE",
    `RUN if [ "$AKAN_ALLOW_LOCAL_IMAGE" != "1" ]; then echo "This build ran with AKAN_PUBLIC_ENV=local, so the server runs without endpoint rate limits and on local defaults for Redis and the database mode. Build for the environment it deploys to with akan build --env, or pass --build-arg AKAN_ALLOW_LOCAL_IMAGE=1." >&2; exit 1; fi`,
  ].join("\n");
  dockerfileFor(
    environment: string,
    options: { lockfile?: boolean; env?: Record<string, string>; variant?: string; parts?: ImageParts } = {},
  ): string {
    return this.#makeDockerfile(environment, options.lockfile ?? true, options.env, options.variant, options.parts);
  }
  #makeDockerfile(
    environment?: string,
    lockfile = true,
    env = this.getProductionEnv(environment),
    variant?: string,
    parts: ImageParts = this,
  ): string {
    if (typeof parts.docker === "string") return parts.docker;
    const docker = variant === undefined ? parts.docker : parts.dockerVariants[variant];
    if (!docker)
      throw new Error(`[docker] apps/${this.app.name}/akan.config.ts declares no docker variant "${variant}"`);
    const isLocal = (environment ?? this.baseDevEnv.env) === "local";
    return dockerfileOf(docker, { env, lockfile, guard: isLocal ? AkanAppConfig.localImageGuard : undefined });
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
  #resolveProductionDependencyVersion(lib: string) {
    const rootVersion = this.rootPackageJson.dependencies?.[lib] ?? this.rootPackageJson.devDependencies?.[lib];
    if (rootVersion) return rootVersion;
    // The framework's own (peer)dependencies resolve plugin runtime packages without a hardcoded list.
    const akanPackageJson = getInstalledAkanjs(this.baseDevEnv);
    const version = akanPackageJson.dependencies?.[lib] ?? akanPackageJson.peerDependencies?.[lib];
    if (!version) throw new Error(`Dependency ${lib} not found in package.json`);
    //? Of several majors the first is what Akan.js itself is tested with, and `||` would split the printed command.
    return version.split("||")[0].trim();
  }
  #getProductionRuntimePackages({ externalLibs }: ImageParts) {
    return [
      ...externalLibs,
      ...SSR_RUNTIME_PACKAGES,
      ...this.database.modes.flatMap((mode) => this.getDatabaseModeRuntimePackages(mode)),
    ];
  }
  getDatabaseModeRuntimePackages(databaseMode: DatabaseMode) {
    return [...DatabaseModes.drivers[databaseMode]];
  }
  getMissingDatabaseModeDependencySpecs(databaseMode: DatabaseMode) {
    const rootDependencies = {
      ...this.rootPackageJson.dependencies,
      ...this.rootPackageJson.devDependencies,
    };
    return this.getDatabaseModeRuntimePackages(databaseMode)
      .filter((lib) => !rootDependencies[lib])
      .map((lib) => `${lib}@${this.#resolveProductionDependencyVersion(lib)}`);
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
    return getInstalledAkanjs(this.baseDevEnv).version;
  }
  static get akanVersion() {
    return getAkanPackageJson().version;
  }
  //? The image installs from the registry alone: a pin to a path or a workspace package resolves nowhere there.
  static #registryPins(pins: Record<string, string> | undefined) {
    if (!pins) return undefined;
    const kept = Object.entries(pins).filter(([, spec]) => !/^(?:file:|link:|workspace:|portal:|[./~])/.test(spec));
    return kept.length ? Object.fromEntries(kept) : undefined;
  }
  getProductionPackageJson(data: Partial<PackageJson> = {}, parts: ImageParts = this): PackageJson {
    const overrides = AkanAppConfig.#registryPins(this.rootPackageJson.overrides);
    const resolutions = AkanAppConfig.#registryPins(this.rootPackageJson.resolutions);
    return {
      name: this.app.name,
      description: this.app.name,
      version: "1.0.0",
      main: "./main.js",
      dependencies: Object.fromEntries(
        [...new Set(this.#getProductionRuntimePackages(parts))].map((lib) => [
          lib,
          this.#resolveProductionDependencyVersion(lib),
        ]),
      ),
      ...(parts.trustedDependencies.length ? { trustedDependencies: parts.trustedDependencies } : {}),
      ...(overrides ? { overrides } : {}),
      ...(resolutions ? { resolutions } : {}),
      ...data,
    };
  }
}

let akanPackageJson: PackageJson | null = null;

function getInstalledAkanjs({ workspaceRoot = process.cwd() }: BaseDevEnv): PackageJson {
  const file = akanjsFileOf(workspaceRoot, "akanjs/package.json");
  return file ? (JSON.parse(fs.readFileSync(file, "utf8")) as PackageJson) : getAkanPackageJson();
}

function getAkanPackageJson() {
  if (akanPackageJson) return akanPackageJson;
  const sourceDir = path.dirname(fileURLToPath(import.meta.url));
  const packageJsonPaths = [
    path.join(sourceDir, "../../../akanjs/package.json"),
    path.join(process.cwd(), "pkgs/akanjs/package.json"),
    path.join(path.dirname(Bun.main), "node_modules/akanjs/package.json"),
  ];
  try {
    packageJsonPaths.unshift(Bun.resolveSync("akanjs/package.json", sourceDir));
  } catch {
    // Monorepo source execution usually resolves Akan packages through tsconfig paths, not node_modules.
  }
  for (const packageJsonPath of packageJsonPaths) {
    try {
      akanPackageJson = JSON.parse(fs.readFileSync(packageJsonPath, "utf8")) as PackageJson;
      return akanPackageJson;
    } catch {
      // Try the next known layout: source package first, bundled CLI package second.
    }
  }
  akanPackageJson = {
    name: "akanjs",
    version: "0.0.0",
    description: "akanjs",
    dependencies: {},
  };
  return akanPackageJson;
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
