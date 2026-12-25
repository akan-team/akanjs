import { resolve } from "node:path";
import type { AkanNativeConfig } from "./config.ts";
import { task, type TaskOptions, toAkanNativeError } from "./lib/api-task.ts";
import { lockNativeLibraries, type LockReport } from "./lib/lock-libraries.ts";
import { projectFromConfig } from "./lib/project.ts";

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
