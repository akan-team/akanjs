import { mkdir, rm, unlink } from "node:fs/promises";
import path from "node:path";
import type { BaseBuildArtifact } from "akanjs/server/buildContract";
import { type PageEntry, resolveSsrPageEntriesForApp } from "../artifact/implicitRootLayout";
import type { App } from "../command";
import { BackgroundPageBuilder } from "./backgroundPageBuilder";
import { BuildTarget } from "./buildTarget";
import { CsrBootReadsScript } from "./csrBootReadsScript";
import { CsrBundle } from "./csrBundle";
import { CsrChunks } from "./csrChunks";
import { CsrDictionaryFiles } from "./csrDictionaryFiles";
import { CsrEntryFiles } from "./csrEntryFiles";
import { GeneratedEntry } from "./generatedEntry";
import { HtmlInliner } from "./htmlInliner";
import { type McpAppView, McpAppViewBuilder } from "./mcpAppViewBuilder";
import { PagesEntrySourceGenerator } from "./pagesEntrySourceGenerator";

export interface BuildCsrArtifactResult {
  outputDir: string;
}

type CssAsset = NonNullable<BaseBuildArtifact["cssAssets"]>[string];

export class CsrArtifactBuilder {
  #app: App;
  #target: BuildTarget;
  #cssAssets: Record<string, CssAsset> | null;
  #bootReads: CsrBootReadsScript | null = null;

  //? `cssAssets` is a dev batch's current stylesheets: `base-artifact.json` keeps the ones the boot build compiled.
  constructor(
    app: App,
    target: BuildTarget,
    { cssAssets = null }: { cssAssets?: Record<string, CssAsset> | null } = {},
  ) {
    this.#app = app;
    this.#target = target;
    this.#cssAssets = cssAssets;
  }

  async build(): Promise<BuildCsrArtifactResult | null> {
    const pageKeys = await this.#app.getPageKeys();
    if (pageKeys.length === 0) {
      this.#app.log(`[cli] no route files under ${this.#app.cwdPath}/page — skipping CSR build`);
      return null;
    }

    const pageEntries = await resolveSsrPageEntriesForApp(this.#app, pageKeys);
    const akanConfig = await this.#app.getConfig();
    const cssAssets = await this.#loadCssAssets();
    const basePaths = [...akanConfig.basePaths];
    const htmlBasePaths = basePaths.length > 0 ? basePaths : [""];
    await rm(this.#outputDir, { recursive: true, force: true });
    await mkdir(this.#generatedDir, { recursive: true });
    const dictionaries = this.#isSplit ? await CsrDictionaryFiles.of(this.#app, akanConfig.i18n) : null;
    const options = CsrBundle.options(this.#target, akanConfig.optimizeImports);
    this.#bootReads = this.#isSplit ? await CsrBootReadsScript.build(this.#app, options) : null;
    const generatedFiles = Object.fromEntries(
      (
        await Promise.all(
          htmlBasePaths.map(async (basePath) => [
            this.#createHtmlFile(basePath, akanConfig.i18n.defaultLocale),
            await this.#createEntryFile(
              basePath,
              CsrArtifactBuilder.pageEntriesForBasePath(pageEntries, basePath, basePaths),
              { dictionaries: dictionaries?.urls, bootReads: !!this.#bootReads },
            ),
          ]),
        )
      ).flat(),
    );

    if (this.#isSplit) for (const [file, source] of Object.entries(generatedFiles)) GeneratedEntry.write(file, source);

    const result = await Bun.build({
      ...options,
      ...(this.#isSplit ? CsrChunks.bundleOptions : {}),
      ...(dictionaries ? { define: { ...options.define, ...CsrDictionaryFiles.define } } : {}),
      plugins: [...options.plugins, await CsrBundle.barrelImportsPlugin(this.#app, this.#target)],
      entrypoints: htmlBasePaths.map((basePath) => this.#generatedPath(CsrArtifactBuilder.htmlFilename(basePath))),
      //? Bun names a chunk after its entry's path from the workspace, but of an entry held in memory after the whole path.
      ...(this.#isSplit ? {} : { files: generatedFiles }),
      root: this.#generatedDir,
      outdir: this.#outputDir,
    });

    if (!result.success) {
      const logs = result.logs.map((log) => log.message).join("\n");
      throw new Error(`[csr-build] failed${logs ? `\n${logs}` : ""}`);
    }

    if (this.#isSplit) await CsrChunks.writeLateImports(this.#outputDir);
    await this.#inlineCsrArtifacts(cssAssets);
    await dictionaries?.write(this.#outputDir);
    await this.#bootReads?.write(this.#outputDir);
    await this.#buildMcpAppViews(pageEntries, { basePaths, cssAssets, options });
    if (this.#target.production) {
      await new BackgroundPageBuilder(this.#app, this.#target).build(options);
      await CsrArtifactBuilder.writePublicEnv(this.#app, options.define);
    }
    this.#app.verbose(`[csr-build] output -> ${this.#outputDir}`);
    return { outputDir: this.#outputDir };
  }

  /** The MCP App views alone: a dev server under the CSR registry reads them, with no `csr/` to build beside them. */
  async buildMcpAppViews(): Promise<McpAppView[]> {
    const pageKeys = await this.#app.getPageKeys();
    if (pageKeys.length === 0) return [];
    const pageEntries = await resolveSsrPageEntriesForApp(this.#app, pageKeys);
    const akanConfig = await this.#app.getConfig();
    return await this.#buildMcpAppViews(pageEntries, {
      basePaths: [...akanConfig.basePaths],
      cssAssets: await this.#loadCssAssets(),
      options: CsrBundle.options(this.#target, akanConfig.optimizeImports),
    });
  }

  async #buildMcpAppViews(pageEntries: PageEntry[], option: Parameters<McpAppViewBuilder["build"]>[1]) {
    const views = await new McpAppViewBuilder(this.#app, this.#target).build(pageEntries, option);
    if (views.length)
      this.#app.verbose(`[csr-build] ${views.length} MCP App view(s): ${views.map((view) => view.name).join(", ")}`);
    return views;
  }

  /** Where a build records the `AKAN_PUBLIC_*` it inlined, which nothing in the minified bundle names. */
  static publicEnvPath(app: App) {
    return path.join(BuildTarget.artifactDirOf(app.dist.cwdPath), "csr-public-env.json");
  }

  static async writePublicEnv(app: App, define: Record<string, string>) {
    const prefix = "process.env.";
    const publicEnv = Object.fromEntries(
      Object.entries(define)
        .filter(([key]) => key.startsWith(`${prefix}AKAN_PUBLIC_`))
        .map(([key, value]) => [key.slice(prefix.length), JSON.parse(value) as unknown]),
    );
    await Bun.write(CsrArtifactBuilder.publicEnvPath(app), `${JSON.stringify(publicEnv, null, 2)}\n`);
  }

  /** The routes one basePath's HTML boots: its own plus every route outside any basePath, matching `bootCsr`. */
  static pageEntriesForBasePath(pageEntries: PageEntry[], basePath: string, basePaths: string[]): PageEntry[] {
    return CsrEntryFiles.pageEntriesForBasePath(pageEntries, basePath, basePaths);
  }

  static htmlFilename(basePath: string): string {
    return `${basePath || "index"}.html`;
  }

  static entryFilename(basePath: string): string {
    return CsrEntryFiles.entryFilename(basePath);
  }

  static basePathOfHtml(htmlPath: string): string {
    const name = path.basename(htmlPath, ".html");
    return name === "index" ? "" : name;
  }

  //? A production page reads only the chunks its screen reaches: one file is tokenized whole at every start, and a
  //? WebView keeps no code cache for it. The dev artifact stays one file, which a save replaces as a whole.
  get #isSplit(): boolean {
    return this.#target.production;
  }

  get #outputDir(): string {
    return path.join(this.#target.production ? this.#target.outDir : this.#target.artifactDir, "csr");
  }

  get #generatedDir(): string {
    return path.join(this.#app.cwdPath, ".akan/generated/csr");
  }

  get #artifactDir(): string {
    return this.#target.artifactDir;
  }

  #generatedPath(filename: string): string {
    return path.join(this.#generatedDir, filename);
  }

  async #createEntryFile(
    basePath: string,
    pageEntries: PageEntry[],
    { dictionaries, bootReads }: { dictionaries?: Record<string, string>; bootReads: boolean },
  ): Promise<readonly [string, string]> {
    const generator = new PagesEntrySourceGenerator(pageEntries);
    const pages = this.#target.production ? await generator.generateDeclared() : await generator.generateStatic();
    const bootOptions =
      dictionaries || bootReads
        ? JSON.stringify({ ...(dictionaries ? { dictionaries } : {}), ...(bootReads ? { bootReads } : {}) })
        : "";
    return [
      this.#generatedPath(CsrArtifactBuilder.entryFilename(basePath)),
      `import { bootCsr } from "akanjs/webkit";
${pages}
void bootCsr(pages${bootOptions ? `, ${bootOptions}` : ""});
`,
    ] as const;
  }

  #createHtmlFile(basePath: string, lang: string): readonly [string, string] {
    return [
      this.#generatedPath(CsrArtifactBuilder.htmlFilename(basePath)),
      `<!doctype html>
<html lang="${lang}">
  <head>
    <meta charset="utf-8" />
    <title>${this.#app.name}</title>
    <base href="/" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />${this.#isSplit ? `\n    ${CsrChunks.nonceMeta}\n    ${CsrChunks.goneScript}` : ""}
  </head>
  <body>
    <div id="root"></div>
    <script type="module" src="./${CsrArtifactBuilder.entryFilename(basePath)}"></script>
  </body>
</html>
  `,
    ] as const;
  }

  async #loadCssAssets(): Promise<Record<string, CssAsset>> {
    if (this.#cssAssets) return this.#cssAssets;
    const artifactFile = Bun.file(path.join(this.#artifactDir, "base-artifact.json"));
    if (!(await artifactFile.exists())) return {};
    const artifact = (await artifactFile.json()) as Partial<Pick<BaseBuildArtifact, "cssAssets">>;
    return artifact.cssAssets ?? {};
  }

  async #inlineCsrArtifacts(cssAssets: Record<string, CssAsset>): Promise<void> {
    const jsFiles = new Set<string>();
    for (const htmlPath of await this.#listOutputFiles((filePath) => filePath.endsWith(".html"))) {
      const htmlFile = Bun.file(htmlPath);
      if (!(await htmlFile.exists())) continue;
      const basePath = CsrArtifactBuilder.basePathOfHtml(htmlPath);
      const cssAsset = cssAssets[basePath];
      if (!cssAsset) {
        this.#app.logger.warn(
          `[csr-build] base-artifact.json has no compiled stylesheet for ${basePath || "root"}; ${path.basename(htmlPath)} ships without CSS`,
        );
      }
      const inlined = await this.#inlineHtmlAssets(await htmlFile.text(), htmlPath, cssAsset);
      for (const filePath of inlined.jsFiles) jsFiles.add(filePath);
      await Bun.write(htmlPath, inlined.html);
    }
    for (const filePath of jsFiles) await unlink(filePath).catch(() => undefined);
    const chunkRoot = path.join(this.#outputDir, CsrChunks.dir) + path.sep;
    const strayAssets = await this.#listOutputFiles(
      (filePath) =>
        filePath.endsWith(".css") || (filePath.endsWith(".js") && !(this.#isSplit && filePath.startsWith(chunkRoot))),
    );
    if (strayAssets.length > 0) {
      const expected = this.#isSplit ? `HTML with its scripts under ${CsrChunks.dir}/` : "single-file HTML";
      throw new Error(`[csr-build] expected ${expected}, but CSR assets remain:\n${strayAssets.join("\n")}`);
    }
  }

  async #inlineHtmlAssets(
    html: string,
    htmlPath: string,
    cssAsset?: CssAsset,
  ): Promise<{ html: string; jsFiles: string[] }> {
    let next = this.#isSplit ? CsrChunks.stamp(this.#bootReads?.inject(html) ?? html) : html;
    if (cssAsset)
      next = HtmlInliner.inlineStyle(next, await Bun.file(path.join(this.#artifactDir, cssAsset.cssRelPath)).text());
    if (this.#isSplit) return { html: next, jsFiles: [] };
    return await HtmlInliner.inlineScripts(next, htmlPath);
  }

  async #listOutputFiles(predicate: (filePath: string) => boolean): Promise<string[]> {
    const glob = new Bun.Glob("**/*");
    const files: string[] = [];
    for await (const filePath of glob.scan({ cwd: this.#outputDir, absolute: true })) {
      if (predicate(filePath)) files.push(filePath);
    }
    return files.sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  }
}
