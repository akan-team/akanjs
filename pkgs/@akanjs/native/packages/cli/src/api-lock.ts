import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { errorMessage } from "../../core/src/errors.ts";
import type { AkanNativeConfig } from "./config.ts";
import { task, type TaskOptions, toAkanNativeError } from "./lib/api-task.ts";
import { bundledLibraries } from "./lib/compat.ts";
import { lockNativeLibraries, type LockReport } from "./lib/lock-libraries.ts";
import { loadMavenLock } from "./lib/maven.ts";
import { keyOf } from "./lib/native-lock.ts";
import { type PluginManifest, projectFromConfig } from "./lib/project.ts";

/**
 * Writes `<appDir>/native/native.lock.json`: the Android libraries the plugins of `configs` (one for each target of the
 * app) bring, each file with its SHA-256. With `check`, nothing is written and `state` says whether the file is right.
 *
 * @internal
 */
export function lockLibraries(
  options: Pick<TaskOptions, "appDir" | "resolveFrom" | "log"> & { configs: AkanNativeConfig[]; check?: boolean },
): Promise<LockReport> {
  return task(options, async () => {
    const appDir = resolve(options.appDir);
    try {
      const targets = options.configs.map(
        (config) => projectFromConfig(config, appDir, { resolveFrom: options.resolveFrom }).plugins,
      );
      return await lockNativeLibraries({ appDir, targets, check: options.check });
    } catch (error) {
      throw toAkanNativeError(error, "CONFIG_INVALID");
    }
  });
}

/**
 * What the plugin in `dir` brings that akanjs does not pin for its own plugins: library names and repositories. An app
 * gets a lib's plugin with any of them only by naming it.
 * @internal
 */
export function outsideLibraries(dir: string): string[] {
  const { android } = JSON.parse(readFileSync(join(dir, "native-plugin.json"), "utf8")) as Partial<PluginManifest>;
  if (!android || typeof android !== "object") return [];
  const own = new Set(loadMavenLock().closures.flatMap((closure) => closure.roots.map(keyOf)));
  return [
    ...(android.maven ?? []).filter((library) => !own.has(keyOf(library))),
    ...(android.mavenRepositories ?? []).map(({ url }) => url),
  ];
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
