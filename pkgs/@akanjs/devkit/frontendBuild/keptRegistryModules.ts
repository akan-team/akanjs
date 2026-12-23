import fs from "node:fs";
import path from "node:path";
import { buildCacheStamp } from "./buildCacheStamp";
import type { CsrDevArtifactWriter } from "./csrDevArtifactWriter";
import { CsrDevPaths } from "./csrDevPaths";
import type { CsrDevBarrelStamp, CsrDevCode, CsrDevContext, CsrDevGraph, CsrDevGraphModule } from "./csrDevTypes";
import { DevBarrelImports } from "./devBarrelImports";
import { RegistryInputStamps } from "./registryInputStamps";

export interface KeptRegistryOptions {
  paths: CsrDevPaths;
  writer: CsrDevArtifactWriter;
  context: CsrDevContext;
  barrelImports: () => Promise<DevBarrelImports | null>;
}

//* The modules a whole build takes from the registry on disk, the one an earlier server left included. A module is taken
//* only while everything its factory was made from still reads the same: its source by content, each of its imports
//* resolved anew, the config above it, its package's install, the exports its narrowed imports name, and the factory
//* file itself. Anything in doubt compiles again.
export class KeptRegistryModules {
  static readonly #producers = ["frontendBuild", "routeAnalysis", "transforms"].map((name) =>
    path.resolve(import.meta.dir, "..", name),
  );
  readonly modules = new Map<string, CsrDevGraphModule>();
  readonly code: CsrDevCode = { modules: new Map(), helpers: new Map() };
  readonly resolution: Record<string, Record<string, string>> = {};
  readonly runtimeResolved: Record<string, string[]> = {};
  barrels: Record<string, CsrDevBarrelStamp> = {};
  readonly #paths: CsrDevPaths;
  readonly #writer: CsrDevArtifactWriter;
  readonly #context: CsrDevContext;
  readonly #barrelImports: () => Promise<DevBarrelImports | null>;
  readonly #stamps: RegistryInputStamps;
  readonly #installed = new Map<string, string | null>();
  readonly #resolved = new Map<string, string | null>();

  private constructor({ paths, writer, context, barrelImports }: KeptRegistryOptions) {
    this.#paths = paths;
    this.#writer = writer;
    this.#context = context;
    this.#barrelImports = barrelImports;
    this.#stamps = new RegistryInputStamps(paths);
  }

  static async read(options: KeptRegistryOptions): Promise<KeptRegistryModules> {
    const kept = new KeptRegistryModules(options);
    const graph = await options.writer.readJson<CsrDevGraph>("graph.json");
    const sameMaker =
      graph?.version === 1 &&
      graph.configKey === options.context.configKey &&
      graph.toolchain === KeptRegistryModules.toolchainOf(options.paths);
    if (graph && sameMaker) await kept.#take(graph);
    return kept;
  }

  /** The workspace folder with it: a factory names files by the path they were built at. */
  static toolchainOf(paths: CsrDevPaths): string {
    const producers = KeptRegistryModules.#producers.flatMap((dir) =>
      fs.existsSync(dir)
        ? fs
            .readdirSync(dir)
            .sort()
            .map((name) => path.join(dir, name))
        : [],
    );
    return Bun.hash(JSON.stringify([paths.root, buildCacheStamp([import.meta.path, ...producers])])).toString(36);
  }

  /** The stamps the taken modules were found to hold under. */
  stampsOf(files: Iterable<string>): Record<string, string> {
    const stamps: Record<string, string> = {};
    for (const file of files) {
      const inlined = Object.keys(this.modules.get(file)?.files?.inlined ?? {}).map((id) => this.#paths.fileOf(id));
      for (const input of [file, ...inlined]) this.#stamps.record(stamps, input, Number.POSITIVE_INFINITY);
    }
    return stamps;
  }

  async #take(graph: CsrDevGraph): Promise<void> {
    const stamps = graph.stamps ?? {};
    const resolvesAnew = new Set<string>();
    //? What a barrel inlined into its importer imports is recorded under the barrel, which is no module of its own.
    const inlined = new Set(Object.values(graph.modules).flatMap((module) => Object.keys(module.files?.inlined ?? {})));
    for (const [importer, bySpecifier] of Object.entries(graph.resolution)) {
      if (!graph.modules[importer] && !inlined.has(importer)) continue;
      const file = this.#paths.fileOf(importer);
      const records = Object.entries(bySpecifier);
      const holding = this.#stamps.hold(stamps, file)
        ? records.filter(([specifier, target]) => this.#leadsTo(stamps, file, specifier, target))
        : [];
      if (holding.length < records.length) resolvesAnew.add(importer);
      if (holding.length === 0) continue;
      this.resolution[importer] = Object.fromEntries(holding);
      const runtime = graph.runtimeResolved?.[importer]?.filter((name) => this.resolution[importer]?.[name]);
      if (runtime?.length) this.runtimeResolved[importer] = runtime;
    }
    const pending = new Set(graph.pending);
    const { barrels, holds: narrowedAlike } = await this.#restampedBarrels(graph);
    this.barrels = barrels;
    await Promise.all(
      Object.entries(graph.modules).map(async ([id, module]) => {
        if (!module.files || pending.has(id)) return;
        const importers = [id, ...Object.keys(module.files.inlined ?? {})];
        if (importers.some((importer) => resolvesAnew.has(importer))) return;
        const file = this.#paths.fileOf(id);
        if (!this.#stamps.hold(stamps, file) || !this.#depsAreRecorded(importers, module)) return;
        if (!this.#inlinesTheSame(stamps, file, module.files.inlined ?? {})) return;
        if (
          module.vendor
            ? CsrDevPaths.mtimeOf(file) !== module.mtimeMs
            : !(await this.#readsTheSame(graph, file, module))
        )
          return;
        if (!(await narrowedAlike(module))) return;
        const code = await this.#writer.readFiles(id, module);
        if (!code) return;
        this.modules.set(file, { ...module, mtimeMs: CsrDevPaths.mtimeOf(file) });
        this.code.modules.set(id, code.factory);
        if (module.helpers && code.helpers) this.code.helpers.set(module.helpers, code.helpers);
      }),
    );
  }

  //? By content, never by mtime: a checkout back to a branch moves every mtime, and `cp -p` moves none.
  async #readsTheSame(graph: CsrDevGraph, file: string, module: CsrDevGraphModule): Promise<boolean> {
    if (!CsrDevPaths.isNamed(file) || (await CsrDevPaths.hashOf(file)) !== module.hash) return false;
    const { routeRuntime } = this.#context;
    if (!routeRuntime) return true;
    if (routeRuntime.redirectOf(file) !== null) return false;
    if (graph.routeTable === routeRuntime.digest) return true;
    return routeRuntime.transform(await Bun.file(file).text(), file)?.stamp === module.routed;
  }

  async #restampedBarrels(graph: CsrDevGraph) {
    const barrels = graph.barrels ?? {};
    const stale = DevBarrelImports.movedIn(barrels, this.#paths);
    const barrelImports = stale.length > 0 ? await this.#barrelImports() : null;
    const restamped = barrelImports ? await barrelImports.stamps(stale, (file) => this.#paths.idOf(file)) : {};
    const moved = new Set(stale.filter((barrel) => restamped[barrel]?.digest !== barrels[barrel]?.digest));
    return {
      barrels: { ...barrels, ...restamped },
      holds: async (module: CsrDevGraphModule): Promise<boolean> => {
        for (const [barrel, narrowed] of Object.entries(module.narrowed ?? {})) {
          if (!barrels[barrel]) return false;
          if (moved.has(barrel) && (await barrelImports?.fingerprint(barrel, narrowed.names)) !== narrowed.hash)
            return false;
        }
        return true;
      },
    };
  }

  //? A record is kept per specifier, so an importer that both imports and requires one may depend on a file no record
  //? names.
  #depsAreRecorded(importers: string[], module: CsrDevGraphModule): boolean {
    const targets = new Set(importers.flatMap((importer) => Object.values(this.resolution[importer] ?? {})));
    return module.deps.every((dep) => CsrDevPaths.isStub(dep) || targets.has(dep));
  }

  #inlinesTheSame(stamps: Record<string, string>, importer: string, inlined: Record<string, number>): boolean {
    return Object.entries(inlined).every(([id, mtimeMs]) => {
      const file = this.#paths.fileOf(id);
      return CsrDevPaths.mtimeOf(file) === mtimeMs && this.#stamps.hold(stamps, file) && this.#reaches(importer, file);
    });
  }

  /** Whether the import would lead to the recorded target today, asked of the disk and never of the record. */
  #leadsTo(stamps: Record<string, string>, importer: string, specifier: string, target: string): boolean {
    const dir = path.dirname(importer);
    const bare = !specifier.startsWith(".") && !path.isAbsolute(specifier);
    if (CsrDevPaths.isStub(target))
      return !bare || specifier.startsWith("node:") || this.#installedAt(dir, specifier) === null;
    const file = this.#paths.fileOf(target);
    const packageDir = RegistryInputStamps.packageDirOf(file);
    if (packageDir && packageDir === RegistryInputStamps.packageDirOf(importer)) return fs.existsSync(file);
    if (!bare)
      return (
        this.#once(path.resolve(dir, specifier) + (/[\\/.]$/.test(specifier) ? path.sep : ""), () =>
          CsrDevPaths.resolveRelative(dir, specifier),
        ) === file
      );
    if (packageDir)
      return fs.existsSync(file) && this.#stamps.hold(stamps, file) && this.#installedAt(dir, specifier) === packageDir;
    return this.#once(`${dir}\0${specifier}`, () => CsrDevPaths.tryResolve(specifier, dir)) === file;
  }

  #once(key: string, resolve: () => string | null): string | null {
    let resolved = this.#resolved.get(key);
    if (resolved === undefined) {
      const found = resolve();
      resolved = found && path.isAbsolute(found) ? CsrDevPaths.realpath(found) : null;
      this.#resolved.set(key, resolved);
    }
    return resolved;
  }

  #reaches(importer: string, file: string): boolean {
    const packageDir = RegistryInputStamps.packageDirOf(file);
    if (!packageDir) return false;
    if (packageDir === RegistryInputStamps.packageDirOf(importer)) return true;
    const name = path.relative(packageDir.slice(0, packageDir.lastIndexOf("node_modules") + 12), packageDir);
    return this.#installedAt(path.dirname(importer), name.split(path.sep).join("/")) === packageDir;
  }

  /** The nearest installed package a bare specifier names from a folder, as Node and Bun look one up. */
  #installedAt(dir: string, specifier: string): string | null {
    const [first = "", second = ""] = specifier.split("/");
    const name = first.startsWith("@") ? `${first}/${second}` : first;
    const key = `${dir}\0${name}`;
    let found = this.#installed.get(key);
    if (found === undefined) {
      const packageDir = path.join(dir, "node_modules", name);
      const parent = path.dirname(dir);
      found = fs.existsSync(path.join(packageDir, "package.json"))
        ? CsrDevPaths.realpath(packageDir)
        : parent === dir
          ? null
          : this.#installedAt(parent, name);
      this.#installed.set(key, found);
    }
    return found;
  }
}
