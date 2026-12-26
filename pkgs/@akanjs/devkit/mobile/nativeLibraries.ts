import path from "node:path";
import type { App } from "../command";
import { getMobileTargets } from "./mobileTarget";
import { NativeApi, type NativeBuildApiModule } from "./nativeApi";
import { NativeApp } from "./nativeApp";
import { type NativePluginFolder, NativePluginFolders } from "./nativePluginFolders";

export type NativeLockReport = Awaited<ReturnType<NativeBuildApiModule["lockLibraries"]>>;

export interface NativeLockOptions {
  /** Writes nothing, and says whether the lock is right. */
  check?: boolean;
  /** `false` keeps the libraries' names and versions from osv.dev, as `native.audit: false` does for every run. */
  audit?: boolean;
}

/** The outside libraries of an app's native plugins, pinned for all its targets in `native/native.lock.json`. */
export class NativeLibraries {
  static readonly lockFile = "native/native.lock.json";

  static async #built(app: App, folders?: NativePluginFolder[]) {
    const targets = (await getMobileTargets(app)).filter(
      ({ config: { appId } }) => typeof appId === "string" || appId.android || appId.default,
    );
    return await Promise.all(
      targets.map((target) =>
        new NativeApp(app, target).config({
          platform: "android",
          stageBin: false,
          ...(folders ? { folders } : {}),
        }),
      ),
    );
  }

  static async lock(app: App, { check = false, audit = true }: NativeLockOptions = {}): Promise<NativeLockReport> {
    const [api, built, { native }] = await Promise.all([
      NativeApi.load(app.cwdPath),
      NativeLibraries.#built(app),
      app.getConfig(),
    ]);
    return await api.lockLibraries({
      appDir: app.cwdPath,
      configs: built.map(({ config }) => config),
      check,
      audit: audit && native.audit !== false,
      log: ({ level, message }) => {
        if (level === "warn") app.logger.warn(message);
        else app.logger.info(message);
      },
    });
  }

  /**
   * Whether an Android build of the app would ship the plugin of a lib, were it as given, or leave it out until the
   * app names it; null for an app it has no way into.
   */
  static async shipping(app: App, planned: NativePluginFolder): Promise<"ships" | "unnamed" | null> {
    const [{ hasNativeConfig }, isLocked] = await Promise.all([app.getConfig(), app.exists(NativeLibraries.lockFile)]);
    if (!hasNativeConfig && !isLocked) return null;
    const folders = await NativePluginFolders.of(app, planned);
    if (!folders.includes(planned)) return null;
    const built = await NativeLibraries.#built(app, folders);
    if (!built.length) return null;
    return built.every(({ unnamed }) => unnamed.some(({ dir }) => dir === planned.dir)) ? "unnamed" : "ships";
  }

  /** Whether some plugin the app could ship names a library, or a lock is left from one. */
  static async declaredIn(app: App): Promise<boolean> {
    if (await app.exists(NativeLibraries.lockFile)) return true;
    const [folders, targets] = await Promise.all([NativePluginFolders.of(app), getMobileTargets(app)]);
    if (folders.some(({ android }) => android?.maven?.length)) return true;
    const listed = targets.flatMap(({ config: { plugins = [] } }) =>
      plugins.filter((spec) => /^[./]/.test(spec) || path.isAbsolute(spec)),
    );
    const named = await Promise.all(
      [...new Set(listed)].map(async (spec) => {
        const manifest = Bun.file(path.resolve(app.cwdPath, spec, "native-plugin.json"));
        if (!(await manifest.exists())) return false;
        const { android } = (await manifest.json()) as Pick<NativePluginFolder, "android">;
        return !!android?.maven?.length;
      }),
    );
    return named.includes(true);
  }

  /** Why a build would refuse the lock, without asking any server. */
  static async problem(app: App): Promise<string | null> {
    const [api, built] = await Promise.all([NativeApi.load(app.cwdPath), NativeLibraries.#built(app)]);
    return await api.lockProblem({ appDir: app.cwdPath, configs: built.map(({ config }) => config) });
  }
}
