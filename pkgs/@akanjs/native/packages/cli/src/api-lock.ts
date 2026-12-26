import { resolve } from "node:path";
import { errorMessage } from "../../core/src/errors.ts";
import type { AkanNativeConfig } from "./config.ts";
import { task, type TaskOptions, toAkanNativeError } from "./lib/api-task.ts";
import { bundledLibraries } from "./lib/compat.ts";
import { lockNativeLibraries, type LockReport } from "./lib/lock-libraries.ts";
import { loadMavenLock } from "./lib/maven.ts";
import { rootKey } from "./lib/native-lock.ts";
import { projectFromConfig, resolvePlugins } from "./lib/project.ts";

/**
 * Writes `<appDir>/native/native.lock.json`: the Android libraries the plugins of `configs` (one for each target of the
 * app) bring, each file with its SHA-256. With `check`, nothing is written and `state` says whether the file is right.
 * With `audit`, osv.dev is sent the names and versions of those from the public repositories.
 *
 * @internal
 */
export function lockLibraries(
  options: Pick<TaskOptions, "appDir" | "resolveFrom" | "log"> & {
    configs: AkanNativeConfig[];
    check?: boolean;
    audit?: boolean;
  },
): Promise<LockReport> {
  return task(options, async () => {
    const appDir = resolve(options.appDir);
    try {
      const targets = options.configs.map(
        (config) => projectFromConfig(config, appDir, { resolveFrom: options.resolveFrom }).plugins,
      );
      return await lockNativeLibraries({ appDir, targets, check: options.check, audit: options.audit });
    } catch (error) {
      throw toAkanNativeError(error, "CONFIG_INVALID");
    }
  });
}

/** @internal A plugin's `android`, as far as it asks Maven for libraries. */
export interface PluginLibraries {
  maven?: string[];
  mavenRepositories?: { url: string; groups?: string[] }[];
}

/**
 * For each of `unnamed`, the plugins of libs that an app has not named: the libraries and repositories the Android app
 * would take on with it. None when akanjs's own lock covers it beside what the app ships anyway, which is `plugins` as
 * a config lists them and `shipped`.
 * @internal
 */
export function outsideLibraries(options: {
  appDir: string;
  plugins: string[];
  shipped: PluginLibraries[];
  unnamed: PluginLibraries[];
}): string[][] {
  const sets = loadMavenLock().closures.map(({ roots }) => roots);
  const pinned = new Set(sets.flat());
  const rootsOf = ({ maven }: PluginLibraries) => (Array.isArray(maven) ? maven : []);
  const repositoriesOf = ({ mavenRepositories }: PluginLibraries) =>
    Array.isArray(mavenRepositories) ? mavenRepositories : [];
  const shipped = [...manifestsOf(options.appDir, options.plugins), ...options.shipped];
  const taken = new Set(shipped.flatMap(rootsOf).filter((root) => pinned.has(root)));
  const isCovered = (roots: string[]) =>
    roots.every((root) => taken.has(root)) || sets.some((set) => rootKey(set) === rootKey([...taken, ...roots]));
  const covered = new Set<PluginLibraries>();
  //? A plugin can complete a set that another one starts, in whichever order they come.
  let before: number;
  do {
    before = covered.size;
    for (const plugin of options.unnamed) {
      if (covered.has(plugin) || repositoriesOf(plugin).length || !isCovered(rootsOf(plugin))) continue;
      covered.add(plugin);
      for (const root of rootsOf(plugin)) taken.add(root);
    }
  } while (covered.size > before);
  return options.unnamed.map((plugin) =>
    covered.has(plugin) ? [] : [...rootsOf(plugin), ...repositoriesOf(plugin).map(({ url }) => url)],
  );
}

function manifestsOf(appDir: string, plugins: string[]): PluginLibraries[] {
  try {
    return resolvePlugins(resolve(appDir), plugins).map(({ manifest }) => manifest.android || {});
  } catch {
    //? A plugin that cannot be read stops the build by itself, with its own message.
    return [];
  }
}

/** @internal Why a build of `configs` would refuse the app's lock; null when it fits. Asks no server. */
export function lockProblem(
  options: Pick<TaskOptions, "appDir" | "resolveFrom" | "log"> & { configs: AkanNativeConfig[] },
): Promise<string | null> {
  return task(options, async () => {
    const appDir = resolve(options.appDir);
    try {
      for (const config of options.configs)
        bundledLibraries(projectFromConfig(config, appDir, { resolveFrom: options.resolveFrom }), "android");
      return null;
    } catch (error) {
      return errorMessage(error);
    }
  });
}
