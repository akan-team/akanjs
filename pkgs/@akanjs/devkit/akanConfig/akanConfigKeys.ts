import { nearestName } from "../util/nearestName";

export const appConfigKeys = {
  app: [
    "docker",
    "database",
    "api",
    "web",
    "routes",
    "syncPageLibs",
    "externalLibs",
    "trustedDependencies",
    "bin",
    "workers",
    "barrelImports",
    "optimizeImports",
    "images",
    "i18n",
    "publicEnv",
    "native",
    "secrets",
    "assets",
    "plugins",
    "pipeline",
    "preview",
  ],
  api: ["prefix", "websocketPrefix"],
  assets: ["pruneFonts", "keepFonts", "webOnly"],
  database: ["modes"],
  docker: [
    "libs",
    "image",
    "preRuns",
    "installRuns",
    "postRuns",
    "command",
    "crossBuild",
    "baseSetup",
    "env",
    "variants",
    "profile",
  ],
  i18n: ["defaultLocale", "locales", "localePrefix", "timeZone"],
  images: [
    "deviceSizes",
    "imageSizes",
    "formats",
    "qualities",
    "minimumCacheTTL",
    "remotePatterns",
    "localPatterns",
    "dangerouslyAllowSVG",
    "maximumRedirects",
    "fetchTimeoutMs",
    "maxRemoteBytes",
    "maxConcurrency",
    "maxCacheBytes",
    "maxQueue",
    "maxInputPixels",
    "dangerouslyAllowLocalIP",
  ],
  routes: ["basePath", "domains", "syncPageLibs"],
  web: ["csr"],
} as const;

export const libConfigKeys = {
  lib: ["externalLibs", "trustedDependencies", "bin", "workers", "docker", "assets", "plugins"],
  docker: ["preRuns", "installRuns", "postRuns"],
  assets: ["keepFonts", "webOnly"],
} as const;

const isPlainObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/** Names a setting nothing reads: it keeps its default, and no command says so. */
export class AkanConfigKeys {
  static problemInApp(config: object, owner: string): string | null {
    const { docker, routes, web, ...sections } = config as Record<string, unknown>;
    const problem = (value: unknown, at: string, known: readonly string[]) =>
      AkanConfigKeys.#problemIn(value, at, known, owner);
    //? Said on its own: the object form has no such key, and an app read as serving no pages would go on serving them.
    if (isPlainObject(web) && web.ssr === false)
      return `web.ssr in ${owner} is not a setting: \`web: false\` builds an app without pages, and \`web: { csr: false }\` leaves out the CSR bundle alone.`;
    const variants = isPlainObject(docker) && isPlainObject(docker.variants) ? Object.entries(docker.variants) : [];
    return (
      problem(config, "", appConfigKeys.app) ??
      problem(web, "web", [...appConfigKeys.web, "ssr"]) ??
      problem(
        docker,
        "docker",
        appConfigKeys.docker.filter((key) => key !== "profile"),
      ) ??
      variants
        .map(([name, variant]) =>
          problem(
            variant,
            `docker.variants.${name}`,
            appConfigKeys.docker.filter((key) => key !== "variants" && key !== "libs"),
          ),
        )
        .find(Boolean) ??
      (Array.isArray(routes) ? routes : [])
        .map((route, idx) => problem(route, `routes[${idx}]`, appConfigKeys.routes))
        .find(Boolean) ??
      (["api", "assets", "database", "i18n", "images"] as const)
        .map((section) => problem(sections[section], section, appConfigKeys[section]))
        .find(Boolean) ??
      null
    );
  }

  /** A name in `publicEnv` that reaches no browser build, which takes the variables with the public prefix alone. */
  static unreadPublicEnv(names: readonly string[], owner: string): string | null {
    const unread = names.filter((name) => !name.startsWith("AKAN_PUBLIC_"));
    if (!unread.length) return null;
    return `publicEnv in ${owner} names ${unread.join(", ")}, which no browser build carries: only a variable named AKAN_PUBLIC_… reaches the browser. Give it such a name if the browser may read it, and take it out of publicEnv.`;
  }

  static problemInLib(config: object, owner: string): string | null {
    const { docker, assets } = config as Record<string, unknown>;
    return (
      AkanConfigKeys.#problemIn(config, "", libConfigKeys.lib, owner) ??
      AkanConfigKeys.#problemIn(docker, "docker", libConfigKeys.docker, owner) ??
      AkanConfigKeys.#problemIn(assets, "assets", libConfigKeys.assets, owner)
    );
  }

  static #problemIn(value: unknown, at: string, known: readonly string[], owner: string): string | null {
    if (!isPlainObject(value)) return null;
    const stray = Object.keys(value).find((key) => value[key] !== undefined && !known.includes(key));
    if (stray === undefined) return null;
    const near = nearestName(stray, known);
    return `${at ? `${at}.` : ""}${stray} in ${owner} is not a setting, so nothing reads it.${near ? ` Did you mean ${near}?` : ""} ${at || "The config"} takes ${known.join(", ")}.`;
  }
}
