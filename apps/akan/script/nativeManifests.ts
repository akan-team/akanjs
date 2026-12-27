import { readdir } from "node:fs/promises";
import path from "node:path";
import { APP_BACKGROUND } from "../../../pkgs/@akanjs/native/packages/cli/src/lib/app-background";
import {
  type AppFeatures,
  appPlugins,
  BASE_PLUGINS,
} from "../../../pkgs/@akanjs/native/packages/cli/src/lib/app-plugins";
import { pageDecls, pluginDecls } from "../../../pkgs/@akanjs/native/packages/cli/src/lib/native-plugins";
import { APP_PERMISSIONS } from "../../../pkgs/@akanjs/native/packages/cli/src/lib/permissions";
import { type ResolvedPlugin, resolvePlugins } from "../../../pkgs/@akanjs/native/packages/cli/src/lib/project";
import type { NativePlatform, NativeSetup, NativeSupport } from "../common/nativeSupport";

export const nativeRoot = path.resolve(import.meta.dir, "../../../pkgs/@akanjs/native");

interface PluginMembers {
  methods: string[];
  events: string[];
}

interface WebModule {
  web: { methods?: object; events?: object };
}

type SettingFeature = Exclude<keyof AppFeatures, "deepLinkSchemes" | "desktopServer" | "documents">;

const settingOf: Record<SettingFeature, string> = {
  updates: "updates",
  widgets: "widgets",
  liveActivities: "widgets.liveActivities",
  localNetwork: "localNetwork",
  incoming: "incoming",
  shortcuts: "shortcuts",
  health: "health",
};
const noFeatures: AppFeatures = {
  deepLinkSchemes: false,
  desktopServer: false,
  updates: false,
  widgets: false,
  liveActivities: false,
  localNetwork: false,
};
const shells = ["ios", "android", "macos", "windows", "linux"] as const satisfies readonly NativePlatform[];

export class NativeManifests {
  static async read(): Promise<Record<string, NativeSupport>> {
    const entries = await readdir(path.join(nativeRoot, "plugins"), { withFileTypes: true });
    const ids = entries
      .filter((entry) => entry.isDirectory())
      .map(({ name }) => name)
      .sort();
    const plugins = resolvePlugins(nativeRoot, ids);
    const setups = NativeManifests.#setups();
    const hosts = shells.map((os) => ({ os, decls: pageDecls(pluginDecls(plugins, os), plugins, os) }));
    return Object.fromEntries(
      await Promise.all(
        plugins.map(async (plugin): Promise<[string, NativeSupport]> => {
          const { id, methods, events } = plugin.manifest;
          const web = await NativeManifests.#webMembers(plugin);
          const has = (os: (typeof shells)[number], kind: keyof PluginMembers, name: string) => {
            const decl = hosts.find((host) => host.os === os)?.decls[id];
            if (!decl) return false;
            if (decl === "web") return web[kind].includes(name);
            return decl[kind].includes(name) || (!!decl.web && web[kind].includes(name));
          };
          const platformsOf = (kind: keyof PluginMembers, names: string[]) =>
            Object.fromEntries(
              names.map((name): [string, NativePlatform[]] => [
                name,
                [...shells.filter((os) => has(os, kind, name)), ...(web[kind].includes(name) ? ["web" as const] : [])],
              ]),
            );
          return [
            id,
            {
              name: await NativeManifests.#handleName(plugin),
              setup: setups.get(id) ?? { by: "plugins", name: id },
              methods: platformsOf("methods", methods),
              events: platformsOf("events", events),
            },
          ];
        }),
      ),
    );
  }

  static async exportsOf(id: string): Promise<string[]> {
    return Object.keys((await import(path.join(nativeRoot, "plugins", id, "src/index.ts"))) as object);
  }

  static async #handleName({ dir, manifest }: ResolvedPlugin) {
    const module = (await import(path.join(dir, "src/index.ts"))) as Record<string, { id?: string; methods?: unknown }>;
    const name = Object.keys(module).find((key) => module[key]?.id === manifest.id && !!module[key].methods);
    return name ?? "";
  }

  static async #webMembers({ dir, manifest }: ResolvedPlugin): Promise<PluginMembers> {
    if (!manifest.web) return { methods: [], events: [] };
    const { web } = (await import(path.join(dir, manifest.web))) as WebModule;
    return { methods: Object.keys(web.methods ?? {}), events: Object.keys(web.events ?? {}) };
  }

  static #setups() {
    const setups = new Map<string, NativeSetup>();
    const add = (id: string | undefined, setup: NativeSetup) => {
      if (id && !setups.has(id)) setups.set(id, setup);
    };
    for (const id of BASE_PLUGINS) add(id, { by: "always" });
    for (const [name, { plugins }] of Object.entries(APP_PERMISSIONS))
      for (const id of plugins) add(id, { by: "permissions", name });
    for (const [feature, name] of Object.entries(settingOf))
      add(appPlugins({ ...noFeatures, [feature]: true }, [], []).at(-1), { by: "setting", name });
    //? The plugin a name stands for comes last, after the ones it needs.
    for (const [name, { plugins }] of Object.entries(APP_BACKGROUND)) add(plugins.at(-1), { by: "background", name });
    for (const id of ["account", "background"]) add(id, { by: "file", name: "background.ts" });
    return setups;
  }
}
