import { DatabaseModes } from "akanjs/base";
import type { AkanI18nConfig } from "akanjs/common";
import { FetchCap } from "akanjs/server/lifecycle/fetchCap";
import type { BaseDevEnv, PackageJson } from "../workspace/types";
import { dockerfileOf } from "./dockerImage";
import type { ImageParts } from "./imageParts";
import { InstalledAkanjs } from "./installedAkanjs";
import type { AkanApiConfig, AkanDatabaseConfig, AkanWebConfig, DatabaseMode } from "./types";

const SSR_RUNTIME_PACKAGES = ["react", "react-dom", "react-server-dom-webpack"] as const;

export interface ImageSource extends ImageParts {
  app: { name: string };
  rootPackageJson: PackageJson;
  baseDevEnv: BaseDevEnv;
  basePaths: ReadonlySet<string>;
  i18n: AkanI18nConfig;
  api: AkanApiConfig;
  database: AkanDatabaseConfig;
  web: AkanWebConfig;
}

export interface DockerfileOptions {
  lockfile?: boolean;
  env?: Record<string, string>;
  variant?: string;
  parts?: ImageParts;
}

export class ProductionImage {
  //? An image runs where the build cannot see, and AKAN_PUBLIC_ENV=local turns off its rate limits and boot checks there.
  static readonly localGuard = [
    "ARG AKAN_ALLOW_LOCAL_IMAGE",
    `RUN if [ "$AKAN_ALLOW_LOCAL_IMAGE" != "1" ]; then echo "This build ran with AKAN_PUBLIC_ENV=local, so the server runs without endpoint rate limits and on local defaults for Redis and the database mode. Build for the environment it deploys to with akan build --env, or pass --build-arg AKAN_ALLOW_LOCAL_IMAGE=1." >&2; exit 1; fi`,
  ].join("\n");

  readonly #source: ImageSource;

  constructor(source: ImageSource) {
    this.#source = source;
  }

  /** What the built server runs with in its image; a desktop app's carried server starts from the same values. */
  env(environment: string = this.#source.baseDevEnv.env): Record<string, string> {
    return {
      PORT: "8282",
      NODE_ENV: "production",
      AKAN_PUBLIC_REPO_NAME: this.#source.baseDevEnv.repoName,
      AKAN_PUBLIC_SERVE_DOMAIN: this.#source.baseDevEnv.serveDomain,
      AKAN_PUBLIC_APP_NAME: this.#source.app.name,
      AKAN_PUBLIC_ENV: environment,
      ...(this.#source.basePaths.size ? { AKAN_PUBLIC_BASE_PATHS: [...this.#source.basePaths].join(",") } : {}),
      AKAN_PUBLIC_DEFAULT_LOCALE: this.#source.i18n.defaultLocale,
      AKAN_PUBLIC_LOCALES: this.#source.i18n.locales.join(","),
      ...(this.#source.i18n.localePrefix === "as-needed"
        ? { AKAN_PUBLIC_LOCALE_PREFIX: this.#source.i18n.localePrefix }
        : {}),
      ...(this.#source.i18n.timeZone ? { AKAN_PUBLIC_TIME_ZONE: this.#source.i18n.timeZone } : {}),
      AKAN_PUBLIC_API_PREFIX: this.#source.api.prefix,
      AKAN_PUBLIC_WS_PREFIX: this.#source.api.websocketPrefix,
      AKAN_PUBLIC_OPERATION_MODE: "cloud",
      AKAN_DATABASE_MODES: this.#source.database.modes.join(","),
      // File logging is off: a container's writable layer is ephemeral and stdout is the collection path.
      AKAN_LOG_TO_FILE: "0",
      // The web env matches what was built (a deployment can only narrow it).
      ...(this.#source.web.ssr ? {} : { AKAN_SSR: "false" }),
      ...(this.#source.web.csr ? {} : { AKAN_CSR: "false" }),
      [FetchCap.key]: String(FetchCap.most),
    };
  }

  dockerfile(
    environment?: string,
    { lockfile = true, env = this.env(environment), variant, parts = this.#source }: DockerfileOptions = {},
  ): string {
    if (typeof parts.docker === "string") return parts.docker;
    const docker = variant === undefined ? parts.docker : parts.dockerVariants[variant];
    if (!docker)
      throw new Error(`[docker] apps/${this.#source.app.name}/akan.config.ts declares no docker variant "${variant}"`);
    const isLocal = (environment ?? this.#source.baseDevEnv.env) === "local";
    const guard = isLocal ? ProductionImage.localGuard : undefined;
    return dockerfileOf(docker, { env, lockfile, guard, timeZone: this.#source.i18n.timeZone });
  }

  packageJson(data: Partial<PackageJson> = {}, parts: ImageParts = this.#source): PackageJson {
    const overrides = ProductionImage.#registryPins(this.#source.rootPackageJson.overrides);
    const resolutions = ProductionImage.#registryPins(this.#source.rootPackageJson.resolutions);
    return {
      name: this.#source.app.name,
      description: this.#source.app.name,
      version: "1.0.0",
      main: "./main.js",
      dependencies: Object.fromEntries(
        [...new Set(this.#runtimePackages(parts))].map((lib) => [lib, this.#versionOf(lib)]),
      ),
      ...(parts.trustedDependencies.length ? { trustedDependencies: parts.trustedDependencies } : {}),
      ...(overrides ? { overrides } : {}),
      ...(resolutions ? { resolutions } : {}),
      ...data,
    };
  }

  drivers(databaseMode: DatabaseMode) {
    return [...DatabaseModes.drivers[databaseMode]];
  }

  missingDriverSpecs(databaseMode: DatabaseMode) {
    const rootDependencies = {
      ...this.#source.rootPackageJson.dependencies,
      ...this.#source.rootPackageJson.devDependencies,
    };
    return this.drivers(databaseMode)
      .filter((lib) => !rootDependencies[lib])
      .map((lib) => `${lib}@${this.#versionOf(lib)}`);
  }

  #runtimePackages({ externalLibs }: ImageParts) {
    return [
      ...externalLibs,
      ...SSR_RUNTIME_PACKAGES,
      ...this.#source.database.modes.flatMap((mode) => this.drivers(mode)),
    ];
  }

  #versionOf(lib: string) {
    const rootVersion =
      this.#source.rootPackageJson.dependencies?.[lib] ?? this.#source.rootPackageJson.devDependencies?.[lib];
    if (rootVersion) return rootVersion;
    // The framework's own (peer)dependencies resolve plugin runtime packages without a hardcoded list.
    const akanPackageJson = InstalledAkanjs.of(this.#source.baseDevEnv);
    const version = akanPackageJson.dependencies?.[lib] ?? akanPackageJson.peerDependencies?.[lib];
    if (!version) throw new Error(`Dependency ${lib} not found in package.json`);
    //? Of several majors the first is what Akan.js itself is tested with, and `||` would split the printed command.
    return version.split("||")[0].trim();
  }

  //? The image installs from the registry alone: a pin to a path or a workspace package resolves nowhere there.
  static #registryPins(pins: Record<string, string> | undefined) {
    if (!pins) return undefined;
    const kept = Object.entries(pins).filter(([, spec]) => !/^(?:file:|link:|workspace:|portal:|[./~])/.test(spec));
    return kept.length ? Object.fromEntries(kept) : undefined;
  }
}
