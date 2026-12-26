import path from "node:path";
import { lowerlize } from "akanjs/common";
import type { App, Sys } from "../command";
import { AppExecutor } from "../executors";
import { CliError } from "../util/cliError";
import { NativeApi } from "./nativeApi";
import { NativeLibraries } from "./nativeLibraries";
import { nativeLibraryNeed, type NativeLibraryOptions, type PlatformEntry } from "./nativeLibraryNeed";
import type { LibraryPlatform, NativePluginFolder } from "./nativePluginFolders";

interface PluginManifest {
  id: string;
  methods: string[];
  android?: PlatformEntry | "web" | null;
  ios?: PlatformEntry | "web" | null;
  [key: string]: unknown;
}

interface PlannedPlugin {
  platform: LibraryPlatform;
  manifest: PluginManifest;
  /** What of the plugin is made for the library, in its folder; nothing when its code is there. */
  created: ("src" | LibraryPlatform)[];
}

type PluginNames = ReturnType<typeof NativeLibraryPlan.namesOf>;

/** An outside library on its way into a native plugin: what would be written, and which apps would ship it. */
export class NativeLibraryPlan {
  static readonly #pluginId = /^[a-z][a-z0-9-]{0,62}$/;

  readonly library: string;
  readonly plugin: string;
  /** The plugin's folder, from the workspace root. */
  readonly folder: string;
  readonly platform: LibraryPlatform;
  readonly created: PlannedPlugin["created"];
  /** The apps whose build for `platform` ships the plugin; each needs a lock that holds the library. */
  readonly apps: App[] = [];
  /** The apps that use the lib and leave its plugin out until they name it. */
  readonly waiting: App[] = [];
  readonly #sys: Sys;
  readonly #manifest: PluginManifest;
  readonly #names: PluginNames;

  private constructor(
    sys: Sys,
    { library, plugin }: NativeLibraryOptions,
    { platform, manifest, created }: PlannedPlugin,
  ) {
    this.#sys = sys;
    this.library = library;
    this.plugin = plugin;
    this.folder = `${sys.type}s/${sys.name}/native/${plugin}`;
    this.platform = platform;
    this.created = created;
    this.#manifest = manifest;
    this.#names = NativeLibraryPlan.namesOf(sys, plugin);
  }

  /** Writes nothing, and refuses what no lock would take. */
  static async of(sys: Sys, options: NativeLibraryOptions): Promise<NativeLibraryPlan> {
    const { library, plugin } = options;
    const { platform, into } = nativeLibraryNeed(options);
    if (!NativeLibraryPlan.#pluginId.test(plugin))
      throw new CliError("usage", `"${plugin}" is not a plugin id: small letters, digits and "-", a letter first.`);
    const folder = `native/${plugin}`;
    const where = `${sys.type}s/${sys.name}/${folder}`;
    const file = `${folder}/native-plugin.json`;
    const isNew = !(await sys.exists(file));
    if (isNew && (await sys.exists(folder))) throw new CliError("failed", `${where} has no native-plugin.json.`);
    const manifest = isNew
      ? { id: plugin, apiVersion: 1, methods: ["start"] }
      : ((await sys.readJson(file)) as PluginManifest);
    const own = manifest[platform];
    const written = own && own !== "web" ? own : null;
    if (!written && (await sys.exists(`${folder}/${platform}`)))
      throw new CliError("failed", `${where}/${platform} has files that native-plugin.json does not name.`);
    const api = await NativeApi.load(sys.cwdPath);
    const start = written ?? NativeLibraryPlan.#newEntry(platform, NativeLibraryPlan.namesOf(sys, plugin));
    const entry = await into(start, api.binaryHash).catch((error: unknown) => {
      throw new CliError("failed", `${library}: ${error instanceof Error ? error.message : String(error)}`);
    });
    const problems = platform === "ios" ? api.swiftProblems(entry) : api.mavenProblems(entry);
    if (problems.length) throw new CliError("usage", problems.join("\n"));
    const plan = new NativeLibraryPlan(sys, options, {
      platform,
      manifest: { ...manifest, [platform]: entry },
      created: [...(isNew ? ["src" as const] : []), ...(written ? [] : [platform])],
    });
    await plan.#findApps(entry);
    return plan;
  }

  /** Every file and folder that is written, the locks of `apps` too. */
  get paths(): string[] {
    const folder = path.join(this.#sys.cwdPath, "native", this.plugin);
    return [
      ...(this.created.includes("src")
        ? [folder]
        : ["native-plugin.json", ...this.created].map((created) => path.join(folder, created))),
      ...this.apps.map((app) => path.join(app.cwdPath, NativeLibraries.lockFile)),
    ];
  }

  async write() {
    const folder = `native/${this.plugin}`;
    for (const part of this.created)
      await this.#sys._applyTemplate({
        basePath: `${folder}/${part}`,
        template: `nativePlugin/${part}`,
        dict: this.#names,
      });
    await this.#sys.writeFile(`${folder}/native-plugin.json`, this.#manifest);
  }

  async #findApps(entry: PlatformEntry) {
    const { type, name, workspace, cwdPath } = this.#sys;
    if (type === "app") {
      this.apps.push(AppExecutor.from(workspace, name));
      return;
    }
    const planned: NativePluginFolder = {
      id: this.plugin,
      dir: path.join(cwdPath, "native", this.plugin),
      owner: `libs/${name}`,
      [this.platform]: entry,
    };
    for (const app of (await workspace.getApps()).map((app) => AppExecutor.from(workspace, app))) {
      const shipping = await NativeLibraries.shipping(app, planned, this.platform);
      if (shipping === "ships") this.apps.push(app);
      else if (shipping === "unnamed") this.waiting.push(app);
    }
  }

  static namesOf(sys: Sys, id: string) {
    const Plugin = id.replace(/(?:^|-)([a-z0-9])/g, (_, letter: string) => letter.toUpperCase()).replaceAll("-", "");
    const segment = (name: string) => name.toLowerCase().replace(/[^a-z0-9]/g, "");
    return { id, Plugin, plugin: lowerlize(Plugin), package: `com.${segment(sys.name)}.${segment(id)}` };
  }

  static #newEntry(platform: LibraryPlatform, { Plugin, package: packageName }: PluginNames): PlatformEntry {
    const className = `${Plugin}Plugin`;
    return platform === "android"
      ? { sources: ["android/*.kt"], class: `${packageName}.${className}` }
      : { sources: ["ios/*.swift"], class: className };
  }
}
