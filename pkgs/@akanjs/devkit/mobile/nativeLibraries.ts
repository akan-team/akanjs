import path from "node:path";
import { lowerlize } from "akanjs/common";
import type { App, Sys } from "../command";
import { AppExecutor } from "../executors";
import { CliError } from "../util/cliError";
import { getMobileTargets } from "./mobileTarget";
import { NativeApi, type NativeBuildApiModule } from "./nativeApi";
import { NativeApp } from "./nativeApp";
import { NativePluginFolders } from "./nativePluginFolders";

export type NativeLockReport = Awaited<ReturnType<NativeBuildApiModule["lockLibraries"]>>;

export interface NativeLibraryOptions {
  /** `group:artifact:version`, one exact version. */
  library: string;
  /** The plugin that calls it, `native/<plugin>/`; made when it is not there. */
  plugin: string;
  /** Where the library's group comes from when neither Google's repository nor Maven Central has it. */
  repository?: string;
}

interface PluginManifest {
  id: string;
  methods: string[];
  android?: {
    maven?: string[];
    mavenRepositories?: { url: string; groups: string[] }[];
    [key: string]: unknown;
  } | null;
  [key: string]: unknown;
}

export interface DeclaredNativeLibrary {
  /** From the workspace root. */
  folder: string;
  created: boolean;
  undo: () => Promise<void>;
}

/** The outside libraries of an app's native plugins, pinned for all its targets in `native/native.lock.json`. */
export class NativeLibraries {
  static readonly lockFile = "native/native.lock.json";
  static readonly #coordinate = /^([A-Za-z0-9_.-]+):([A-Za-z0-9_.-]+):[A-Za-z0-9_.+-]+$/;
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

  static async lock(app: App, { check = false }: { check?: boolean } = {}): Promise<NativeLockReport> {
    const [api, configs] = await Promise.all([NativeApi.load(app.cwdPath), NativeLibraries.#configs(app)]);
    return await api.lockLibraries({ appDir: app.cwdPath, configs, check });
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
      dirs.map(async (dir) => (await NativeLibraries.#manifest(dir))?.android?.maven?.length ?? 0),
    );
    return named.some((count) => count > 0);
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

  /** `com.example:login-sdk:1.0` is called by the plugin `login-sdk` unless another is named. */
  static pluginFor(library: string): string {
    const artifact = NativeLibraries.#coordinate.exec(library)?.[2] ?? "";
    return artifact
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^[^a-z]+|-+$/g, "");
  }

  static async declare(
    sys: Sys,
    { library, plugin, repository }: NativeLibraryOptions,
  ): Promise<DeclaredNativeLibrary> {
    const [, group, artifact] = NativeLibraries.#coordinate.exec(library) ?? [];
    if (!group || !artifact)
      throw new CliError(
        "usage",
        `"${library}" is not a Maven library with one exact version, such as com.example:login-sdk:1.2.0.`,
      );
    if (!NativeLibraries.#pluginId.test(plugin))
      throw new CliError("usage", `"${plugin}" is not a plugin id: small letters, digits and "-", a letter first.`);
    if (repository !== undefined && (!URL.canParse(repository) || new URL(repository).protocol !== "https:"))
      throw new CliError("usage", `--repository takes an https address, not "${repository}".`);
    const folder = `native/${plugin}`;
    const file = `${folder}/native-plugin.json`;
    const before = (await sys.exists(file)) ? await sys.readFile(file) : null;
    if (before === null && (await sys.exists(folder)))
      throw new CliError("failed", `${sys.type}s/${sys.name}/${folder} has no native-plugin.json.`);
    const names = NativeLibraries.#namesOf(sys, plugin);
    const manifest = before === null ? NativeLibraries.#newManifest(names) : (JSON.parse(before) as PluginManifest);
    if (!manifest.android || typeof manifest.android !== "object")
      throw new CliError(
        "failed",
        `The plugin "${plugin}" has no Android code yet: give its "android" entry sources and a class first.`,
      );
    if (before === null) await sys._applyTemplate({ basePath: folder, template: "nativePlugin", dict: names });
    const { maven = [], mavenRepositories = [], ...android } = manifest.android;
    const kept = maven.filter((entry) => !entry.startsWith(`${group}:${artifact}:`));
    const repositories = NativeLibraries.#withGroup(mavenRepositories, repository, group);
    await sys.writeFile(file, {
      ...manifest,
      android: {
        ...android,
        maven: [...kept, library].sort(),
        ...(repositories.length ? { mavenRepositories: repositories } : {}),
      },
    });
    return {
      folder: `${sys.type}s/${sys.name}/${folder}`,
      created: before === null,
      undo: async () => {
        if (before === null) await sys.removeDir(folder);
        else await sys.writeFile(file, before);
      },
    };
  }

  static #namesOf(sys: Sys, id: string) {
    const Plugin = id.replace(/(?:^|-)([a-z0-9])/g, (_, letter: string) => letter.toUpperCase()).replaceAll("-", "");
    const segment = (name: string) => name.toLowerCase().replace(/[^a-z0-9]/g, "");
    return { id, Plugin, plugin: lowerlize(Plugin), package: `com.${segment(sys.name)}.${segment(id)}` };
  }

  static #newManifest({
    id,
    Plugin,
    package: packageName,
  }: Record<"id" | "Plugin" | "package", string>): PluginManifest {
    return {
      id,
      apiVersion: 1,
      methods: ["start"],
      android: { sources: ["android/*.kt"], class: `${packageName}.${Plugin}Plugin` },
    };
  }

  static #withGroup(repositories: { url: string; groups: string[] }[], url: string | undefined, group: string) {
    if (!url) return repositories;
    const others = repositories.filter((repository) => repository.url !== url);
    const groups = repositories.find((repository) => repository.url === url)?.groups ?? [];
    return [...others, { url, groups: [...new Set([...groups, group])].sort() }];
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
