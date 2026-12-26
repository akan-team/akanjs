import { rename } from "node:fs/promises";
import path from "node:path";
import type { AkanNativeAppId, AkanWebConfig } from "akanjs";
import type { BaseBuildArtifact } from "akanjs/server/buildContract";
import type { BunPlugin } from "bun";
import { resolveSsrPageEntriesForApp } from "../artifact/implicitRootLayout";
import { computeRouteSeedIndex, type RouteSeedIndex, saveRouteSeedIndex } from "../artifact/routeSeedIndex";
import type { App } from "../command";
import type { BuildTarget } from "./buildTarget";
import type { ClientManifest } from "./clientBuildTypes";
import { ClientEntriesBundler } from "./clientEntriesBundler";
import { CssCompiler } from "./cssCompiler";
import { DictionaryAssetBuilder } from "./dictionaryAssetBuilder";
import type { DictionaryLatePart } from "./dictionaryPageLists";
import { FontOptimizer } from "./fontOptimizer";
import { PagesBundleBuilder } from "./pagesBundleBuilder";
import { RouteClientBuilder } from "./routeClientBuilder";
import type { RuntimeChunks } from "./routeModulePreloads";
import { StyleAssets } from "./styleAssets";
import { type VendorEntry, VendorNarrowing } from "./vendorNarrowing";
import type { VendorSpecifier } from "./vendorSpecifiers";

export type BaseBuildPhase = "runtime" | "routes" | "styles" | "dictionary" | "pages" | "total";

export interface BuildSsrBaseArtifactResult {
  artifact: BaseBuildArtifact;
  seedIndex: RouteSeedIndex;
  cssCompiler: CssCompiler;
  optimizedFonts: Awaited<ReturnType<FontOptimizer["optimize"]>>;
  runtimeChunks: RuntimeChunks;
  lateChunkUrlsByModule: ReadonlyMap<string, string[]>;
  phaseMs: Record<BaseBuildPhase, number>;
}

export class SsrBaseArtifactBuilder {
  #app: App;
  #target: BuildTarget;
  #artifactDir: string;
  #absArtifactDir: string;
  #started = Date.now();
  #serverEnv: BunPlugin | undefined;
  #vendorExports: Partial<Record<VendorSpecifier, readonly string[]>>;
  #dictionaryRoutes?: ReadonlyMap<string, readonly string[]>;
  #dictionaryLate?: ReadonlyMap<string, DictionaryLatePart>;
  #vendorsByRoute: ReadonlyMap<string, readonly string[]>;
  #clientManifest: ClientManifest;

  /**
   * `serverEnv`: the build's server env plugin, so the route bundle carries the env files the backend does and no more.
   * `vendorExports`: the only names a vendor entry exports, for a build whose every client module is already bundled.
   * `vendorsByRoute`: the vendors each route's code imports, for a build that joins the runtime files they share.
   * `dictionaryRoutes`: the dictionary groups each route can show, for a build that cuts the page dictionary by route.
   * `dictionaryLate`: the files opened by `import()`, each of which asks for its texts itself.
   * `clientManifest`: the routes' own client files, for a build whose id follows what a tab may hold of it.
   */
  constructor(
    app: App,
    target: BuildTarget,
    {
      serverEnv,
      vendorExports = {},
      vendorsByRoute = new Map(),
      dictionaryRoutes,
      dictionaryLate,
      clientManifest = {},
    }: {
      serverEnv?: BunPlugin;
      vendorExports?: Partial<Record<VendorSpecifier, readonly string[]>>;
      vendorsByRoute?: ReadonlyMap<string, readonly string[]>;
      dictionaryRoutes?: ReadonlyMap<string, readonly string[]>;
      dictionaryLate?: ReadonlyMap<string, DictionaryLatePart>;
      clientManifest?: ClientManifest;
    } = {},
  ) {
    this.#app = app;
    this.#target = target;
    this.#serverEnv = serverEnv;
    this.#vendorExports = vendorExports;
    this.#vendorsByRoute = vendorsByRoute;
    this.#dictionaryRoutes = dictionaryRoutes;
    this.#dictionaryLate = dictionaryLate;
    this.#clientManifest = clientManifest;
    this.#artifactDir = target.artifactDir;
    this.#absArtifactDir = path.resolve(this.#artifactDir);
  }

  //? The web router reads this, so `akan start` writes the whole surface: a native shell asks the dev server for the
  //? CSR page even when the app ships none, and a narrowed dev artifact hands it the SSR page, which cannot run there.
  static servedWeb({ production }: Pick<BuildTarget, "production">, web: AkanWebConfig): AkanWebConfig {
    return production ? web : { ssr: true, csr: true };
  }

  async build(): Promise<BuildSsrBaseArtifactResult> {
    const akanConfig = await this.#app.getConfig();
    const phaseMs = { runtime: 0, routes: 0, styles: 0, dictionary: 0, pages: 0, total: 0 };
    const timed = async <T>(phase: BaseBuildPhase, run: () => Promise<T>): Promise<T> => {
      const started = performance.now();
      try {
        return await run();
      } finally {
        phaseMs[phase] = Math.round(performance.now() - started);
      }
    };
    const {
      rscClientUrl,
      rscRuntimeClientManifest,
      rscRuntimeSsrManifest,
      vendorMap,
      runtimeChunks,
      lateChunkUrlsByModule,
    } = await timed("runtime", () => this.buildRuntimeClientEntries());
    const pageEntries = await timed("routes", async () => {
      const pageKeys = await this.#app.getPageKeys();
      this.#app.verbose(`[base-artifact] discovered ${pageKeys.length} route files under ${this.#app.cwdPath}/page`);
      return await resolveSsrPageEntriesForApp(this.#app, pageKeys);
    });
    const { cssCompiler, optimizedFonts, cssAssets } = await timed("styles", () => this.#buildStyleAssets());
    const {
      assets: dictAssets,
      routes: dictRoutes,
      groups: dictGroups,
    } = await timed("dictionary", () => this.buildDictionaries());
    const pagesBundle = await timed("pages", () =>
      new PagesBundleBuilder(this.#app, this.#target, pageEntries, this.#serverEnv).build(),
    );
    this.#app.verbose(
      `[base-artifact] pages bundle -> ${pagesBundle.bundlePath} (buildId=${pagesBundle.buildId}, splitting=${pagesBundle.splitting}, entry=${pagesBundle.entryBytes} bytes, outputs=${pagesBundle.outputCount}, chunks=${pagesBundle.chunkCount}, total=${pagesBundle.outputBytes} bytes)`,
    );

    const seedIndex = computeRouteSeedIndex(pageEntries);
    const seedIndexPath = await saveRouteSeedIndex(this.#absArtifactDir, seedIndex, {
      production: this.#target.production,
    });
    this.#app.verbose(
      `[base-artifact] route seed index -> ${seedIndexPath} entries=${seedIndex.entries.length} globalLayouts=${seedIndex.globalLayoutFiles.length}`,
    );

    const artifact: BaseBuildArtifact = {
      rscClientUrl,
      rscRuntimeClientManifest,
      rscRuntimeSsrManifest,
      vendorMap,
      cssAssets,
      dictAssets,
      ...(dictRoutes ? { dictRoutes } : {}),
      ...(dictGroups ? { dictGroups } : {}),
      pagesBundlePath: this.#artifactPathOf(pagesBundle.bundlePath),
      pagesBundleBuildId: pagesBundle.buildId,
      domains: [...akanConfig.domains],
      subRoutes: Object.fromEntries(
        Array.from(akanConfig.subRoutes.entries()).map(([basePath, domains]) => [basePath, [...domains]]),
      ),
      basePaths: [...akanConfig.basePaths],
      branches: [...akanConfig.branches],
      i18n: akanConfig.i18n,
      imageConfig: akanConfig.images,
      web: SsrBaseArtifactBuilder.servedWeb(this.#target, akanConfig.web),
      deepLinkAssociations: Object.values(akanConfig.native.targets)
        .filter((target) => (target.deepLinks?.domains?.length ?? 0) > 0)
        .map((target) => ({
          targetName: target.name,
          iosAppId: SsrBaseArtifactBuilder.#appIdOn(target.appId, "ios"),
          androidAppId: SsrBaseArtifactBuilder.#appIdOn(target.appId, "android"),
          domains: target.deepLinks?.domains ?? [],
          iosTeamId: target.ios?.teamId,
          androidSha256CertFingerprints: target.android?.sha256CertFingerprints,
        })),
    };
    if (this.#target.production) artifact.pagesBundleBuildId = this.#contentIdOf(artifact);
    await SsrBaseArtifactBuilder.writeArtifact(this.#absArtifactDir, artifact);
    phaseMs.total = Date.now() - this.#started;
    this.#app.verbose(`[base-artifact] complete in ${phaseMs.total}ms`);

    return { artifact, seedIndex, cssCompiler, optimizedFonts, runtimeChunks, lateChunkUrlsByModule, phaseMs };
  }

  //? A build runs elsewhere than where it was made, so its server reads each path from the artifact's own folder.
  #artifactPathOf<File extends string | undefined>(file: File): File | string {
    if (!file || !this.#target.production) return file;
    return path.relative(this.#absArtifactDir, file).split(path.sep).join("/");
  }

  //? A tab drawn by a build of another id is sent its next page whole, layouts included: a build that wrote the same
  //? files under another clock keeps the id.
  #contentIdOf({ pagesBundleBuildId: _, ...artifact }: BaseBuildArtifact): number {
    return Number(BigInt.asUintN(53, Bun.hash(JSON.stringify([artifact, this.#clientManifest]))));
  }

  //? A dev build worker runs it again for a signal or dictionary save, in a process of its own: `lib/dict.ts` imported
  //? into a long-lived one stays cached after its file changes.
  async buildDictionaries(): ReturnType<DictionaryAssetBuilder["buildAll"]> {
    const akanConfig = await this.#app.getConfig();
    return await new DictionaryAssetBuilder(this.#app, this.#absArtifactDir).buildAll(akanConfig.i18n, {
      splitApi: true,
      routes: this.#dictionaryRoutes,
      late: this.#dictionaryLate,
      everyGroupAlone: !this.#target.production,
    });
  }

  //? Renamed into place, last: a dev backend booted beside this build starts on the file the moment it exists.
  static async writeArtifact(absArtifactDir: string, artifact: BaseBuildArtifact): Promise<void> {
    const artifactPath = path.join(absArtifactDir, "base-artifact.json");
    await Bun.write(`${artifactPath}.tmp`, `${JSON.stringify(artifact, null, 2)}\n`);
    await rename(`${artifactPath}.tmp`, artifactPath);
  }

  async buildRuntimeClientEntries(): Promise<
    Pick<BaseBuildArtifact, "rscClientUrl" | "rscRuntimeClientManifest" | "rscRuntimeSsrManifest"> & {
      vendorMap: Record<VendorSpecifier, string>;
      runtimeChunks: RuntimeChunks;
      lateChunkUrlsByModule: ReadonlyMap<string, string[]>;
    }
  > {
    const akanServerPath = await VendorNarrowing.akanServerPath(this.#app.workspace.workspaceRoot);
    const rscClientEntry = path.resolve(akanServerPath, "browser", "rscClient.tsx");
    const rscSegmentOutletEntry = path.resolve(akanServerPath, "browser", "rscSegmentOutlet.tsx");
    const vendorEntries = VendorNarrowing.entriesIn(akanServerPath);
    const entries = [rscClientEntry, rscSegmentOutletEntry, ...vendorEntries.map((v) => v.absPath)];
    const narrowing = new VendorNarrowing(path.dirname(akanServerPath), this.#vendorExports);
    const clientBundle = await new ClientEntriesBundler({
      app: this.#app,
      entries,
      buildTarget: this.#target,
      entryExports: narrowing.entryExports(vendorEntries),
      routesByEntry: this.#routesByEntry([rscClientEntry, rscSegmentOutletEntry], vendorEntries),
      plugins: await narrowing.plugins(),
    }).bundle();
    const ssrBundle = await new ClientEntriesBundler({
      app: this.#app,
      entries: [rscSegmentOutletEntry],
      ...RouteClientBuilder.resolveSsrClientBundleOptions(this.#target),
      outputSubdir: "client-ssr",
      buildTarget: this.#target,
    }).bundle();
    const rscClientUrl = clientBundle.entryUrlsByAbsPath.get(rscClientEntry) ?? "";
    const rscRuntimeSsrManifest = {
      moduleLoading: null,
      moduleMap: SsrBaseArtifactBuilder.outletModuleMap(
        clientBundle.manifest,
        clientBundle.clientReferenceIdByAbsPath.get(rscSegmentOutletEntry),
        this.#artifactPathOf(ssrBundle.entryOutputAbsByAbsPath.get(rscSegmentOutletEntry)),
      ),
    };
    const vendorMap = Object.fromEntries(
      vendorEntries.map(({ specifier, absPath }) => [specifier, clientBundle.entryUrlsByAbsPath.get(absPath) ?? ""]),
    ) as Record<VendorSpecifier, string>;
    this.#app.verbose(`[base-artifact] rscClientUrl=${rscClientUrl} vendors=${Object.keys(vendorMap).length}`);
    const chunksOf = (absPath: string) => clientBundle.entryChunkUrlsByAbsPath.get(absPath) ?? [];
    return {
      rscClientUrl,
      rscRuntimeClientManifest: SsrBaseArtifactBuilder.outletClientManifest(
        clientBundle.manifest,
        clientBundle.clientReferenceIdByAbsPath.get(rscSegmentOutletEntry),
      ),
      rscRuntimeSsrManifest,
      vendorMap,
      lateChunkUrlsByModule: clientBundle.lateChunkUrlsByModule,
      runtimeChunks: {
        runtime: [...new Set([...chunksOf(rscClientEntry), ...chunksOf(rscSegmentOutletEntry)])],
        vendors: Object.fromEntries(vendorEntries.map(({ specifier, absPath }) => [specifier, chunksOf(absPath)])),
      },
    };
  }

  //? Every route starts the runtime entries; a vendor is loaded where a chunk of the route names it.
  #routesByEntry(runtimeEntries: readonly string[], vendorEntries: readonly VendorEntry[]): Map<string, string[]> {
    const routes = [...this.#vendorsByRoute.keys()];
    if (routes.length === 0) return new Map();
    return new Map([
      ...runtimeEntries.map((entry): [string, string[]] => [entry, routes]),
      ...vendorEntries.map(({ specifier, absPath }): [string, string[]] => [
        absPath,
        routes.filter((route) => this.#vendorsByRoute.get(route)?.includes(specifier)),
      ]),
    ]);
  }

  /** The id `akanjs/server/worker/rscSegmentOutletReference` registers the outlet module's exports under. */
  static readonly outletReferenceId = "pkgs/akanjs/server/browser/rscSegmentOutlet.tsx";

  //? A workspace that installed akanjs builds the outlet module from `node_modules`, while the server refers to it
  //? by its id in the framework's own repo: without these rows a Flight render that draws one of its exports
  //? (`.loading(…, { atPress })`, a `.breakpoint()` watch) fails to find it in the manifest.
  static outletClientManifest(
    manifest: NonNullable<BaseBuildArtifact["rscRuntimeClientManifest"]>,
    outletReferenceId: string | undefined,
  ): NonNullable<BaseBuildArtifact["rscRuntimeClientManifest"]> {
    if (!outletReferenceId || outletReferenceId === SsrBaseArtifactBuilder.outletReferenceId) return manifest;
    const named = Object.entries(manifest)
      .filter(([key, row]) => key === `${outletReferenceId}#${row.name}`)
      .map(([, row]) => [`${SsrBaseArtifactBuilder.outletReferenceId}#${row.name}`, row]);
    return { ...manifest, ...Object.fromEntries(named) };
  }

  /** Every export of the outlet module shares one client id, so each joins that id's row instead of replacing it. */
  static outletModuleMap(
    manifest: NonNullable<BaseBuildArtifact["rscRuntimeClientManifest"]>,
    outletReferenceId: string | undefined,
    ssrOutput: string | undefined,
  ) {
    const moduleMap: Record<string, Record<string, { id: string; chunks: string[]; name: string; async: true }>> = {};
    if (!ssrOutput || !outletReferenceId) return moduleMap;
    for (const [key, row] of Object.entries(manifest)) {
      if (key !== `${outletReferenceId}#${row.name}`) continue;
      moduleMap[row.id] = {
        ...moduleMap[row.id],
        [row.name]: { id: ssrOutput, chunks: [ssrOutput, ssrOutput], name: row.name, async: true },
      };
    }
    return moduleMap;
  }

  async #buildStyleAssets(): Promise<{
    cssCompiler: CssCompiler;
    optimizedFonts: Awaited<ReturnType<FontOptimizer["optimize"]>>;
    cssAssets: BaseBuildArtifact["cssAssets"];
  }> {
    const cssCompiler = new CssCompiler(this.#app);
    const cssByBasePath = await cssCompiler.getCssByBasePath();
    // The style contract (vocabulary closure, WCAG contrast) is enforced by `akan lint`, not by the build.
    const optimizedFonts = await new FontOptimizer(this.#app, this.#target).optimize();
    const { cssAssets } = await StyleAssets.write({
      artifactDir: this.#absArtifactDir,
      minify: this.#target.minify,
      cssByBasePath,
      fontCss: optimizedFonts.css,
      splitFontSrcs: optimizedFonts.splitSrcs,
      importedByBasePath: cssCompiler.importedStylesheetsByBasePath,
      files: cssCompiler.stylesheetFiles,
      warn: (message) => this.#app.logger.warn(message),
    });
    this.#app.verbose(`[base-artifact] wrote ${Object.keys(cssAssets).length} stylesheet(s)`);
    if (optimizedFonts.files.length > 0)
      this.#app.verbose(`[base-artifact] optimized ${optimizedFonts.files.length} font files`);
    return { cssCompiler, optimizedFonts, cssAssets };
  }

  static #appIdOn(appId: AkanNativeAppId, platform: "ios" | "android"): string | null {
    return typeof appId === "string" ? appId : (appId[platform] ?? appId.default ?? null);
  }
}
