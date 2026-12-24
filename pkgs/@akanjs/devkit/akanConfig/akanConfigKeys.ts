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
  i18n: ["defaultLocale", "locales", "localePrefix"],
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

const editsBetween = (from: string, to: string): number => {
  let row = Array.from({ length: to.length + 1 }, (_, idx) => idx);
  for (const [at, letter] of [...from].entries())
    row = row.reduce<number[]>(
      (next, above, idx) =>
        idx === 0
          ? [at + 1]
          : [
              ...next,
              Math.min(above + 1, (next[idx - 1] ?? 0) + 1, (row[idx - 1] ?? 0) + Number(to[idx - 1] !== letter)),
            ],
      [],
    );
  return row[to.length] ?? 0;
};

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
    const near = AkanConfigKeys.#nearest(stray, known);
    return `${at ? `${at}.` : ""}${stray} in ${owner} is not a setting, so nothing reads it.${near ? ` Did you mean ${near}?` : ""} ${at || "The config"} takes ${known.join(", ")}.`;
  }

  static #nearest(stray: string, known: readonly string[]): string | null {
    const [near] = known
      .map((key) => ({ key, edits: editsBetween(stray.toLowerCase(), key.toLowerCase()) }))
      .filter(({ edits }) => edits <= Math.max(1, Math.floor(stray.length / 3)))
      .sort((a, b) => a.edits - b.edits);
    return near?.key ?? null;
  }
}
