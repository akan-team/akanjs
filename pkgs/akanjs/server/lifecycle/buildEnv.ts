import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { FetchCap } from "./fetchCap";

//? `akan build` writes it beside main.js: the env the image's Dockerfile sets, for a host that runs the build without it.
/** @internal */
export const BUILD_ENV_FILE = "akan.env.json";
//? Imported by main.js ahead of the bundle: React, left outside it, reads NODE_ENV as it loads, before a bundled line.
/** @internal */
export const BUILD_ENV_MODULE = "akan.env.js";

/** @internal */
export const applyBuildEnv = (
  dir: string = path.dirname(Bun.main),
  env: NodeJS.ProcessEnv = process.env,
  restartWith: (cap: string) => void = FetchCap.restartWith,
): void => {
  const file = path.join(dir, BUILD_ENV_FILE);
  if (!existsSync(file)) return;
  const { [FetchCap.key]: cap, ...defaults } = JSON.parse(readFileSync(file, "utf8")) as Record<string, string>;
  if (cap && env[FetchCap.key] === undefined) restartWith(cap);
  for (const [key, value] of Object.entries(defaults)) env[key] ??= value;
};
