import path from "node:path";
import { lowerlize } from "akanjs/common";
import type { PluginLibraries } from "akanjs/native/api";
import type { App, Sys } from "../command";
import { AppExecutor } from "../executors";
import { CliError } from "../util/cliError";
import { NativeApi } from "./nativeApi";
import { NativeLibraries } from "./nativeLibraries";
import type { NativePluginFolder } from "./nativePluginFolders";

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
  android?: (PluginLibraries & { [key: string]: unknown }) | null;
  [key: string]: unknown;
}

type PluginNames = ReturnType<typeof NativeLibraryPlan.namesOf>;

/** An outside library on its way into a native plugin: what would be written, and which apps would ship it. */
export class NativeLibraryPlan {
  static readonly #coordinate = /^([A-Za-z0-9_.-]+):([A-Za-z0-9_.-]+):[A-Za-z0-9_.+-]+$/;
  static readonly #pluginId = /^[a-z][a-z0-9-]{0,62}$/;

  readonly library: string;
  readonly plugin: string;
  /** The plugin's folder, from the workspace root. */
  readonly folder: string;
  readonly isNew: boolean;
  /** The apps whose Android build ships the plugin; each needs a lock that holds the library. */
  readonly apps: App[] = [];
  /** The apps that use the lib and leave its plugin out until they name it. */
  readonly waiting: App[] = [];
  readonly #sys: Sys;
  readonly #manifest: PluginManifest;
  readonly #names: PluginNames;

  private constructor(sys: Sys, { library, plugin }: NativeLibraryOptions, manifest: PluginManifest, isNew: boolean) {
    this.#sys = sys;
    this.library = library;
    this.plugin = plugin;
    this.folder = `${sys.type}s/${sys.name}/native/${plugin}`;
    this.isNew = isNew;
    this.#manifest = manifest;
    this.#names = NativeLibraryPlan.namesOf(sys, plugin);
  }

  /** `com.example:login-sdk:1.0` is called by the plugin `login-sdk` unless another is named. */
  static pluginFor(library: string): string {
    const artifact = NativeLibraryPlan.#coordinate.exec(library)?.[2] ?? "";
    return artifact
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^[^a-z]+|-+$/g, "");
  }

  /** Writes nothing, and refuses what no lock would take. */
  static async of(sys: Sys, options: NativeLibraryOptions): Promise<NativeLibraryPlan> {
    const { library, plugin, repository } = options;
    const [, group, artifact] = NativeLibraryPlan.#coordinate.exec(library) ?? [];
    if (!group || !artifact)
      throw new CliError(
        "usage",
        `"${library}" is not a Maven library with one exact version, such as com.example:login-sdk:1.2.0.`,
      );
    if (!NativeLibraryPlan.#pluginId.test(plugin))
      throw new CliError("usage", `"${plugin}" is not a plugin id: small letters, digits and "-", a letter first.`);
    const folder = `native/${plugin}`;
    const file = `${folder}/native-plugin.json`;
    const isNew = !(await sys.exists(file));
    if (isNew && (await sys.exists(folder)))
      throw new CliError("failed", `${sys.type}s/${sys.name}/${folder} has no native-plugin.json.`);
    const manifest = isNew
      ? NativeLibraryPlan.#newManifest(NativeLibraryPlan.namesOf(sys, plugin))
      : ((await sys.readJson(file)) as PluginManifest);
    if (!manifest.android || typeof manifest.android !== "object")
      throw new CliError(
        "failed",
        `The plugin "${plugin}" has no Android code yet: give its "android" entry sources and a class first.`,
      );
    const { maven = [], mavenRepositories = [], ...rest } = manifest.android;
    const kept = maven.filter((entry) => !entry.startsWith(`${group}:${artifact}:`));
    const repositories = NativeLibraryPlan.#withGroup(mavenRepositories, repository, group);
    const android = {
      ...rest,
      maven: [...kept, library].sort(),
      ...(repositories.length ? { mavenRepositories: repositories } : {}),
    };
    const problems = (await NativeApi.load(sys.cwdPath)).mavenProblems(android);
    if (problems.length) throw new CliError("usage", problems.join("\n"));
    const plan = new NativeLibraryPlan(sys, options, { ...manifest, android }, isNew);
    await plan.#findApps(android);
    return plan;
  }

  /** Every file and folder that is written, the locks of `apps` too. */
  get paths(): string[] {
    const folder = path.join(this.#sys.cwdPath, "native", this.plugin);
    return [
      this.isNew ? folder : path.join(folder, "native-plugin.json"),
      ...this.apps.map((app) => path.join(app.cwdPath, NativeLibraries.lockFile)),
    ];
  }

  async write() {
    const folder = `native/${this.plugin}`;
    if (this.isNew) await this.#sys._applyTemplate({ basePath: folder, template: "nativePlugin", dict: this.#names });
    await this.#sys.writeFile(`${folder}/native-plugin.json`, this.#manifest);
  }

  async #findApps(android: PluginLibraries) {
    const { type, name, workspace, cwdPath } = this.#sys;
    if (type === "app") {
      this.apps.push(AppExecutor.from(workspace, name));
      return;
    }
    const planned: NativePluginFolder = {
      id: this.plugin,
      dir: path.join(cwdPath, "native", this.plugin),
      owner: `libs/${name}`,
      android,
    };
    for (const app of (await workspace.getApps()).map((app) => AppExecutor.from(workspace, app))) {
      const shipping = await NativeLibraries.shipping(app, planned);
      if (shipping === "ships") this.apps.push(app);
      else if (shipping === "unnamed") this.waiting.push(app);
    }
  }

  static namesOf(sys: Sys, id: string) {
    const Plugin = id.replace(/(?:^|-)([a-z0-9])/g, (_, letter: string) => letter.toUpperCase()).replaceAll("-", "");
    const segment = (name: string) => name.toLowerCase().replace(/[^a-z0-9]/g, "");
    return { id, Plugin, plugin: lowerlize(Plugin), package: `com.${segment(sys.name)}.${segment(id)}` };
  }

  static #newManifest({ id, Plugin, package: packageName }: PluginNames): PluginManifest {
    return {
      id,
      apiVersion: 1,
      methods: ["start"],
      android: { sources: ["android/*.kt"], class: `${packageName}.${Plugin}Plugin` },
    };
  }

  static #withGroup(repositories: { url: string; groups?: string[] }[], url: string | undefined, group: string) {
    if (!url) return repositories;
    const others = repositories.filter((repository) => repository.url !== url);
    const groups = repositories.find((repository) => repository.url === url)?.groups ?? [];
    return [...others, { url, groups: [...new Set([...groups, group])].sort() }];
  }
}
