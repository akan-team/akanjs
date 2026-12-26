import fs from "node:fs";
import path from "node:path";
import type { App } from "../command";
import { BarrelAnalyzer, type BarrelExportMap } from "../transforms/barrelAnalyzer";
import { createTsconfigPackageResolver, rewriteBarrelImports } from "../transforms/barrelImportsPlugin";
import { ExportReach } from "../transforms/exportReach";
import { ModuleRecord } from "../transforms/moduleRecord";
import { resolveFileCandidate } from "../transforms/moduleResolution";
import { isNodeModule, isUseClient, scanLoaderFor } from "../transforms/moduleSyntax";
import { ObjectMemberImports } from "../transforms/objectMemberImports";
import type { AkanConfig, ClientEntryDiscovery, DiscoverOptions, ScannedImport } from "./clientBuildTypes";
import { RenderedEntries, type RenderedFile } from "./renderedEntries";

const HOOK_NAME_RE = /^use[A-Z0-9]/;
// Bun's scanImports also surfaces CSS and asset imports, none of which can be a client component.
const NON_SOURCE_EXT_RE = /\.(css|scss|sass|less|json|svg|png|jpe?g|webp|gif|avif|ico|woff2?|ttf|otf|mp3|mp4|wav)$/i;
type PackageResolver = Awaited<ReturnType<typeof createTsconfigPackageResolver>>;

type FileFacts = RenderedFile;

interface Lookup<T> {
  epoch: number;
  promise: Promise<T>;
  found?: boolean;
}

interface DiscoveryWalk {
  visiting: Set<string>;
  //? Walked below a file the walk was already inside (an import cycle): their result lacks what that file reaches.
  partial: Set<string>;
  //? Every file's result within this walk, partial ones included: the file the cycle went back to is an ancestor here
  //? and brings the rest itself, and re-walking each path through a dense cycle grows exponentially.
  memo: Map<string, Set<string>>;
  importsAs?: DiscoverOptions["importsAs"];
  reachable: Map<string, Set<string>>;
}

const exportsKeyOf = (map: BarrelExportMap | null): string =>
  JSON.stringify(map ? [...map].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)) : null);

/** `"use client"` discovery over the import graph (dynamic imports included), flattening barrels as the bundler does. */
const RENDER_ENV = "process.env.AKAN_PUBLIC_RENDER_ENV";
const bareImportsOf = (file: string, source: string) =>
  new Set(
    ModuleRecord.of(file, source)
      .statements.filter((statement) => statement.kind === "import" && !statement.default && !statement.namespace)
      .filter(({ names }) => !names?.length)
      .map(({ specifier }) => specifier),
  );

export class GraphClientEntryDiscovery implements ClientEntryDiscovery {
  #akanConfig: Pick<AkanConfig, "barrelImports">;
  #resolvePackage: PackageResolver;
  #analyzer: BarrelAnalyzer;
  #webTranspiler = new Bun.Transpiler({
    loader: "tsx",
    define: { [RENDER_ENV]: JSON.stringify("ssr") },
    trimUnusedImports: true,
  });
  #fileExistsCache = new Map<string, Lookup<boolean>>();
  // Facts, never source text: this instance lives as long as the builder process, so texts would pin every file walked.
  #factsCache = new Map<string, Promise<FileFacts | null>>();
  #resolvedFileCache = new Map<string, Lookup<string | null>>();
  #resolvedSpecifierCache = new Map<string, Lookup<string | null>>();
  #reachableEntriesCache = new Map<string, Set<string>>();
  //? Keyed by a walk's `importsAs`: a file's answer under swapped imports holds only for walks swapping the same ones.
  #swappedEntriesCaches = new WeakMap<object, Map<string, Set<string>>>();
  #readFiles = new Set<string>();
  #barrelImporters = new Map<string, Set<string>>();
  #objects: ObjectMemberImports | null;
  #objectReaders = new Map<string, Set<string>>();
  //? Barrels a save went beside, by the analysis before it: a save of any component re-reads its barrel, and only an
  //? export that moved sends that barrel's importers back to the disk.
  #reread = new Map<string, Promise<BarrelExportMap | null>>();
  #settled: Promise<void> = Promise.resolve();
  //? Bumped by every invalidation: a walk that began before one computed from facts it may have read stale, so it
  //? answers its caller but caches nothing (a registry check walks this instance beside the slow lane's route builds).
  #epoch = 0;
  #rendered: RenderedEntries | null;
  //? Null for a file whose imports are not followed. Replaced by an invalidation, so a walk under way keeps its own.
  #serverImports = new Map<string, string[] | null>();

  constructor(
    akanConfig: Pick<AkanConfig, "barrelImports">,
    resolvePackage: PackageResolver,
    { packageRoot, byExport = false }: { packageRoot?: string; byExport?: boolean } = {},
  ) {
    this.#akanConfig = akanConfig;
    this.#resolvePackage = resolvePackage;
    this.#rendered = byExport
      ? new RenderedEntries({
          fileOf: async (file) => (isNodeModule(file) ? null : await this.#facts(file)),
          resolve: async (spec, fromDir) =>
            NON_SOURCE_EXT_RE.test(spec) ? null : await this.#resolveSpecifier(spec, fromDir),
        })
      : null;
    this.#analyzer = new BarrelAnalyzer({ resolvePackage, ...(packageRoot ? { packageRoot } : {}) });
    this.#objects = packageRoot
      ? new ObjectMemberImports({
          resolve: ObjectMemberImports.resolverOf(resolvePackage),
          barrels: { names: akanConfig.barrelImports, analyzer: this.#analyzer },
        })
      : null;
  }

  //? An app narrows as its bundles do, so discovery reaches the member files they load.
  static async create(app: App, { byExport = false } = {}): Promise<GraphClientEntryDiscovery> {
    return new GraphClientEntryDiscovery(await app.getConfig(), await createTsconfigPackageResolver(app), {
      packageRoot: app.workspace.workspaceRoot,
      byExport,
    });
  }

  async discover(seeds: string[], { importsAs }: DiscoverOptions = {}): Promise<string[]> {
    this.#settled = this.#settled.then(() => this.#dropRenarrowed());
    await this.#settled;
    const entries = new Set<string>();
    const reachable = importsAs ? this.#swappedEntriesCache(importsAs) : this.#reachableEntriesCache;
    for (const seed of seeds) {
      const walk: DiscoveryWalk = { visiting: new Set(), partial: new Set(), memo: new Map(), importsAs, reachable };
      for (const entry of await this.#discoverFromFile(seed, walk)) entries.add(entry);
    }
    return Array.from(entries).sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  }

  //? Without `byExport`, and never beyond it, this is what `discover` answers.
  async discoverRendered(
    seeds: string[],
    { importsAs, serverModules }: DiscoverOptions & { serverModules?: string[] } = {},
  ): Promise<string[]> {
    return [...(await this.discoverAsked(seeds, { importsAs, serverModules })).keys()].sort();
  }

  //? The same entries, each with the export names asked of it: null for all of them.
  async discoverAsked(
    seeds: string[],
    { importsAs, serverModules }: DiscoverOptions & { serverModules?: string[] } = {},
  ): Promise<Map<string, string[] | null>> {
    const within = await this.discover(seeds, { importsAs });
    if (!this.#rendered) return new Map(within.map((entry) => [entry, null]));
    return await this.#rendered.asked(seeds, {
      serverModules: serverModules ?? (await this.serverModules(seeds, { importsAs })),
      within,
      importsAs,
    });
  }

  async serverModules(seeds: string[], { importsAs }: DiscoverOptions = {}): Promise<string[]> {
    const known = this.#serverImports;
    const seen = new Set<string>();
    const queue = seeds.map((seed) => path.resolve(seed));
    for (const absPath of queue) {
      if (seen.has(absPath)) continue;
      const swaps = importsAs?.get(absPath);
      let imported = swaps ? undefined : known.get(absPath);
      if (imported === undefined) {
        imported = await this.#serverImportsOf(absPath, swaps);
        if (!swaps) known.set(absPath, imported);
      }
      if (!imported) continue;
      seen.add(absPath);
      for (const file of imported) if (!seen.has(file)) queue.push(file);
    }
    return [...seen].sort();
  }

  async #serverImportsOf(absPath: string, swaps?: ReadonlyMap<string, string | null>): Promise<string[] | null> {
    if (isNodeModule(absPath)) return null;
    const facts = await this.#facts(absPath);
    if (!facts || facts.isClientEntry) return null;
    const files = new Set<string>();
    for (const { path: written } of facts.imports) {
      const swapped = swaps?.get(written);
      const spec = swapped === undefined ? written : swapped;
      if (!spec || NON_SOURCE_EXT_RE.test(spec)) continue;
      const resolved = await this.#resolveSpecifier(spec, path.dirname(absPath));
      if (resolved) files.add(path.resolve(resolved));
    }
    return [...files];
  }

  async resolveImport(spec: string, importerDir: string): Promise<string | null> {
    const resolved = await this.#resolveSpecifier(spec, importerDir);
    return resolved ? path.resolve(resolved) : null;
  }

  #swappedEntriesCache(importsAs: object): Map<string, Set<string>> {
    const cache = this.#swappedEntriesCaches.get(importsAs) ?? new Map<string, Set<string>>();
    this.#swappedEntriesCaches.set(importsAs, cache);
    return cache;
  }

  invalidate(files: string[]): void {
    if (files.length === 0) return;
    let moved = false;
    for (const file of files) {
      const absPath = path.resolve(file);
      const exists = fs.existsSync(absPath);
      if (exists !== this.#readFiles.has(absPath)) moved = true;
      if (!exists) this.#readFiles.delete(absPath);
      this.#factsCache.delete(absPath);
      this.#fileExistsCache.delete(absPath);
    }
    this.#epoch += 1;
    // Reachable-entry results are transitive, so a changed child invalidates every ancestor.
    this.#reachableEntriesCache.clear();
    this.#swappedEntriesCaches = new WeakMap();
    this.#rendered?.forget();
    this.#serverImports = new Map();
    for (const [barrel, before] of this.#analyzer.forget(files))
      if (!this.#reread.has(barrel)) this.#reread.set(barrel, before);
    this.#forgetObjects(files);
    //? A file gone, or one never read, can leave a found resolution on its old target (`Chart.tsx` to
    //? `Chart/index.tsx`), so a move drops them all; a save of a file already read keeps them (a walk re-resolving
    //? every package cost 3x). Misses lapse with the epoch on their own (#lookup).
    if (!moved) return;
    this.#fileExistsCache.clear();
    this.#resolvedFileCache.clear();
    this.#resolvedSpecifierCache.clear();
  }

  //? An importer's facts hold the member files its object imports narrowed to: a save of the object module or of a
  //? member file can move them.
  #forgetObjects(files: string[]) {
    if (!this.#objects) return;
    this.#objects.modules.forget(files);
    for (const file of files) {
      const absPath = path.resolve(file);
      for (const importer of this.#objectReaders.get(absPath) ?? []) this.#factsCache.delete(importer);
      this.#objectReaders.delete(absPath);
    }
  }

  //? An importer's facts hold the files its barrel imports narrowed to, which an export moved between them changes.
  async #dropRenarrowed(): Promise<void> {
    const reread = [...this.#reread];
    this.#reread.clear();
    for (const [barrel, before] of reread) {
      const [was, now] = await Promise.all([before, this.#analyzer.analyze(barrel)]);
      if (exportsKeyOf(was) === exportsKeyOf(now)) continue;
      for (const importer of this.#barrelImporters.get(barrel) ?? []) this.#factsCache.delete(importer);
      this.#rendered?.forget();
      this.#serverImports = new Map();
    }
  }

  //? A found answer outlives later epochs; a miss, or a lookup still in flight, answers only walks of its own epoch, so
  //? a file created meanwhile is looked up again.
  #lookup<T>(cache: Map<string, Lookup<T>>, key: string, run: () => Promise<T>, isFound: (value: T) => boolean) {
    const cached = cache.get(key);
    if (cached && (cached.found || cached.epoch === this.#epoch)) return cached.promise;
    const entry: Lookup<T> = { epoch: this.#epoch, promise: run() };
    entry.promise.then(
      (value) => {
        entry.found = isFound(value);
      },
      () => {
        entry.found = false;
      },
    );
    cache.set(key, entry);
    return entry.promise;
  }

  async #fileExists(p: string): Promise<boolean> {
    const absPath = path.resolve(p);
    return await this.#lookup(
      this.#fileExistsCache,
      absPath,
      () => Bun.file(absPath).exists(),
      (exists) => exists,
    );
  }

  #facts(file: string): Promise<FileFacts | null> {
    const absPath = path.resolve(file);
    let cached = this.#factsCache.get(absPath);
    if (!cached) {
      cached = (async () => {
        const content = await Bun.file(absPath)
          .text()
          .catch(() => null);
        if (content === null) return null;
        this.#readFiles.add(absPath);
        if (isUseClient(content)) return { isClientEntry: !this.#exportsOnlyHooks(absPath, content), imports: [] };
        const rewritten = await this.#rewrite(content, absPath);
        const imports = this.#scanImports(absPath, rewritten);
        return this.#rendered
          ? { isClientEntry: false, imports, reach: ExportReach.read(rewritten, absPath) }
          : { isClientEntry: false, imports };
      })();
      this.#factsCache.set(absPath, cached);
    }
    return cached;
  }

  async #rewrite(content: string, absPath: string): Promise<string> {
    const rewritten = await this.#rewriteBarrels(content, absPath);
    const narrowed = await this.#narrowObjects(rewritten, absPath);
    return narrowed === null ? rewritten : await this.#rewriteBarrels(narrowed, absPath);
  }

  async #rewriteBarrels(content: string, absPath: string): Promise<string> {
    if (this.#akanConfig.barrelImports.length === 0) return content;
    for (const barrel of this.#akanConfig.barrelImports.filter((barrel) => content.includes(barrel)))
      this.#barrelImporters.set(barrel, (this.#barrelImporters.get(barrel) ?? new Set()).add(absPath));
    try {
      const reexports = this.#objects !== null;
      return (
        (await rewriteBarrelImports(content, this.#akanConfig.barrelImports, this.#analyzer, { reexports })) ?? content
      );
    } catch {
      return content;
    }
  }

  async #narrowObjects(content: string, absPath: string): Promise<string | null> {
    if (!this.#objects) return null;
    try {
      const narrowed = await this.#objects.rewrite(content, absPath);
      for (const file of narrowed?.read ?? []) {
        const absFile = path.resolve(file);
        this.#objectReaders.set(absFile, (this.#objectReaders.get(absFile) ?? new Set()).add(absPath));
      }
      for (const barrel of narrowed?.barrels ?? [])
        this.#barrelImporters.set(barrel, (this.#barrelImporters.get(barrel) ?? new Set()).add(absPath));
      return narrowed?.contents ?? null;
    } catch {
      return null;
    }
  }

  //? A hook is never rendered, so no flight row names its file; `export *` hides names from the scan, so it stays an entry.
  #exportsOnlyHooks(absPath: string, content: string): boolean {
    try {
      const record = ModuleRecord.of(absPath, content);
      const names = [...record.exports];
      return names.length > 0 && names.every((name) => HOOK_NAME_RE.test(name)) && record.stars.length === 0;
    } catch {
      return false;
    }
  }

  #scanImports(absPath: string, source: string): ScannedImport[] {
    try {
      const imports = [...ModuleRecord.of(absPath, source).followed];
      if (!source.includes(RENDER_ENV)) return imports;
      //? What only a branch for the phone app names is no page's: its page stack would ride in the chunk of the small
      //? files every page loads. Bun drops the branch and leaves the name's import behind as a bare one.
      const kept = this.#webTranspiler.transformSync(source, scanLoaderFor(absPath));
      const bare = bareImportsOf(absPath, kept).difference(bareImportsOf(absPath, source));
      return imports.filter((imported) => !bare.has(imported.path));
    } catch {
      return [];
    }
  }

  async #resolveFileCandidate(absPathNoExt: string): Promise<string | null> {
    const cacheKey = path.resolve(absPathNoExt);
    return await this.#lookup(
      this.#resolvedFileCache,
      cacheKey,
      () => resolveFileCandidate(cacheKey, (file) => this.#fileExists(file)),
      (file) => file !== null,
    );
  }

  async #resolveSpecifier(spec: string, importerDir: string): Promise<string | null> {
    const cacheKey = `${importerDir}\0${spec}`;
    return await this.#lookup(
      this.#resolvedSpecifierCache,
      cacheKey,
      async () => {
        if (spec.startsWith(".") || path.isAbsolute(spec)) {
          const abs = path.resolve(importerDir, spec);
          return await this.#resolveFileCandidate(abs);
        }
        const pkg = await this.#resolvePackage(spec);
        return pkg ? pkg.entryFile : null;
      },
      (file) => file !== null,
    );
  }

  async #discoverFromFile(file: string, walk: DiscoveryWalk): Promise<Set<string>> {
    const epoch = this.#epoch;
    const absPath = path.resolve(file);
    const importsAs = walk.importsAs?.get(absPath);
    const cached = walk.reachable.get(absPath);
    if (cached) return new Set(cached);
    const memo = walk.memo.get(absPath);
    if (memo) {
      //? Reused from another path: whatever this path is walking now inherits its gap and stays out of the cache.
      if (walk.partial.has(absPath)) for (const onPath of walk.visiting) walk.partial.add(onPath);
      return new Set(memo);
    }
    if (walk.visiting.has(absPath)) {
      let below = false;
      for (const onPath of walk.visiting) {
        if (below) walk.partial.add(onPath);
        else below = onPath === absPath;
      }
      return new Set();
    }
    if (isNodeModule(absPath)) return new Set();

    walk.visiting.add(absPath);
    const entries = new Set<string>();
    const facts = await this.#facts(absPath);
    if (!facts) return this.#finishDiscovery(absPath, walk, entries, epoch);

    if (facts.isClientEntry) {
      entries.add(absPath);
      return this.#finishDiscovery(absPath, walk, entries, epoch);
    }

    const importerDir = path.dirname(absPath);
    for (const imp of facts.imports) {
      const swapped = importsAs?.get(imp.path);
      const spec = swapped === undefined ? imp.path : swapped;
      if (!spec) continue;
      if (NON_SOURCE_EXT_RE.test(spec)) continue;
      const resolved = await this.#resolveSpecifier(spec, importerDir);
      if (!resolved) continue;
      if (isNodeModule(resolved)) continue;
      for (const entry of await this.#discoverFromFile(resolved, walk)) entries.add(entry);
    }

    return this.#finishDiscovery(absPath, walk, entries, epoch);
  }

  #finishDiscovery(absPath: string, walk: DiscoveryWalk, entries: Set<string>, epoch: number): Set<string> {
    walk.visiting.delete(absPath);
    walk.memo.set(absPath, entries);
    if (epoch === this.#epoch && !walk.partial.has(absPath)) walk.reachable.set(absPath, entries);
    return new Set(entries);
  }
}
