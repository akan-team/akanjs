import path from "node:path";
import { lowerlize } from "akanjs/common";
import type { App, Sys } from "../command";
import { AppExecutor } from "../executors";
import { CliError } from "../util/cliError";
import { getMobileTargets } from "./mobileTarget";
import { NativeApi, type NativeBuildApiModule } from "./nativeApi";
import { NativeApp } from "./nativeApp";
import { nativeLibraryNeed, type NativeLibraryOptions, type PlatformEntry } from "./nativeLibraryNeed";
import { NativePluginFolders } from "./nativePluginFolders";

export type NativeLockReport = Awaited<ReturnType<NativeBuildApiModule["lockLibraries"]>>;

interface PluginManifest {
  id: string;
  methods: string[];
  android?: PlatformEntry | "web" | null;
  ios?: PlatformEntry | "web" | null;
  [key: string]: unknown;
}

export interface NativeLockOptions {
  /** Writes nothing; the report says whether the lock is right. */
  check?: boolean;
  /** Takes an iOS framework that somebody else signed than the locked one. */
  acceptSigner?: boolean;
}

export interface DeclaredNativeLibrary {
  /** From the workspace root. */
  folder: string;
  /** What of the plugin was made for it, in that folder; nothing when its code was there. */
  created: string[];
  undo: () => Promise<void>;
}

/** The outside libraries of an app's native plugins, pinned for all its targets in `native/native.lock.json`. */
export class NativeLibraries {
  static readonly lockFile = "native/native.lock.json";
  static readonly #pluginId = /^[a-z][a-z0-9-]{0,62}$/;

  static async #configs(app: App) {
    const targets = (await getMobileTargets(app)).filter(
      ({ config: { appId } }) => typeof appId === "string" || appId.android || appId.default,
    );
    const built = await Promise.all(
      targets.map((target) => new NativeApp(app, target).config({ platform: "android", stageBin: false })),
    );
    return built.map(({ config }) => config);
  }

  static async lock(app: App, options: NativeLockOptions = {}): Promise<NativeLockReport> {
    const [api, configs] = await Promise.all([NativeApi.load(app.cwdPath), NativeLibraries.#configs(app)]);
    return await api.lockLibraries({ appDir: app.cwdPath, configs, ...options });
  }

  /** Whether some plugin the app could ship names a library, or a lock is left from one. */
  static async declaredIn(app: App): Promise<boolean> {
    if (await app.exists(NativeLibraries.lockFile)) return true;
    const [folders, targets] = await Promise.all([NativePluginFolders.of(app), getMobileTargets(app)]);
    const listed = targets.flatMap(({ config: { plugins = [] } }) =>
      plugins
        .filter((spec) => /^[./]/.test(spec) || path.isAbsolute(spec))
        .map((spec) => path.resolve(app.cwdPath, spec)),
    );
    const dirs = [...new Set([...folders.map(({ dir }) => dir), ...listed])];
    const named = await Promise.all(
      dirs.map(async (dir) => {
        const { android, ios } = (await NativeLibraries.#manifest(dir)) ?? {};
        return [android, ios].some(
          (entry) =>
            entry &&
            entry !== "web" &&
            (entry.maven?.length || entry.swiftPackages?.length || entry.xcframeworks?.length),
        );
      }),
    );
    return named.includes(true);
  }

  /** Why a build would refuse the lock, without asking any server. */
  static async problem(app: App): Promise<string | null> {
    const [api, configs] = await Promise.all([NativeApi.load(app.cwdPath), NativeLibraries.#configs(app)]);
    return await api.lockProblem({ appDir: app.cwdPath, configs });
  }

  static async #manifest(dir: string) {
    const file = Bun.file(path.join(dir, "native-plugin.json"));
    return (await file.exists()) ? ((await file.json()) as PluginManifest) : null;
  }

  static async declare(sys: Sys, options: NativeLibraryOptions): Promise<DeclaredNativeLibrary> {
    const { library, plugin } = options;
    const { platform, into } = nativeLibraryNeed(options);
    if (!NativeLibraries.#pluginId.test(plugin))
      throw new CliError("usage", `"${plugin}" is not a plugin id: small letters, digits and "-", a letter first.`);
    const folder = `native/${plugin}`;
    const file = `${folder}/native-plugin.json`;
    const where = `${sys.type}s/${sys.name}/${folder}`;
    const before = (await sys.exists(file)) ? await sys.readFile(file) : null;
    if (before === null && (await sys.exists(folder)))
      throw new CliError("failed", `${where} has no native-plugin.json.`);
    const manifest = (
      before === null ? { id: plugin, apiVersion: 1, methods: ["start"] } : JSON.parse(before)
    ) as PluginManifest;
    const names = NativeLibraries.#namesOf(sys, plugin);
    const code = `${folder}/${platform}`;
    const own = manifest[platform];
    const written = own && own !== "web" ? own : null;
    if (!written && (await sys.exists(code)))
      throw new CliError("failed", `${where}/${platform} has files that native-plugin.json does not name.`);
    const entry = await into(written ?? NativeLibraries.#newEntry(platform, names), async (url) => {
      const { binaryHash } = await NativeApi.load(sys.cwdPath);
      return await binaryHash(url);
    }).catch((error: unknown) => {
      throw new CliError("failed", `${library}: ${error instanceof Error ? error.message : String(error)}`);
    });
    if (before === null)
      await sys._applyTemplate({ basePath: `${folder}/src`, template: "nativePlugin/src", dict: names });
    if (!written) await sys._applyTemplate({ basePath: code, template: `nativePlugin/${platform}`, dict: names });
    await sys.writeFile(file, { ...manifest, [platform]: entry });
    return {
      folder: where,
      created: [...(before === null ? ["src/index.ts"] : []), ...(written ? [] : [platform])],
      undo: async () => {
        if (before === null) await sys.removeDir(folder);
        else {
          await sys.writeFile(file, before);
          if (!written) await sys.removeDir(code);
        }
      },
    };
  }

  static #namesOf(sys: Sys, id: string) {
    const Plugin = id.replace(/(?:^|-)([a-z0-9])/g, (_, letter: string) => letter.toUpperCase()).replaceAll("-", "");
    const segment = (name: string) => name.toLowerCase().replace(/[^a-z0-9]/g, "");
    return { id, Plugin, plugin: lowerlize(Plugin), package: `com.${segment(sys.name)}.${segment(id)}` };
  }

  static #newEntry(
    platform: "android" | "ios",
    { Plugin, package: packageName }: Record<"Plugin" | "package", string>,
  ) {
    const className = `${Plugin}Plugin`;
    return platform === "android"
      ? { sources: ["android/*.kt"], class: `${packageName}.${className}` }
      : { sources: ["ios/*.swift"], class: className };
  }

  /** The apps of the workspace that use `lib`, and whether each names its plugin in a target. */
  static async appsOf(lib: Sys, plugin: string): Promise<{ app: App; names: boolean }[]> {
    const apps = (await lib.workspace.getApps()).map((name) => AppExecutor.from(lib.workspace, name));
    const users = await Promise.all(
      apps.map(async (app) => {
        const scanInfo = app.getScanInfo({ allowEmpty: true }) ?? (await app.scan({ write: false }));
        if (!scanInfo.getLibs().includes(lib.name)) return [];
        const targets = await getMobileTargets(app);
        return [{ app, names: targets.some(({ config: { plugins = [] } }) => plugins.includes(plugin)) }];
      }),
    );
    return users.flat();
  }
}
