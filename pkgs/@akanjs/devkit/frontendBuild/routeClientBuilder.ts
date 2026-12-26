import { mkdir, rm } from "node:fs/promises";
import path from "node:path";
import type {
  BaseBuildArtifact,
  BuildRouteClientResult,
  ClientManifest,
  ClientManifestEntry,
  SsrManifest,
} from "akanjs/server/buildContract";
import { SSR_DEV_CHUNK, SSR_DEV_ID_PREFIX } from "akanjs/server/hmr/csrDevManifest";
import type { BunPlugin } from "bun";
import type { App } from "../command";
import { createBarrelImportsPlugin } from "../transforms/barrelImportsPlugin";
import { ModuleParts } from "../transforms/moduleParts";
import { readModuleSource } from "../transforms/moduleSource";
import { loaderFor } from "../transforms/moduleSyntax";
import { PartModules } from "../transforms/partModules";
import { RouteRuntime } from "../transforms/routeRuntime";
import type { RouteRuntimeBundle } from "../transforms/routeRuntimeGraph";
import { type RouteRuntimeBuildReport, RouteRuntimeReport } from "../transforms/routeRuntimeReport";
import { scanUseClientExports, toClientReferencePath } from "../transforms/rscUseClientTransform";
import { type ClientRuntimeScope, StoreBootstrap } from "../transforms/storeBootstrap";
import { akanjsFileOf } from "../workspace/akanjsFile";
import { BrowserBundlePlugins } from "./browserBundlePlugins";
import { BuildTarget } from "./buildTarget";
import type { AskedExports, ClientBundleTarget, ClientEntryDiscovery, ClientModuleImport } from "./clientBuildTypes";
import { ClientEntriesBundler } from "./clientEntriesBundler";
import { GraphClientEntryDiscovery } from "./clientEntryDiscovery";
import { type ClientBundleRoot, type ClientEntryPart, ClientRouteRoots } from "./clientRouteRoots";
import { CsrDevPaths } from "./csrDevPaths";
import { GeneratedEntry } from "./generatedEntry";
import { RouteRuntimeCheck } from "./routeRuntimeCheck";
import { type NarrowedBuild, RouteRuntimeTrials } from "./routeRuntimeTrials";

const SSR_CLIENT_ALIAS_EXTERNALS = [
  "react",
  "react-dom",
  "react-dom/client",
  "react/jsx-runtime",
  "react/jsx-dev-runtime",
] as const;
const SSR_CLIENT_EXTERNALS = [...SSR_CLIENT_ALIAS_EXTERNALS, "akanjs/fetch"] as const;

export interface BuildRouteClientOptions {
  app: App;
  seeds: string[];
  /** Every route's seeds: a build that runs at all bundles the whole app, since two builds each copy shared modules. */
  graphSeeds?: string[];
  artifact?: BaseBuildArtifact;
  knownEntries?: Set<string>;
  routeId?: string;
  buildTarget?: BuildTarget;
  discovery?: ClientEntryDiscovery;
  /** Pre-resolved client entries: skips discovery and bundles exactly this list. */
  entries?: string[];
  /** Defaults to `registry` under `start`: the browser loads each entry from the SSR dev registry, so only `client-ssr` builds. */
  browser?: "chunks" | "registry";
  /** The entries each route loads: an entry only whole-runtime routes hold keeps the whole runtime too. */
  entriesByRoute?: ReadonlyMap<string, readonly string[]>;
  /** The entries each route loads first, which its size is measured over. Defaults to `entriesByRoute`. */
  sizedEntriesByRoute?: ReadonlyMap<string, readonly string[]>;
  /** The exports each route asks of an entry it loads first; an entry left out, or null, is asked for all of them. */
  askedByRoute?: ReadonlyMap<string, AskedExports>;
  /** Asked before the app's own in the SSR bundle; see `RouteSignals`. */
  ssrPlugins?: BunPlugin[];
}

export interface RouteClientBuildResult extends BuildRouteClientResult {
  /** Registry mode: the entries the manifest rows name, which the SSR dev registry must hold before they are served. */
  registryEntries?: string[];
  /** Chunks mode: the importmap specifiers each browser chunk imports statically. */
  externalsByChunkUrl?: Record<string, string[]>;
  /** Chunks mode: the files an `import()` of a module brings, the ones they import statically included. */
  lateChunkUrlsByModule?: ReadonlyMap<string, string[]>;
  /** The imports of every module the browser loads, or in registry mode of the SSR bundle standing in for it. */
  clientGraph?: ReadonlyMap<string, readonly ClientModuleImport[]>;
  /** The files opened by `import()` that ask for texts of their own, by the id they ask by. */
  lateTexts?: ReadonlyMap<string, string>;
  /** Chunks mode, where the build narrowed any route: what `RouteRuntimeReport.file` now holds. */
  runtimeReport?: RouteRuntimeBuildReport;
}

interface BootstrapEntries {
  buildEntries: string[];
  originalByBuildEntry: Map<string, string>;
  //? Only for an entry built as several: the export names each of its build entries holds.
  namesByBuildEntry?: Map<string, readonly string[]>;
  //? Only where the routes are known: what the browser bundle is entered through instead of the build entries.
  roots?: ClientBundleRoot[];
}

interface WrappedPart extends ClientEntryPart {
  split: boolean;
}

type Narrowed = NarrowedBuild<BootstrapEntries>;

export class RouteClientBuilder {
  #app: App;
  #seeds: string[];
  #graphSeeds?: string[];
  #knownEntries: Set<string>;
  #target: BuildTarget;
  #discovery?: ClientEntryDiscovery;
  #entries?: string[];
  #browser: "chunks" | "registry";
  #entriesByRoute?: ReadonlyMap<string, readonly string[]>;
  #sizedEntriesByRoute?: ReadonlyMap<string, readonly string[]>;
  #askedByRoute?: ReadonlyMap<string, AskedExports>;
  #ssrPlugins: BunPlugin[];
  #plugins: Promise<BrowserBundlePlugins> | null = null;
  readonly #exportNames = new Map<string, string[]>();
  /** By scope and entry: the files standing for it in every bundle of this build that does not keep it whole. */
  readonly #wrapped = new Map<string, WrappedPart[]>();

  constructor(options: BuildRouteClientOptions) {
    this.#app = options.app;
    this.#seeds = options.seeds;
    this.#graphSeeds = options.graphSeeds;
    this.#knownEntries = options.knownEntries ?? new Set<string>();
    this.#target = options.buildTarget ?? BuildTarget.dev(options.app);
    this.#discovery = options.discovery;
    this.#entries = options.entries;
    this.#browser = options.browser ?? (!this.#target.production ? "registry" : "chunks");
    this.#entriesByRoute = options.entriesByRoute;
    this.#sizedEntriesByRoute = options.sizedEntriesByRoute;
    this.#askedByRoute = options.askedByRoute;
    this.#ssrPlugins = options.ssrPlugins ?? [];
  }

  async build(): Promise<RouteClientBuildResult> {
    const discovered = this.#entries ?? (await (await this.#getDiscovery()).discover(this.#seeds));
    if (discovered.every((e) => this.#knownEntries.has(e))) return this.#emptyResult(discovered);
    const entries = this.#graphSeeds
      ? [...new Set([...discovered, ...(await (await this.#getDiscovery()).discover(this.#graphSeeds))])].sort()
      : discovered.filter((e) => !this.#knownEntries.has(e));

    //? Registry mode builds no browser bundle: the SSR bundle has the same entries, exports and imports to read.
    const registry = this.#browser === "registry" ? new CsrDevPaths(this.#app.workspace.workspaceRoot) : null;
    const routeRuntime = registry ? null : await this.#readRouteRuntime();
    if (!registry && !routeRuntime) await rm(path.join(this.#app.cwdPath, RouteRuntimeReport.file), { force: true });
    const ssrEntries = await this.#createBootstrapEntries(entries, "whole");
    //? First: its entries all load the whole runtime, so its graph says which of them a per-route build may narrow.
    const ssrBundle = await this.#buildSsrBundle(ssrEntries);
    const narrowed = routeRuntime
      ? await this.#buildNarrowed(entries, ssrEntries, routeRuntime, {
          importsByModule: ssrBundle.graph.shownByModule ?? ssrBundle.graph.importsByModule,
          entries: entries.map((entry) => path.resolve(entry)),
          entriesByRoute: this.#entriesByRoute,
        })
      : null;
    const trusted = narrowed && this.#check(narrowed) ? narrowed : null;
    const browserEntries = registry ? null : (trusted?.entries ?? ssrEntries);
    const browserBundle =
      trusted?.bundle ?? (browserEntries ? await this.#buildBrowserBundle(browserEntries, null) : null);
    if (trusted?.report) await this.#say(trusted.report);
    //? The last bundle built may be one that was measured and left.
    await trusted?.bundle.writeMetafile?.();
    if (narrowed && !trusted && browserBundle) {
      await rm(path.join(this.#app.cwdPath, RouteRuntimeReport.file), { force: true });
      await RouteRuntimeTrials.removeChunks(narrowed.bundle, browserBundle);
    }
    const referenceBundle = browserBundle ?? ssrBundle;
    const bootstrapEntries = browserEntries ?? ssrEntries;
    const ssrEntryByOriginal = new Map(
      [...ssrEntries.originalByBuildEntry].map(([buildEntry, originalEntry]) => [originalEntry, buildEntry]),
    );

    const acceptedEntries = new Set(entries);
    const routeEntries = new Set(discovered);
    const manifestDelta: ClientManifest = {};
    const ssrModuleMap: SsrManifest["moduleMap"] = {};
    const clientDeps = new Set<string>();
    const clientDepsByEntry: Record<string, string[]> = {};
    for (const [key, bundleRow] of Object.entries(referenceBundle.manifest)) {
      const manifestEntry = RouteClientBuilder.resolveOriginalManifestEntry(
        key,
        bootstrapEntries.originalByBuildEntry,
        referenceBundle.clientReferenceIdByAbsPath,
        this.#app.workspace.workspaceRoot,
      );
      if (!manifestEntry) continue;
      if (!acceptedEntries.has(manifestEntry.originalEntry)) continue;
      const row = registry
        ? RouteClientBuilder.#registryRow(registry, manifestEntry.originalEntry, bundleRow)
        : bundleRow;
      manifestDelta[manifestEntry.key] = row;

      const ssrOutput = ssrBundle.entryOutputAbsByAbsPath.get(
        ssrEntryByOriginal.get(manifestEntry.originalEntry) ?? manifestEntry.buildEntry,
      );
      if (!ssrOutput) continue;

      ssrModuleMap[row.id] ??= {};
      const { name } = manifestEntry;
      ssrModuleMap[row.id][row.name] = { id: ssrOutput, chunks: [ssrOutput, ssrOutput], name, async: true };
    }
    for (const entry of bootstrapEntries.buildEntries) {
      const buildEntry = path.resolve(entry);
      const originalEntry = path.resolve(bootstrapEntries.originalByBuildEntry.get(buildEntry) ?? buildEntry);
      if (!acceptedEntries.has(originalEntry)) continue;
      const deps = new Set<string>(clientDepsByEntry[originalEntry] ?? [originalEntry]);
      for (const dep of referenceBundle.entryDepsByAbsPath.get(buildEntry) ?? []) deps.add(path.resolve(dep));
      const sortedDeps = [...deps].sort();
      clientDepsByEntry[originalEntry] = sortedDeps;
      if (routeEntries.has(originalEntry)) for (const dep of sortedDeps) clientDeps.add(dep);
    }

    return {
      manifestDelta,
      ssrManifestDelta: { moduleLoading: null, moduleMap: ssrModuleMap },
      newEntries: entries.filter((e) => !this.#knownEntries.has(e)),
      discoveredEntries: discovered,
      clientDeps: [...clientDeps].sort(),
      clientDepsByEntry,
      ...(registry ? { registryEntries: [...acceptedEntries].sort() } : {}),
      ...(browserBundle
        ? {
            externalsByChunkUrl: Object.fromEntries(browserBundle.externalsByChunkUrl),
            lateChunkUrlsByModule: browserBundle.lateChunkUrlsByModule,
          }
        : {}),
      clientGraph: referenceBundle.graph.shownByModule ?? referenceBundle.graph.importsByModule,
      ...(referenceBundle.graph.lateTexts?.size ? { lateTexts: referenceBundle.graph.lateTexts } : {}),
      ...(trusted?.report ? { runtimeReport: trusted.report } : {}),
    };
  }

  static #registryRow(paths: CsrDevPaths, entry: string, row: ClientManifestEntry): ClientManifestEntry {
    return {
      id: `${SSR_DEV_ID_PREFIX}${paths.idOf(entry)}`,
      chunks: [SSR_DEV_CHUNK, SSR_DEV_CHUNK],
      name: row.name,
      async: true,
    };
  }

  async #getDiscovery(): Promise<ClientEntryDiscovery> {
    this.#discovery ??= await GraphClientEntryDiscovery.create(this.#app);
    return this.#discovery;
  }

  #emptyResult(discoveredEntries: string[] = []): RouteClientBuildResult {
    return {
      manifestDelta: {},
      ssrManifestDelta: { moduleLoading: null, moduleMap: {} },
      newEntries: [],
      discoveredEntries,
      clientDeps: [],
      clientDepsByEntry: {},
    };
  }

  async #readRouteRuntime(): Promise<RouteRuntime | null> {
    const { name } = this.#app;
    const whole = (why: string, first = "Run") => {
      this.#app.logger.warn(
        `[client-runtime] ${why}, so every page of this build loads the whole client runtime, not only what it uses. ${first} \`akan sync ${name}\` and build again.`,
      );
      return null;
    };
    const missing = `the per-module runtime files of ${name} or a lib it mounts are missing`;
    if ((await StoreBootstrap.scopeOf(this.#app)) !== "page") return whole(missing);
    try {
      return (
        (await RouteRuntime.read(this.#app.workspace.workspaceRoot, `apps/${name}`, { isStill: true })) ??
        whole(missing)
      );
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error);
      return whole(`the modules of ${name} or a lib it mounts could not be read (${reason})`, "Fix that, then run");
    }
  }

  async #buildNarrowed(
    entries: string[],
    whole: BootstrapEntries,
    runtime: RouteRuntime,
    planned: RouteRuntimeBundle,
  ): Promise<Narrowed> {
    const bundleOf = async (routeRuntime: RouteRuntime, kept: ReadonlySet<string>, outputSubdir?: string) => {
      const started = Date.now();
      const browserEntries = await this.#createBootstrapEntries(entries, "page", { kept, whole });
      const bundle = await this.#buildBrowserBundle(browserEntries, routeRuntime, outputSubdir);
      this.#app.verbose(`[client-runtime] bundled ${outputSubdir ?? "client"} (${Date.now() - started}ms)`);
      return { entries: browserEntries, kept, bundle, runtime: routeRuntime };
    };
    const routes = this.#entriesByRoute;
    if (!routes) return await bundleOf(runtime, runtime.plan(planned));
    return await new RouteRuntimeTrials<BootstrapEntries>({
      app: this.#app,
      artifactDir: this.#target.artifactDir,
      planned,
      routes,
      bundleOf,
      sizedEntries: (built) => this.#sizedBuildEntries(built),
    }).run(runtime);
  }

  async #say(report: RouteRuntimeBuildReport) {
    await RouteRuntimeReport.write(this.#app.cwdPath, report);
    for (const route of report.notSmaller) this.#app.verbose(`[client-runtime] not smaller per module: ${route}`);
    for (const route of report.refused ?? [])
      this.#app.verbose(`[client-runtime] larger with the whole runtime here: ${route}`);
    for (const route of report.perModule) this.#app.verbose(`[client-runtime] per module: ${route}`);
  }

  #sizedBuildEntries(entries: BootstrapEntries): Map<string, string[]> {
    const buildEntriesOf = RouteClientBuilder.#buildEntriesOf(entries);
    return new Map(
      [...(this.#sizedEntriesByRoute ?? this.#entriesByRoute ?? [])].map(([route, held]) => {
        const asked = this.#askedByRoute?.get(route);
        return [route, held.flatMap((entry) => buildEntriesOf(entry, asked?.get(path.resolve(entry))))];
      }),
    );
  }

  //? An entry built as several answers with the ones holding a name asked, and with all of them asked for none.
  static #buildEntriesOf({ originalByBuildEntry, namesByBuildEntry }: BootstrapEntries) {
    const built = new Map<string, { buildEntry: string; names?: readonly string[] }[]>();
    for (const [buildEntry, original] of originalByBuildEntry)
      built.getOrInsert(original, []).push({ buildEntry, names: namesByBuildEntry?.get(buildEntry) });
    return (entry: string, asked?: readonly string[] | null): string[] => {
      const held = built.get(path.resolve(entry));
      if (!held) return [path.resolve(entry)];
      return held
        .filter(({ names }) => !asked || !names || names.some((name) => asked.includes(name)))
        .map(({ buildEntry }) => buildEntry);
    };
  }

  #check({ entries, kept, bundle, runtime: routeRuntime }: Narrowed): boolean {
    const { workspaceRoot } = this.#app.workspace;
    const buildEntriesOf = RouteClientBuilder.#buildEntriesOf(entries);
    const check = new RouteRuntimeCheck(workspaceRoot, bundle.graph, {
      entries: new Map([...entries.originalByBuildEntry].filter(([, entry]) => !kept.has(entry))),
      wholeReaders: routeRuntime.wholeReaders,
      wholeConstantReaders: routeRuntime.wholeConstantReaders,
      routes: new Map(
        [...(this.#entriesByRoute ?? [])].map(([route, held]) => [
          route,
          held.flatMap((entry) => buildEntriesOf(entry)),
        ]),
      ),
    });
    const { refusal, repeated } = check;
    if (refusal) {
      this.#app.logger.warn(refusal);
      return false;
    }
    if (repeated.length === 0) return true;
    const more = repeated.length - RouteRuntimeCheck.shown;
    this.#app.logger.warn(
      [
        `[client-runtime] a page keeping the whole runtime loads a piece of what that runtime already holds:`,
        ...repeated.slice(0, RouteRuntimeCheck.shown).map((line) => `  - ${line}`),
        ...(more > 0 ? [`  - and ${more} more`] : []),
      ].join("\n"),
    );
    return true;
  }

  async #buildBrowserBundle(
    bootstrapEntries: BootstrapEntries,
    routeRuntime: RouteRuntime | null,
    outputSubdir?: string,
  ) {
    const reactFastRefresh = process.env.AKAN_REACT_FAST_REFRESH !== "0";
    this.#plugins ??= BrowserBundlePlugins.of(this.#app, {
      buildTarget: this.#target,
      pipeAfter: reactFastRefresh ? RouteClientBuilder.normalizeNamedDefaultFunctionForFastRefresh : undefined,
    });
    const plugins = await this.#plugins;
    return new ClientEntriesBundler({
      app: this.#app,
      entries: bootstrapEntries.buildEntries,
      roots: bootstrapEntries.roots,
      plugins: plugins.of(routeRuntime),
      external: plugins.external,
      buildTarget: this.#target,
      reactFastRefresh,
      ...(outputSubdir ? { outputSubdir } : {}),
    }).bundle();
  }

  async #buildSsrBundle(bootstrapEntries: BootstrapEntries) {
    return new ClientEntriesBundler({
      app: this.#app,
      entries: bootstrapEntries.buildEntries,
      plugins: [...this.#ssrPlugins, await createBarrelImportsPlugin(this.#app)],
      ...RouteClientBuilder.resolveSsrClientBundleOptions(this.#target),
      outputSubdir: "client-ssr",
      buildTarget: this.#target,
    }).bundle();
  }

  //? `narrowed.kept`: an entry keeping the whole runtime is the same file a build of every page on it bundles.
  async #createBootstrapEntries(
    entries: string[],
    scope: ClientRuntimeScope,
    narrowed?: { kept: ReadonlySet<string>; whole: BootstrapEntries },
  ): Promise<BootstrapEntries> {
    if (!(await Bun.file(path.join(this.#app.cwdPath, "lib", "st.ts")).exists())) {
      return { buildEntries: entries, originalByBuildEntry: new Map() };
    }
    const wholeByOriginal = new Map(
      [...(narrowed?.whole.originalByBuildEntry ?? [])].map(([buildEntry, original]) => [original, buildEntry]),
    );

    const dirName = scope === "page" ? "client-entry-bootstrap-route" : "client-entry-bootstrap";
    const outdir = path.join(this.#app.cwdPath, ".akan", "generated", dirName);
    await mkdir(outdir, { recursive: true });

    const originalByBuildEntry = new Map<string, string>();
    const namesByBuildEntry = new Map<string, readonly string[]>();
    const parts = entries.flatMap((entry): WrappedPart[] => {
      const absEntry = path.resolve(entry);
      const whole = narrowed?.kept.has(absEntry) ? wholeByOriginal.get(absEntry) : undefined;
      return whole
        ? [{ entry: absEntry, names: this.#exportNamesOf(absEntry), file: whole, split: false }]
        : this.#wrapped.getOrInsertComputed(`${scope}\n${absEntry}`, () => this.#wrap(absEntry, scope, outdir));
    });
    for (const { file, entry, names, split } of parts) {
      originalByBuildEntry.set(path.resolve(file), entry);
      if (split) namesByBuildEntry.set(path.resolve(file), names);
    }
    const first = this.#isByExport(scope) ? (this.#sizedEntriesByRoute ?? this.#entriesByRoute) : undefined;
    return {
      buildEntries: parts.map(({ file }) => file),
      originalByBuildEntry,
      namesByBuildEntry,
      ...(first
        ? { roots: ClientRouteRoots.plan(parts, { first, all: this.#entriesByRoute, asked: this.#askedByRoute }) }
        : {}),
    };
  }

  #isByExport(scope: ClientRuntimeScope) {
    return scope === "page" && this.#target.production;
  }

  #exportNamesOf(absEntry: string): string[] {
    return this.#exportNames.getOrInsertComputed(absEntry, () =>
      scanUseClientExports(readModuleSource(absEntry), absEntry, this.#app.workspace.workspaceRoot),
    );
  }

  #wrap(absEntry: string, scope: ClientRuntimeScope, outdir: string): WrappedPart[] {
    const exportNames = this.#exportNamesOf(absEntry);
    const hash = Bun.hash(
      `${this.#app.name}\n${toClientReferencePath(absEntry, this.#app.workspace.workspaceRoot)}`,
    ).toString(36);
    const base = path.basename(absEntry).replace(/[^A-Za-z0-9._-]/g, "_");
    const groups =
      this.#isByExport(scope) && PartModules.splits(this.#app.workspace.workspaceRoot, absEntry)
        ? RouteClientBuilder.#exportGroups(readModuleSource(absEntry), absEntry, exportNames)
        : [exportNames];
    return groups.map((names, index) => {
      const file = path.join(outdir, `${base}-${hash}${groups.length > 1 ? `-${index}` : ""}.tsx`);
      GeneratedEntry.write(
        file,
        RouteClientBuilder.createStoreBootstrapEntrySource({
          appName: this.#app.name,
          originalEntry: absEntry,
          exportNames: [...names],
          scope,
        }),
      );
      return { entry: absEntry, names, file, split: groups.length > 1 };
    });
  }

  //? Names one part of the file holds share a build entry. The parts are read from the file as written, and a bundle
  //? may place a name elsewhere after its rewrites: then a build entry only loads more than the names it holds need.
  static #exportGroups(source: string, absEntry: string, names: string[]): string[][] {
    const parts = names.length > 0 ? ModuleParts.read(source, absEntry) : null;
    if (!parts) return [names];
    const groups = new Map<string, string[]>();
    for (const name of names) groups.getOrInsert(parts.partOf(name) ?? "", []).push(name);
    return [...groups.values()];
  }

  static normalizeNamedDefaultFunctionForFastRefresh(
    source: string,
    { path: filePath }: { path?: string } = {},
  ): string | null {
    const declared = RouteClientBuilder.#declaredNamedDefaultFunctions(source, filePath);
    if (declared.length === 0) return null;
    let next = "";
    let cursor = 0;
    for (const { index, text, lineStart, indent, asyncKeyword, name } of declared) {
      next += `${source.slice(cursor, index)}${lineStart}${indent}${asyncKeyword}function ${name}`;
      cursor = index + text.length;
    }
    next += source.slice(cursor);
    return `${next}\n${declared.map(({ name }) => `export default ${name};`).join("\n")}\n`;
  }

  //? The pattern also matches inside strings and comments (a docs page quoting code), so every candidate is renamed to
  //? a probe export and only the ones the parser reports as exports are declarations.
  static #declaredNamedDefaultFunctions(source: string, filePath?: string) {
    const candidates = [
      ...source.matchAll(/(^|\n)([^\S\n]*)export\s+default\s+(async\s+)?function\s+([A-Za-z_$][\w$]*)(?=\s*(?:<|\())/g),
    ].map((match) => ({
      index: match.index,
      text: match[0],
      lineStart: match[1] ?? "",
      indent: match[2] ?? "",
      asyncKeyword: match[3] ?? "",
      name: match[4] ?? "",
    }));
    if (candidates.length === 0) return [];
    const probeName = (idx: number) => `__akanNamedDefault${idx}`;
    let probe = "";
    let cursor = 0;
    candidates.forEach(({ index, text, lineStart, indent, asyncKeyword }, idx) => {
      probe += `${source.slice(cursor, index)}${lineStart}${indent}export ${asyncKeyword}function ${probeName(idx)}`;
      cursor = index + text.length;
    });
    probe += source.slice(cursor);
    const exported = RouteClientBuilder.#scanExports(probe, filePath);
    return candidates.filter((_, idx) => exported.has(probeName(idx)));
  }

  static #scanExports(source: string, filePath?: string): Set<string> {
    try {
      return new Set(new Bun.Transpiler({ loader: filePath ? loaderFor(filePath) : "tsx" }).scan(source).exports);
    } catch {
      // Unparseable source is left alone, so the bundler reports its syntax error at the real line.
      return new Set();
    }
  }

  static resolveSsrClientRuntimeAliases(workspaceRoot: string): Record<string, string> {
    const serverEntry = RouteClientBuilder.resolveAkanServerEntry(workspaceRoot);
    return { [Bun.resolveSync("akanjs/fetch", serverEntry)]: "akanjs/fetch" };
  }

  // `target: "bun"` is load-bearing: a `browser` export condition can touch `document` at module scope mid-SSR, and
  // Bun's `conditions` only add to the target's defaults, so the target itself must say server.
  static resolveSsrClientBundleOptions({
    production,
    workspaceRoot,
  }: Pick<BuildTarget, "production" | "workspaceRoot">): {
    target: ClientBundleTarget;
    external: readonly string[];
    externalSubpaths?: readonly string[];
    externalAliases?: Record<string, string>;
  } {
    if (!production) {
      return {
        target: "bun",
        external: SSR_CLIENT_EXTERNALS,
        externalSubpaths: ["akanjs/fetch"],
        externalAliases: RouteClientBuilder.resolveSsrClientRuntimeAliases(workspaceRoot),
      };
    }

    return { target: "bun", external: SSR_CLIENT_ALIAS_EXTERNALS };
  }

  static resolveAkanServerEntry(workspaceRoot: string): string {
    return akanjsFileOf(workspaceRoot, "akanjs/server") ?? path.resolve(import.meta.dir, "../../../server/index.ts");
  }

  static createStoreBootstrapEntrySource(args: {
    appName: string;
    originalEntry: string;
    exportNames: string[];
    scope?: ClientRuntimeScope;
  }): string {
    const originalEntry = JSON.stringify(path.resolve(args.originalEntry));
    const namedExports = args.exportNames.filter((name) => name !== "default");
    const lines = [
      ...StoreBootstrap.importLines(args.appName, args.scope),
      ...(namedExports.length > 0 ? [`export { ${namedExports.join(", ")} } from ${originalEntry};`] : []),
    ];
    if (args.exportNames.includes("default")) lines.push(`export { default } from ${originalEntry};`);
    return `${lines.join("\n")}\n`;
  }

  static resolveOriginalManifestEntry(
    manifestKey: string,
    originalByBuildEntry: Map<string, string>,
    clientReferenceIdByBuildEntry: Map<string, string> = new Map(),
    workspaceRoot = process.cwd(),
  ): { buildEntry: string; originalEntry: string; name: string; key: string } | null {
    const hashIdx = manifestKey.lastIndexOf("#");
    if (hashIdx < 0) return null;
    const buildReferenceId = manifestKey.slice(0, hashIdx);
    const name = manifestKey.slice(hashIdx + 1);
    const buildEntry =
      [...clientReferenceIdByBuildEntry.entries()].find(([, referenceId]) => referenceId === buildReferenceId)?.[0] ??
      buildReferenceId;
    const originalEntry = originalByBuildEntry.get(buildEntry) ?? buildEntry;
    const originalReferenceId = toClientReferencePath(originalEntry, workspaceRoot);
    return { buildEntry, originalEntry, name, key: `${originalReferenceId}#${name}` };
  }
}
