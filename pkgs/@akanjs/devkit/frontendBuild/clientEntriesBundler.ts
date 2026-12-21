import fs from "node:fs";
import path from "node:path";
import type { SsrManifest, SsrManifestEntry } from "akanjs/server/buildContract";
import type { BunPlugin } from "bun";
import { ModuleParts } from "../transforms/moduleParts";
import { readModuleSource } from "../transforms/moduleSource";
import { scanUseClientExports, toClientReferencePath } from "../transforms/rscUseClientTransform";
import { BuildMetafile } from "./buildMetafile";
import { BuildTarget } from "./buildTarget";
import { allowsFastRefresh } from "./bundleDefine";
import {
  type BundleClientEntriesInternalOptions,
  type BundleClientEntriesResult,
  CLIENT_BUNDLE_NAMING,
  type ClientBundleGraph,
  type ClientBundleTarget,
  type ClientLinkedInput,
  type ClientManifest,
  type ClientModuleImport,
  type MetafileInput,
  type MetafileOutput,
  type OpaqueEntryAliases,
} from "./clientBuildTypes";
import { WorkerChunks } from "./workerChunks";

export class ClientEntriesBundler {
  #app: BundleClientEntriesInternalOptions["app"];
  #entries: string[];
  #plugins: BunPlugin[];
  #external: readonly string[];
  #externalSubpaths: readonly string[];
  #externalAliases: Partial<Record<string, string>>;
  #entryExports: Partial<Record<string, readonly string[]>>;
  #buildTarget: BuildTarget;
  #target: ClientBundleTarget;
  #outputSubdir: string;
  #reactFastRefresh: boolean;
  #outdir: string;
  #servePrefix: string;
  #manifest: ClientManifest = {};
  #ssrManifest: SsrManifest = { moduleLoading: null, moduleMap: {} };
  #entryUrlsByAbsPath = new Map<string, string>();
  #entryOutputAbsByAbsPath = new Map<string, string>();
  #entryDepsByAbsPath = new Map<string, string[]>();
  #entryChunkUrlsByAbsPath = new Map<string, string[]>();
  #clientReferenceIdByAbsPath = new Map<string, string>();
  #opaqueEntries: OpaqueEntryAliases | null = null;
  #metafileOutputsByAbs = new Map<string, MetafileOutput>();
  #metafileInputs: Record<string, MetafileInput> = {};

  constructor(options: BundleClientEntriesInternalOptions) {
    this.#app = options.app;
    this.#entries = options.entries;
    this.#plugins = options.plugins ?? [];
    this.#external = options.external ?? [];
    this.#externalSubpaths = options.externalSubpaths ?? [];
    this.#externalAliases = options.externalAliases ?? {};
    this.#entryExports = options.entryExports ?? {};
    this.#buildTarget = options.buildTarget ?? BuildTarget.dev(options.app);
    this.#target = options.target ?? "browser";
    this.#outputSubdir = options.outputSubdir ?? "client";
    this.#reactFastRefresh = options.reactFastRefresh ?? false;
    const artifactDir = this.#buildTarget.artifactDir;
    this.#outdir = `${artifactDir}/${this.#outputSubdir}`;
    this.#servePrefix = `/_akan/${this.#outputSubdir}`;
  }

  async bundle(): Promise<BundleClientEntriesResult> {
    const akanConfig = await this.#app.getConfig();
    this.#opaqueEntries = await this.#createOpaqueEntryAliases();
    const define = this.#buildTarget.define("ssr");
    const result = await Bun.build({
      entrypoints: this.#opaqueEntries.entries,
      outdir: this.#outdir,
      splitting: true,
      target: this.#target,
      format: "esm",
      naming: CLIENT_BUNDLE_NAMING,
      metafile: true,
      define,
      development: this.#buildTarget.development,
      conditions: this.#buildTarget.conditions,
      minify: this.#buildTarget.minify,
      optimizeImports: akanConfig.optimizeImports,
      reactFastRefresh:
        !this.#buildTarget.production &&
        this.#outputSubdir === "client" &&
        this.#reactFastRefresh &&
        allowsFastRefresh(define),
      plugins:
        this.#external.length > 0 || this.#externalSubpaths.length > 0 || Object.keys(this.#externalAliases).length > 0
          ? [...this.#plugins, this.#createExternalSpecifiersPlugin()]
          : this.#plugins,
    });
    if (!result.success) throw new AggregateError(result.logs, "[ClientEntriesBundler] Bun.build failed");
    await this.#rewriteExternalImportSpecifiers(result.outputs);

    const metafile = result.metafile;
    if (!metafile) throw new Error("[ClientEntriesBundler] metafile is missing");
    const metafileDir = BuildMetafile.dirOf(this.#app.workspace.workspaceRoot, this.#app.cwdPath);
    if (metafileDir) await BuildMetafile.write(metafileDir, this.#outputSubdir, metafile);

    this.#metafileOutputsByAbs = new Map<string, MetafileOutput>(
      Object.entries(metafile.outputs).map(([k, v]) => [this.#absFromOutdir(k), v as MetafileOutput]),
    );
    this.#metafileInputs = metafile.inputs as Record<string, MetafileInput>;
    if (this.#target === "browser") await this.#sealWorkerChunks();

    for (const artifact of result.outputs.filter((a) => a.kind === "entry-point"))
      this.#addEntryArtifact(artifact.path);
    this.#assertNarrowedExports();

    return {
      manifest: this.#manifest,
      ssrManifest: this.#ssrManifest,
      entryUrlsByAbsPath: this.#entryUrlsByAbsPath,
      entryOutputAbsByAbsPath: this.#entryOutputAbsByAbsPath,
      entryDepsByAbsPath: this.#entryDepsByAbsPath,
      entryChunkUrlsByAbsPath: this.#entryChunkUrlsByAbsPath,
      externalsByChunkUrl: this.#collectExternalsByChunkUrl(),
      clientReferenceIdByAbsPath: this.#clientReferenceIdByAbsPath,
      graph: this.#graph(),
    };
  }

  async #sealWorkerChunks(): Promise<void> {
    const entries = new Set(this.#opaqueEntries?.entries.map((entry) => path.resolve(entry)));
    const sealed = await WorkerChunks.seal(
      this.#metafileOutputsByAbs,
      entries,
      (entryPoint) => this.#absFromEntryPoint(entryPoint),
      {
        outdir: this.#outdir,
        define: this.#buildTarget.define("ssr"),
        development: this.#buildTarget.development,
        conditions: this.#buildTarget.conditions,
        minify: this.#buildTarget.minify,
      },
    );
    for (const chunk of sealed) {
      const info = this.#metafileOutputsByAbs.get(chunk);
      if (info) this.#metafileOutputsByAbs.set(chunk, { ...info, imports: [] });
    }
  }

  #graph(): ClientBundleGraph {
    const absByInput = new Map<string, string>();
    const absOf = (input: string) => {
      const known = absByInput.get(input);
      if (known) return known;
      const abs = this.#absFromEntryPoint(input);
      absByInput.set(input, abs);
      return abs;
    };
    const importsByModule = new Map<string, ClientModuleImport[]>();
    const linkedByInput = new Map<string, ClientLinkedInput>();
    for (const [input, { imports = [] }] of Object.entries(this.#metafileInputs)) {
      const module = absOf(input);
      const own = imports
        .filter((imported) => !imported.external)
        .map((imported) => ({ path: absOf(imported.path), lazy: imported.kind === "dynamic-import" }))
        .filter((imported) => imported.path !== module);
      linkedByInput.set(input, { module, imports: own, chunks: [] });
      const held = importsByModule.getOrInsert(module, []);
      for (const imported of own)
        if (!held.some((known) => known.path === imported.path && known.lazy === imported.lazy)) held.push(imported);
    }
    const chunksByModule = new Map<string, string[]>();
    const importsByChunk = new Map<string, string[]>();
    for (const [chunk, info] of this.#metafileOutputsByAbs) {
      if (!chunk.endsWith(".js")) continue;
      for (const input of Object.keys(info.inputs ?? {})) {
        const chunks = chunksByModule.getOrInsert(absOf(input), []);
        if (!chunks.includes(chunk)) chunks.push(chunk);
        linkedByInput.get(input)?.chunks.push(chunk);
      }
      importsByChunk.set(
        chunk,
        info.imports
          .filter((imported) => imported.kind !== "dynamic-import" && imported.path.endsWith(".js"))
          .map((imported) => this.#absFromOutdir(imported.path)),
      );
    }
    return { importsByModule, chunksByModule, importsByChunk, linked: [...linkedByInput.values()] };
  }

  async #createOpaqueEntryAliases(): Promise<OpaqueEntryAliases> {
    const aliasDir = path.join(this.#app.cwdPath, ".akan", "generated", "client-entry-alias", this.#outputSubdir);
    fs.mkdirSync(aliasDir, { recursive: true });
    const originalByAlias = new Map<string, string>();
    const aliasedEntries = await Promise.all(
      this.#entries.map(async (entry) => {
        const absEntry = path.resolve(entry);
        const narrowed = this.#entryExports[absEntry];
        //? `akan build` and `akan start` share this directory, so a narrowed alias never takes the whole one's file.
        const key = `${this.#app.name}\n${this.#outputSubdir}\n${absEntry}${narrowed ? "\nnarrowed" : ""}`;
        const aliasPath = path.join(aliasDir, `${Bun.hash(key).toString(36)}.tsx`);
        fs.writeFileSync(
          aliasPath,
          narrowed
            ? ClientEntriesBundler.narrowedAliasSource(absEntry, narrowed)
            : this.#createOpaqueEntryAliasSource(absEntry, await this.#scanEntryExportNames(absEntry)),
        );
        originalByAlias.set(path.resolve(aliasPath), absEntry);
        return aliasPath;
      }),
    );
    return { entries: aliasedEntries, originalByAlias, aliasDir };
  }

  #createOpaqueEntryAliasSource(absEntry: string, exportNames: string[]): string {
    const entryLit = JSON.stringify(path.resolve(absEntry));
    if (exportNames.length === 0) return `export * from ${entryLit};\n`;
    const namedExports = exportNames.filter((name) => name !== "default");
    const lines = namedExports.length > 0 ? [`export { ${namedExports.join(", ")} } from ${entryLit};`] : [];
    if (exportNames.includes("default")) lines.push(`export { default } from ${entryLit};`);
    return `${lines.join("\n")}\n`;
  }

  //? `export {} from` still loads the entry, so a module only ever imported for its side effects keeps them.
  static narrowedAliasSource(absEntry: string, names: readonly string[]): string {
    const list = names.length > 0 ? `{ ${names.join(", ")} }` : "{}";
    return `export ${list} from ${JSON.stringify(path.resolve(absEntry))};\n`;
  }

  //? Bun silently drops a name `export { … } from` cannot find behind an `export *`.
  #assertNarrowedExports(): void {
    const missing = Object.entries(this.#entryExports).flatMap(([absEntry, names = []]) => {
      const absOut = this.#entryOutputAbsByAbsPath.get(absEntry);
      if (!absOut) return [`${path.basename(absEntry)}: no output`];
      const exported = new Set(this.#metafileOutputsByAbs.get(absOut)?.exports);
      const absent = names.filter((name) => !exported.has(name));
      return absent.length > 0 ? [`${path.basename(absEntry)}: ${absent.join(", ")}`] : [];
    });
    if (missing.length > 0)
      throw new Error(
        `[ClientEntriesBundler] client code imports names its vendor does not export (${missing.join("; ")})`,
      );
  }

  async #scanEntryExportNames(absEntry: string): Promise<string[]> {
    return scanUseClientExports(readModuleSource(absEntry), absEntry, this.#app.workspace.workspaceRoot);
  }

  // `onResolve` rather than `Bun.build({ external })`, so macro-time imports still resolve normally.
  #createExternalSpecifiersPlugin(): BunPlugin {
    const set = new Set(this.#external);
    const subpathSet = new Set(this.#externalSubpaths);
    const aliases = this.#externalAliases;
    const specifiers = [...new Set([...this.#external, ...this.#externalSubpaths, ...Object.keys(aliases)])];
    const escaped = specifiers.map((s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
    const filter = new RegExp(`^(${escaped.join("|")})(?:/.*)?$`);
    return {
      name: "akan-externalize-specifiers",
      setup(build) {
        build.onResolve({ filter }, (args) => {
          const alias = aliases[args.path];
          if (alias) return { path: alias, external: true };
          if (!ClientEntriesBundler.#matchesExternalSpecifier(args.path, set, subpathSet)) return undefined;
          return { path: args.path, external: true };
        });
      },
    };
  }

  static #matchesExternalSpecifier(
    specifier: string,
    exactExternals: Set<string>,
    subpathExternals: Set<string>,
  ): boolean {
    if (exactExternals.has(specifier) || subpathExternals.has(specifier)) return true;
    for (const external of subpathExternals) if (specifier.startsWith(`${external}/`)) return true;
    return false;
  }

  async #rewriteExternalImportSpecifiers(outputs: Bun.BuildOutput["outputs"]): Promise<void> {
    if (Object.keys(this.#externalAliases).length === 0) return;
    await Promise.all(
      outputs
        .filter((output) => output.path.endsWith(".js"))
        .map(async (output) => {
          const source = readModuleSource(output.path);
          const rewritten = ClientEntriesBundler.rewriteExternalImportSpecifiers(source, this.#externalAliases);
          if (rewritten !== source) fs.writeFileSync(output.path, rewritten);
        }),
    );
  }

  static rewriteExternalImportSpecifiers(source: string, aliases: Partial<Record<string, string>>): string {
    let rewritten = source;
    for (const [specifier, alias] of Object.entries(aliases)) {
      if (!alias) continue;
      const escaped = specifier.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      rewritten = rewritten
        .replace(new RegExp(`(\\bfrom\\s*["'])${escaped}(["'])`, "g"), (_match, prefix, suffix) => {
          return `${prefix}${alias}${suffix}`;
        })
        .replace(new RegExp(`(\\bimport\\s*["'])${escaped}(["'])`, "g"), (_match, prefix, suffix) => {
          return `${prefix}${alias}${suffix}`;
        });
    }
    return rewritten;
  }

  #toServeUrl(absOutPath: string): string {
    const rel = path.relative(this.#outdir, absOutPath).split(path.sep).join("/");
    return `${this.#servePrefix}/${rel}`;
  }

  // Bun's metafile paths are relative to `outdir`, while entry points are relative to build cwd.
  #absFromOutdir(p: string): string {
    return path.isAbsolute(p) ? p : path.resolve(this.#outdir, p);
  }

  //? A file taken apart by export is linked as several inputs, each named by the file's path and its part.
  #absFromEntryPoint(input: string): string {
    const p = input.replace(ModuleParts.specifier, "");
    if (path.isAbsolute(p)) return path.resolve(p);
    const candidates = [path.resolve(process.cwd(), p), path.resolve(this.#app.cwdPath, p)];
    return candidates.find((candidate) => fs.existsSync(candidate)) ?? candidates[0];
  }

  // Walk only static chunk imports. Dynamic imports stay lazy and outside eager manifest chunks.
  #collectChunkUrls(absOutPath: string, visited = new Set<string>()): string[] {
    if (visited.has(absOutPath)) return [];
    visited.add(absOutPath);
    const info = this.#metafileOutputsByAbs.get(absOutPath);
    if (!info) return [this.#toServeUrl(absOutPath)];
    const urls: string[] = [this.#toServeUrl(absOutPath)];
    for (const imp of info.imports) {
      if (imp.kind === "dynamic-import") continue;
      const absImp = this.#absFromOutdir(imp.path);
      if (!absImp.endsWith(".js")) continue;
      urls.push(...this.#collectChunkUrls(absImp, visited));
    }
    return urls;
  }

  //? Bun's metafile lists an external import on the input that wrote it, never on the output chunk.
  #collectExternalsByChunkUrl(): Map<string, string[]> {
    const externalsByChunkUrl = new Map<string, string[]>();
    if (!this.#buildTarget.production || this.#target !== "browser") return externalsByChunkUrl;
    for (const [absOut, info] of this.#metafileOutputsByAbs) {
      if (!absOut.endsWith(".js")) continue;
      const externals = new Set<string>();
      for (const input of Object.keys(info.inputs ?? {}))
        for (const imp of this.#metafileInputs[input]?.imports ?? [])
          if (imp.external && imp.kind !== "dynamic-import" && !/^[./]/.test(imp.path)) externals.add(imp.path);
      externalsByChunkUrl.set(this.#toServeUrl(absOut), [...externals].sort());
    }
    return externalsByChunkUrl;
  }

  #collectClientDeps(absOutPath: string, visited = new Set<string>()): Set<string> {
    if (visited.has(absOutPath)) return new Set();
    visited.add(absOutPath);
    const deps = new Set<string>();
    const info = this.#metafileOutputsByAbs.get(absOutPath);
    if (!info) return deps;
    if (!this.#opaqueEntries) throw new Error("[ClientEntriesBundler] opaque entries are missing");

    for (const input of Object.keys(info.inputs ?? {})) {
      const absInput = this.#absFromEntryPoint(input);
      if (!absInput.includes("node_modules") && !absInput.startsWith(this.#opaqueEntries.aliasDir)) deps.add(absInput);
    }

    for (const imp of info.imports) {
      if (imp.kind === "dynamic-import") continue;
      const absImp = this.#absFromOutdir(imp.path);
      if (!absImp.endsWith(".js")) continue;
      for (const dep of this.#collectClientDeps(absImp, visited)) deps.add(dep);
    }
    return deps;
  }

  #addEntryArtifact(absOut: string): void {
    if (!this.#opaqueEntries) throw new Error("[ClientEntriesBundler] opaque entries are missing");
    const info = this.#metafileOutputsByAbs.get(absOut);
    const buildEntryPointAbs = info?.entryPoint ? this.#absFromEntryPoint(info.entryPoint) : null;
    const entryPointAbs = buildEntryPointAbs
      ? (this.#opaqueEntries.originalByAlias.get(buildEntryPointAbs) ?? buildEntryPointAbs)
      : null;
    if (!entryPointAbs) return;

    const chunkUrls = this.#collectChunkUrls(absOut);
    const entryUrl = chunkUrls[0] ?? this.#toServeUrl(absOut);
    this.#entryUrlsByAbsPath.set(entryPointAbs, entryUrl);
    this.#entryOutputAbsByAbsPath.set(entryPointAbs, absOut);
    this.#entryDepsByAbsPath.set(entryPointAbs, [...this.#collectClientDeps(absOut)].sort());
    this.#entryChunkUrlsByAbsPath.set(entryPointAbs, chunkUrls);
    const clientReferenceId = toClientReferencePath(entryPointAbs, this.#app.workspace.workspaceRoot);
    this.#clientReferenceIdByAbsPath.set(entryPointAbs, clientReferenceId);

    // react-server-dom-webpack expects flat [chunkId, chunkUrl, ...] pairs.
    const flatChunks: string[] = [];
    for (const url of chunkUrls) flatChunks.push(url, url);

    const exportNames = info?.exports && info.exports.length > 0 ? info.exports : ["default"];
    const ssrEntriesByName: Record<string, SsrManifestEntry> = {};
    for (const name of exportNames) {
      const key = `${clientReferenceId}#${name}`;
      this.#manifest[key] = { id: entryUrl, chunks: flatChunks, name, async: true };
      ssrEntriesByName[name] = { id: absOut, chunks: [absOut, absOut], name, async: true };
    }
    this.#ssrManifest.moduleMap[entryUrl] = ssrEntriesByName;
  }
}
