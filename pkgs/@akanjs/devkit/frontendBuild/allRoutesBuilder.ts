import path from "node:path";
import type { RoutesManifest } from "akanjs/server/buildContract";
import {
  isImplicitRootLayoutKey,
  type PageEntry,
  resolveSsrPageEntriesForApp,
  ROOT_LAYOUT_SYSTEM,
} from "../artifact/implicitRootLayout";
import { computeRouteSeedIndex, type RouteSeedIndex } from "../artifact/routeSeedIndex";
import type { App } from "../command";
import { ModelReference } from "../transforms/modelReference";
import { RouteRuntime } from "../transforms/routeRuntime";
import {
  type RouteRuntimeBuildReport,
  type RouteRuntimeDictionaryFallback,
  RouteRuntimeReport,
} from "../transforms/routeRuntimeReport";
import { StoreBootstrap } from "../transforms/storeBootstrap";
import type { BuildTarget } from "./buildTarget";
import type { AskedExports, ClientEntryDiscovery } from "./clientBuildTypes";
import { GraphClientEntryDiscovery } from "./clientEntryDiscovery";
import { CsrDevPaths } from "./csrDevPaths";
import type { DictionaryLatePart } from "./dictionaryPageLists";
import { DictionaryRoutes } from "./dictionaryRoutes";
import { RouteClientBuilder, type RouteClientBuildResult } from "./routeClientBuilder";
import { RouteHandoffs } from "./routeHandoffs";
import { RouteModulePreloads, type RouteModulePreloadsInput, type RuntimeChunks } from "./routeModulePreloads";
import { RoutesManifestArtifactSerializer } from "./routesManifestArtifactSerializer";
import { StartOpenings } from "./startOpenings";

export interface BuildAllRoutesResult {
  manifest: RoutesManifest;
  manifestPath: string;
  seedIndex: RouteSeedIndex;
  /** A production build: the dictionary groups each route can show; a route left out loads every group. */
  dictionaryRoutes?: Map<string, string[]>;
  /** The files opened by `import()`, by the id each asks for its texts by. */
  dictionaryLate?: Map<string, DictionaryLatePart>;
  runtimeReport?: RouteRuntimeBuildReport;
}

//? The browser runtime fetches this one on every page once the page is idle (`PageArrival.watch`).
const runtimeOpening = /[\\/]akanjs[\\/]client[\\/]pageGuide\.[cm]?[jt]s$/;

export class AllRoutesBuilder {
  #app: App;
  #target: BuildTarget;
  #artifactDir: string;
  #merged: Pick<RoutesManifest, "clientManifest" | "ssrManifest" | "knownEntries"> = {
    clientManifest: {},
    ssrManifest: { moduleLoading: null, moduleMap: {} },
    knownEntries: [],
  };
  #knownSet = new Set<string>();
  #routeIds: string[] = [];
  #ssrEntriesByRoute = new Map<string, string[]>();
  #entriesByRoute = new Map<string, string[]>();
  #askedByRoute = new Map<string, AskedExports>();
  #serverModulesByRoute = new Map<string, string[]>();
  #externalsByChunkUrl: Record<string, string[]> = {};
  #lateChunkUrlsByModule: ReadonlyMap<string, string[]> = new Map();
  #openedModulesByRoute = new Map<string, ReadonlySet<string>>();
  #discovery: ClientEntryDiscovery | null = null;

  constructor(app: App, target: BuildTarget) {
    this.#app = app;
    this.#target = target;
    this.#artifactDir = target.artifactDir;
  }

  async build(): Promise<BuildAllRoutesResult> {
    const pageKeys = await this.#app.getPageKeys();
    const pageEntries = await resolveSsrPageEntriesForApp(this.#app, pageKeys);
    const seedIndex = computeRouteSeedIndex(pageEntries);
    this.#app.verbose(`[build-all] discovered ${seedIndex.entries.length} routes`);
    const discovery = await GraphClientEntryDiscovery.create(this.#app, { byExport: this.#target.production });
    this.#discovery = discovery;
    const { importsAs, rendering } = await this.#ssrImportsAs(discovery, pageEntries);
    const handoffs = await this.#readHandoffs();
    const dictionary = this.#target.production;
    const unread = new Map<string, string[]>();

    // Every route's entries go into one Bun.build: chunk splitting only dedupes within a single build.
    const allEntries = new Set<string>();
    for (const entry of seedIndex.entries) {
      const seeds = Array.from(new Set([...seedIndex.globalLayoutFiles, ...entry.seeds]));
      const routeEntries = await discovery.discover(seeds);
      for (const discovered of routeEntries) allEntries.add(discovered);
      const serverModules = dictionary ? await discovery.serverModules(seeds, { importsAs }) : undefined;
      const asked = await discovery.discoverAsked(seeds, { importsAs, serverModules });
      const ssrEntries = [...asked.keys()].sort();
      this.#askedByRoute.set(entry.routeId, asked);
      if (serverModules) this.#serverModulesByRoute.set(entry.routeId, serverModules);
      const handed = handoffs
        ? await handoffs.read(await discovery.serverModules(seeds, { importsAs: rendering }))
        : undefined;
      const loaded = [...new Set([...ssrEntries, ...(handed?.referenceFiles ?? [])])].sort();
      this.#ssrEntriesByRoute.set(entry.routeId, loaded);
      const besidesReferences = handed ? routeEntries.filter((file) => !ModelReference.isFile(file)) : routeEntries;
      this.#entriesByRoute.set(entry.routeId, [...new Set([...besidesReferences, ...loaded])]);
      if (handed?.unread) {
        const pinned = `${handed.unread.file} (${handed.unread.why})`;
        unread.set(pinned, [...(unread.get(pinned) ?? []), entry.routeId]);
      }
      this.#routeIds.push(entry.routeId);
    }
    for (const [pinned, routeIds] of unread)
      this.#app.logger.warn(
        `[client-runtime] ${routeIds.length} route(s) count every model's runtime in the route table: what ${pinned} hands to client components cannot be read. Routes: ${routeIds.join(", ")}`,
      );
    this.#app.verbose(`[build-all] ${allEntries.size} client entries across ${this.#routeIds.length} routes`);

    const delta = await this.#buildEntries([...allEntries]);
    this.#mergeDelta(delta);
    const dictionaries =
      dictionary && delta.clientGraph ? await this.#readDictionaries(delta.clientGraph, delta.lateTexts) : null;
    this.#merged.knownEntries = Array.from(this.#knownSet);
    this.#externalsByChunkUrl = delta.externalsByChunkUrl ?? {};
    this.#lateChunkUrlsByModule = delta.lateChunkUrlsByModule ?? new Map();
    if (this.#target.production && delta.clientGraph) await this.#readOpenings(discovery, delta.clientGraph);

    const manifest: RoutesManifest = {
      routeIds: this.#routeIds,
      ...this.#merged,
    };
    const manifestPath = await this.#writeManifest(manifest);
    this.#app.verbose(
      `[build-all] wrote ${manifestPath} routes=${this.#routeIds.length} entries=${this.#merged.knownEntries.length}`,
    );

    return {
      manifest,
      manifestPath,
      seedIndex,
      ...dictionaries,
      ...(delta.runtimeReport ? { runtimeReport: delta.runtimeReport } : {}),
    };
  }

  async #readOpenings(
    discovery: GraphClientEntryDiscovery,
    graph: NonNullable<RouteClientBuildResult["clientGraph"]>,
  ): Promise<void> {
    const started = Date.now();
    const openings = new StartOpenings({
      resolve: (specifier, fromDir) => discovery.resolveImport(specifier, fromDir),
    });
    for (const routeId of this.#routeIds) {
      const loaded = new Set(this.#ssrEntriesByRoute.get(routeId));
      for (const module of loaded)
        for (const { path: imported, lazy } of graph.get(module) ?? []) if (!lazy) loaded.add(imported);
      const openers = [...loaded].filter((module) => graph.get(module)?.some(({ lazy }) => lazy));
      this.#openedModulesByRoute.set(
        routeId,
        await openings.openedBy(this.#askedByRoute.get(routeId) ?? new Map(), openers),
      );
    }
    for (const [file, why] of openings.unread)
      this.#app.logger.warn(
        `[route-js] what ${path.relative(this.#app.workspace.workspaceRoot, file)} opens by itself is in no route's number: the file cannot be read (${why})`,
      );
    this.#app.verbose(`[build-all] read what each route opens as it starts (${Date.now() - started}ms)`);
  }

  async #readDictionaries(
    importsByModule: NonNullable<RouteClientBuildResult["clientGraph"]>,
    lateTexts: ReadonlyMap<string, string> = new Map(),
  ) {
    const { workspaceRoot } = this.#app.workspace;
    const options = { importsByModule, lateTexts };
    const reader = await DictionaryRoutes.forApp(workspaceRoot, `apps/${this.#app.name}`, options);
    const groupsByRoute = new Map<string, string[]>();
    const lateByRoute = new Map<string, string[]>();
    const whole = new Map<string, RouteRuntimeDictionaryFallback>();
    const first = new Set<string>();
    for (const routeId of this.#routeIds) {
      const entries = this.#entriesByRoute.get(routeId) ?? [];
      const read = reader.read({ entries, serverModules: this.#serverModulesByRoute.get(routeId) });
      if (read.groups.length) groupsByRoute.set(routeId, read.groups);
      if (read.late) lateByRoute.set(routeId, read.late);
      if (read.whole) first.add(DictionaryRoutes.pinned(read.whole));
      const places = [...(read.whole ? [read.whole] : []), ...read.unread];
      for (const [pinned, place] of new Map(places.map((held) => [DictionaryRoutes.pinned(held), held])))
        whole.getOrInsertComputed(pinned, () => ({ ...place, routes: [] })).routes.push(routeId);
    }
    for (const [pinned, { routes, line: key }] of whole) {
      if (!first.has(pinned)) continue;
      const line = `[dictionary] ${routes.length} route(s) load every module's texts: ${pinned}. Routes: ${routes.join(", ")}`;
      if (key !== undefined) this.#app.logger.warn(line);
      else this.#app.verbose(line);
    }
    if (whole.size > first.size)
      this.#app.logger.warn(
        `[dictionary] ${whole.size - first.size} more place(s) keep these routes there: \`akan quality runtime\` lists every one`,
      );
    const late = this.#readLate(reader, lateByRoute, lateTexts);
    await RouteRuntimeReport.addDictionary(this.#app.cwdPath, [...whole.values(), ...late.whole]);
    return { dictionaryRoutes: groupsByRoute, ...(late.parts.size ? { dictionaryLate: late.parts } : {}) };
  }

  //? What a late file opens in turn is opened by the same routes, later still.
  #readLate(
    reader: DictionaryRoutes,
    lateByRoute: ReadonlyMap<string, readonly string[]>,
    lateTexts: ReadonlyMap<string, string>,
  ) {
    const reads = new Map([...lateTexts.keys()].map((file) => [file, reader.read({ entries: [file] })] as const));
    const routesByFile = new Map<string, string[]>();
    for (const [routeId, late] of lateByRoute) {
      const reached = new Set(late);
      for (const file of reached) for (const next of reads.get(file)?.late ?? []) reached.add(next);
      for (const file of reached) routesByFile.getOrInsert(file, []).push(routeId);
    }
    const parts = new Map<string, DictionaryLatePart>();
    const whole: RouteRuntimeDictionaryFallback[] = [];
    for (const [file, read] of reads) {
      const id = lateTexts.get(file);
      const routes = routesByFile.get(file) ?? [];
      if (id && read.shows) parts.set(id, { groups: read.groups.length ? read.groups : null, routes });
      const late = path.relative(this.#app.workspace.workspaceRoot, file).split(path.sep).join("/");
      const places = new Map(
        [read.whole, ...read.unread].flatMap((held) => (held ? [[DictionaryRoutes.pinned(held), held]] : [])),
      );
      for (const [pinned, place] of places) {
        whole.push({ ...place, routes, late });
        this.#app.verbose(`[dictionary] ${late}, opened by import(), loads every module's texts: ${pinned}`);
      }
    }
    return { parts, whole };
  }

  async #ssrImportsAs(discovery: GraphClientEntryDiscovery, pageEntries: PageEntry[]) {
    const { specifier, ssrShell, importsNoSsrPageRenders } = ROOT_LAYOUT_SYSTEM;
    const importsAs = new Map<string, ReadonlyMap<string, string | null>>();
    //? The root layout registers every model's reference; a route loads only those its own server modules hand over.
    const toShell = new Map<string, string | null>([
      [specifier, ssrShell],
      [ModelReference.registrySpecifier(this.#app.name), null],
    ]);
    for (const { key, moduleAbsPath } of pageEntries)
      if (isImplicitRootLayoutKey(key)) importsAs.set(path.resolve(moduleAbsPath), toShell);
    const system = await discovery.resolveImport(specifier, this.#app.cwdPath);
    if (system) importsAs.set(system, new Map(importsNoSsrPageRenders.map((spec) => [spec, null])));
    //? The root layout also imports every store so the server holds them; no route's own render runs through one.
    const stores = StoreBootstrap.serverSpecifiers(this.#app.name).map((spec) => [spec, null] as const);
    const rendering = new Map(importsAs);
    for (const { key, moduleAbsPath } of pageEntries)
      if (isImplicitRootLayoutKey(key)) rendering.set(path.resolve(moduleAbsPath), new Map([...toShell, ...stores]));
    return { importsAs, rendering };
  }

  async #readHandoffs(): Promise<RouteHandoffs | null> {
    if (!this.#target.production || (await StoreBootstrap.scopeOf(this.#app)) !== "page") return null;
    const { workspaceRoot } = this.#app.workspace;
    const scope = `apps/${this.#app.name}`;
    const runtime = await RouteRuntime.read(workspaceRoot, scope).catch(() => null);
    if (!runtime) return null;
    return new RouteHandoffs(workspaceRoot, runtime, await ModelReference.filesOf(workspaceRoot, scope));
  }

  #loadedByRoute(): Omit<RouteModulePreloadsInput, "runtimeChunks"> {
    return {
      entriesByRoute: this.#ssrEntriesByRoute,
      askedByRoute: this.#askedByRoute,
      clientManifest: this.#merged.clientManifest,
      externalsByChunkUrl: this.#externalsByChunkUrl,
      workspaceRoot: this.#app.workspace.workspaceRoot,
    };
  }

  /** The importmap specifiers each route's own chunks import, once `build` has run. */
  vendorsByRoute(): Map<string, string[]> {
    return RouteModulePreloads.vendorsByRoute(this.#loadedByRoute());
  }

  openedByRoute(
    preloads: RouteModulePreloads,
    runtimeLateChunkUrls: ReadonlyMap<string, string[]>,
  ): Record<string, string[]> {
    //? The bundler names an installed package's file by its real path, the discovery by the link it was found through.
    const late = new Map(
      [...runtimeLateChunkUrls, ...this.#lateChunkUrlsByModule].map(([module, urls]) => [
        CsrDevPaths.realpath(module),
        urls,
      ]),
    );
    const byRuntime = [...runtimeLateChunkUrls.keys()].filter((module) => runtimeOpening.test(module));
    const opened = new Map(
      [...this.#ssrEntriesByRoute.keys()].map((routeId) => [
        routeId,
        new Set([...(this.#openedModulesByRoute.get(routeId) ?? []), ...byRuntime]),
      ]),
    );
    return preloads.openedByRoute(opened, (module) => late.get(CsrDevPaths.realpath(module)) ?? []);
  }

  async writeModulePreloads(runtimeChunks: RuntimeChunks): Promise<RouteModulePreloads> {
    const preloads = new RouteModulePreloads({ runtimeChunks, ...this.#loadedByRoute() });
    await this.#writeManifest({ routeIds: this.#routeIds, ...this.#merged, modulePreloads: preloads.table });
    return preloads;
  }

  async #writeManifest(manifest: RoutesManifest) {
    const manifestPath = path.join(path.resolve(this.#artifactDir), "routes-manifest.json");
    await Bun.write(
      manifestPath,
      `${JSON.stringify(
        RoutesManifestArtifactSerializer.serialize(manifest, this.#artifactDir, {
          production: this.#target.production,
        }),
        null,
        2,
      )}\n`,
    );
    return manifestPath;
  }

  async #buildEntries(entries: string[]): Promise<RouteClientBuildResult> {
    if (!this.#discovery) throw new Error("[build-all] client entry discovery is not initialized");
    if (entries.length === 0)
      return {
        manifestDelta: {},
        ssrManifestDelta: { moduleLoading: null, moduleMap: {} },
        newEntries: [],
        clientDeps: [],
      };
    const started = Date.now();
    const delta = await new RouteClientBuilder({
      app: this.#app,
      seeds: [],
      entries,
      knownEntries: this.#knownSet,
      discovery: this.#discovery,
      buildTarget: this.#target,
      entriesByRoute: this.#entriesByRoute,
      sizedEntriesByRoute: this.#ssrEntriesByRoute,
      askedByRoute: this.#askedByRoute,
    }).build();
    this.#app.verbose(`[build-all] bundled ${delta.newEntries.length} entries (${Date.now() - started}ms)`);
    return delta;
  }

  #mergeDelta(delta: RouteClientBuildResult): void {
    Object.assign(this.#merged.clientManifest, delta.manifestDelta);
    Object.assign(this.#merged.ssrManifest.moduleMap, delta.ssrManifestDelta.moduleMap);
    for (const abs of delta.newEntries) this.#knownSet.add(abs);
  }
}
