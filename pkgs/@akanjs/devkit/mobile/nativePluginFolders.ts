import { readdir } from "node:fs/promises";
import path from "node:path";
import type { PluginLibraries } from "akanjs/native/api";
import type { App } from "../command";
import type { NativePlatform } from "./mobileTarget";
import { NativeApi } from "./nativeApi";

export interface NativePluginFolder {
  id: string;
  /** Absolute: the native build takes a plugin that is not builtin by its folder. */
  dir: string;
  /** Whose `native/` holds it: `apps/<app>` or `libs/<lib>`. */
  owner: string;
  /** Its manifest's `android`, where it asks Maven for libraries. */
  android?: PluginLibraries;
}

export interface UnnamedNativePlugin extends NativePluginFolder {
  /** What the Android app would take on with it, for which the app has to name it. */
  libraries: string[];
}

//* An app's and its libs' own native plugins, each in `native/<id>/` beside its `native-plugin.json`. Every mobile and
//* desktop target of the app ships them (the manifest says per platform what runs there); a lib's reach only the apps
//* that depend on it, and one with outside libraries only the Android app of a target that names it: their size, terms
//* and permissions are the app's to take on.
export class NativePluginFolders {
  static readonly folder = "native";

  static async in(root: string, owner: string): Promise<NativePluginFolder[]> {
    const base = path.join(root, NativePluginFolders.folder);
    const entries = await readdir(base, { withFileTypes: true }).catch(() => []);
    const folders = entries.filter((entry) => entry.isDirectory()).map((entry) => entry.name);
    return await Promise.all(
      folders.sort().map(async (name) => {
        const where = `${owner}/${NativePluginFolders.folder}/${name}`;
        const manifest = Bun.file(path.join(base, name, "native-plugin.json"));
        if (!(await manifest.exists()))
          throw new Error(`${where} has no native-plugin.json; a folder in native/ is one native plugin.`);
        const { id, android } = (await manifest.json()) as { id?: unknown; android?: PluginLibraries | null };
        if (id !== name)
          throw new Error(`${where}/native-plugin.json has id ${JSON.stringify(id)}; name the folder after its id.`);
        return {
          id,
          dir: path.join(base, name),
          owner,
          ...(android?.maven || android?.mavenRepositories ? { android } : {}),
        };
      }),
    );
  }

  /** The app's own plugin wins an id; two libs may not both claim one. */
  static select(own: NativePluginFolder[], fromLibs: NativePluginFolder[]): NativePluginFolder[] {
    const chosen = new Map(own.map((plugin) => [plugin.id, plugin]));
    for (const plugin of fromLibs) {
      const held = chosen.get(plugin.id);
      if (!held) chosen.set(plugin.id, plugin);
      else if (held.owner.startsWith("libs/"))
        throw new Error(
          `${held.owner} and ${plugin.owner} both hold native plugin "${plugin.id}"; give the app its own native/${plugin.id} to pick one.`,
        );
    }
    return [...chosen.values()];
  }

  /** `planned` is a lib's plugin as it is about to be written, in place of what is there now. */
  static async of(app: App, planned?: NativePluginFolder): Promise<NativePluginFolder[]> {
    const scanInfo = app.getScanInfo({ allowEmpty: true }) ?? (await app.scan({ write: false }));
    const root = app.workspace.workspaceRoot;
    const libs = scanInfo.getLibs();
    const [own, ...fromLibs] = await Promise.all([
      NativePluginFolders.in(app.cwdPath, `apps/${app.name}`),
      ...libs.map((lib) => NativePluginFolders.in(path.join(root, "libs", lib), `libs/${lib}`)),
    ]);
    const held = fromLibs.flat().filter(({ dir }) => dir !== planned?.dir);
    const isUsed = libs.some((lib) => planned?.owner === `libs/${lib}`);
    return NativePluginFolders.select(own ?? [], planned && isUsed ? [...held, planned] : held);
  }

  /**
   * What the app of a target with these `native.plugins` ships: all of the folders, but on Android a lib's with outside
   * libraries only when it is named. `pluginsWith` is every plugin of its config when the given folders are shipped.
   */
  static async forPlatform(
    app: App,
    platform: NativePlatform,
    folders: NativePluginFolder[],
    named: string[],
    pluginsWith: (shipped: NativePluginFolder[]) => string[],
  ): Promise<{ shipped: NativePluginFolder[]; unnamed: UnnamedNativePlugin[] }> {
    const isNamed = ({ id, dir }: NativePluginFolder) =>
      named.some((spec) => spec === id || path.resolve(app.cwdPath, spec) === path.resolve(dir));
    const asking = folders.filter(
      (plugin) =>
        plugin.owner.startsWith("libs/") &&
        (plugin.android?.maven?.length || plugin.android?.mavenRepositories?.length) &&
        !isNamed(plugin),
    );
    if (platform !== "android" || !asking.length) return { shipped: folders, unnamed: [] };
    const sure = folders.filter((plugin) => !asking.includes(plugin));
    const dirs = new Set(sure.map(({ dir }) => dir));
    const { outsideLibraries } = await NativeApi.load(app.cwdPath);
    const outside = outsideLibraries({
      appDir: app.cwdPath,
      plugins: pluginsWith(sure).filter((spec) => !dirs.has(spec)),
      shipped: sure.map(({ android }) => android ?? {}),
      unnamed: asking.map(({ android }) => android ?? {}),
    });
    const unnamed = asking.flatMap((plugin, index) => {
      const libraries = outside[index] ?? [];
      return libraries.length ? [{ ...plugin, libraries }] : [];
    });
    const left = new Set(unnamed.map(({ id }) => id));
    return { shipped: folders.filter(({ id }) => !left.has(id)), unnamed };
  }

  static leftOut({ id, owner, libraries }: UnnamedNativePlugin) {
    return `The plugin "${id}" of ${owner} is left out of the Android app: it brings ${libraries.join(", ")}. Name it in native.plugins to ship it.`;
  }
}
