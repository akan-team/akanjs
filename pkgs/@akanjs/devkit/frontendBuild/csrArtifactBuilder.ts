import { mkdir, rm, unlink } from "node:fs/promises";
import path from "node:path";
import type { BaseBuildArtifact } from "akanjs/server";
import { type PageEntry, resolveSsrPageEntriesForApp } from "../artifact/implicitRootLayout";
import type { App } from "../commandDecorators";
import {
  type BarrelImportsPluginOptions,
  createBarrelImportsPlugin,
  workspaceBarrels,
} from "../transforms/barrelImportsPlugin";
import { createBrowserDirnamePlugin } from "../transforms/browserDirnamePlugin";
import { SideEffectImportOrder } from "../transforms/sideEffectImportOrder";
import { bundleConditions, bundleDefine } from "./bundleDefine";
import { CsrBootReadsScript } from "./csrBootReadsScript";
import { CsrChunks } from "./csrChunks";
import { CsrDictionaryFiles } from "./csrDictionaryFiles";
import { CsrEntryFiles } from "./csrEntryFiles";
import { type McpAppView, McpAppViewBuilder } from "./mcpAppViewBuilder";
import { PagesBundleBuilder } from "./pagesBundleBuilder";
import { PagesEntrySourceGenerator } from "./pagesEntrySourceGenerator";

export interface BuildCsrArtifactResult {
  outputDir: string;
}

type CssAsset = NonNullable<BaseBuildArtifact["cssAssets"]>[string];

export class CsrArtifactBuilder {
  #app: App;
  #command: "build" | "start";
  #lang: string;
  #cssAssets: Record<string, CssAsset> | null;
  #bootReads: CsrBootReadsScript | null = null;

  //? `cssAssets` is a dev batch's current stylesheets: `base-artifact.json` keeps the ones the boot build compiled.
  constructor(
    app: App,
    command: "build" | "start" = "start",
    lang = "en",
    { cssAssets = null }: { cssAssets?: Record<string, CssAsset> | null } = {},
  ) {
    this.#app = app;
    this.#command = command;
    this.#lang = lang;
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
    const options = CsrArtifactBuilder.bundleOptions(this.#app, this.#command, akanConfig.optimizeImports);
    this.#bootReads = this.#isSplit ? await CsrBootReadsScript.build(this.#app, options) : null;
    const generatedFiles = Object.fromEntries(
      (
        await Promise.all(
          htmlBasePaths.map(async (basePath) => [
            this.#createHtmlFile(basePath),
            await this.#createEntryFile(
              basePath,
              CsrArtifactBuilder.pageEntriesForBasePath(pageEntries, basePath, basePaths),
              { dictionaries: dictionaries?.urls, bootReads: !!this.#bootReads },
            ),
          ]),
        )
      ).flat(),
    );

    const result = await Bun.build({
      ...options,
      ...(this.#isSplit ? CsrChunks.bundleOptions : {}),
      ...(dictionaries ? { define: { ...options.define, ...CsrDictionaryFiles.define } } : {}),
      plugins: [...options.plugins, await CsrArtifactBuilder.barrelImportsPlugin(this.#app)],
      entrypoints: htmlBasePaths.map((basePath) => this.#generatedPath(CsrArtifactBuilder.htmlFilename(basePath))),
      files: generatedFiles,
      root: this.#generatedDir,
      outdir: this.#outputDir,
    });

    if (!result.success) {
      const logs = result.logs.map((log) => log.message).join("\n");
      throw new Error(`[csr-build] failed${logs ? `\n${logs}` : ""}`);
    }

    await this.#inlineCsrArtifacts(cssAssets);
    await dictionaries?.write(this.#outputDir);
    await this.#bootReads?.write(this.#outputDir);
    await this.#buildMcpAppViews(pageEntries, { basePaths, cssAssets, options });
    if (this.#command === "build") await CsrArtifactBuilder.writePublicEnv(this.#app, options.define);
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
      options: CsrArtifactBuilder.bundleOptions(this.#app, this.#command, akanConfig.optimizeImports),
    });
  }

  async #buildMcpAppViews(pageEntries: PageEntry[], option: Parameters<McpAppViewBuilder["build"]>[1]) {
    const views = await new McpAppViewBuilder(this.#app, this.#command).build(pageEntries, option);
    if (views.length)
      this.#app.verbose(`[csr-build] ${views.length} MCP App view(s): ${views.map((view) => view.name).join(", ")}`);
    return views;
  }

  //? No `env` option: Bun inlines the `.env` it read at process start over `define`, so a native build's `--env` lost.
  static bundleOptions(app: App, command: "build" | "start", optimizeImports: string[] = []) {
    return {
      target: "browser" as const,
      splitting: false,
      minify: true,
      define: bundleDefine(app, command, "csr"),
      conditions: bundleConditions(command),
      optimizeImports,
      // A raw `.css` in the route graph is Tailwind source; the base artifact's compiled sheet is the only stylesheet.
      plugins: [PagesBundleBuilder.createCssStubPlugin(), createBrowserDirnamePlugin(), SideEffectImportOrder.plugin()],
    };
  }

  //? Whole, the akanjs/ui barrel bundles every component and the optional peers (react-icons) they import, and an app or
  //? lib client barrel every module's UI.
  static async barrelImportsPlugin(app: App, pipeAfter?: BarrelImportsPluginOptions["pipeAfter"]) {
    const barrels = ["akanjs/ui", ...workspaceBarrels((await app.getConfig()).barrelImports)];
    return await createBarrelImportsPlugin(app, { barrels, pipeAfter });
  }

  /** Where a build records the `AKAN_PUBLIC_*` it inlined, which nothing in the minified bundle names. */
  static publicEnvPath(app: App) {
    return path.join(app.dist.cwdPath, ".akan", "artifact", "csr-public-env.json");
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
    return this.#command === "build";
  }

  get #outputDir(): string {
    return path.join(
      this.#command === "build" ? this.#app.dist.cwdPath : this.#app.cwdPath,
      this.#command === "build" ? "csr" : ".akan/artifact/csr",
    );
  }

  get #generatedDir(): string {
    return path.join(this.#app.cwdPath, ".akan/generated/csr");
  }

  get #artifactDir(): string {
    return path.join(this.#command === "build" ? this.#app.dist.cwdPath : this.#app.cwdPath, ".akan/artifact");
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
    const pages = this.#command === "build" ? await generator.generateDeclared() : await generator.generateStatic();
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

  #createHtmlFile(basePath: string): readonly [string, string] {
    return [
      this.#generatedPath(CsrArtifactBuilder.htmlFilename(basePath)),
      `<!doctype html>
<html lang="${this.#lang}">
  <head>
    <meta charset="utf-8" />
    <title>${this.#app.name}</title>
    <base href="/" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />${this.#isSplit ? `\n    ${CsrChunks.nonceMeta}` : ""}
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
    if (cssAsset) {
      const css = await Bun.file(path.join(this.#artifactDir, cssAsset.cssRelPath)).text();
      next = CsrArtifactBuilder.injectBeforeHeadEnd(next, CsrArtifactBuilder.createInlineStyle(css));
    }
    const jsFiles: string[] = [];
    if (this.#isSplit) return { html: next, jsFiles };
    next = await CsrArtifactBuilder.replaceModuleScriptSrc(next, async (src) => {
      const jsPath = CsrArtifactBuilder.resolveHtmlAssetPath(htmlPath, src);
      jsFiles.push(jsPath);
      return await Bun.file(jsPath).text();
    });
    return { html: next, jsFiles };
  }

  async #listOutputFiles(predicate: (filePath: string) => boolean): Promise<string[]> {
    const glob = new Bun.Glob("**/*");
    const files: string[] = [];
    for await (const filePath of glob.scan({ cwd: this.#outputDir, absolute: true })) {
      if (predicate(filePath)) files.push(filePath);
    }
    return files.sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  }

  // Bun hoists the module script into <head> and a React bundle contains "</head>" as text, so positions come from a
  // copy with script/style/comment bodies blanked. Never prepends: that would reverse the caller's cascade order.
  static injectBeforeHeadEnd(html: string, snippet: string): string {
    const scannable = CsrArtifactBuilder.blankEmbeddedContent(html);
    const headEnd = scannable.search(/<\/head\s*>/i);
    if (headEnd !== -1) return `${html.slice(0, headEnd)}${snippet}\n${html.slice(headEnd)}`;
    const bodyStart = scannable.search(/<body(?:\s|>)/i);
    if (bodyStart !== -1) return `${html.slice(0, bodyStart)}${snippet}\n${html.slice(bodyStart)}`;
    return `${html}\n${snippet}`;
  }

  // An unclosed body runs to EOF, as the HTML tokenizer reads it; that also keeps the scan linear.
  static blankEmbeddedContent(html: string): string {
    return html.replace(
      /<script\b[^>]*>[\s\S]*?(?:<\/script(?:[\s/][^<>]*)?>|$)|<style\b[^>]*>[\s\S]*?(?:<\/style(?:[\s/][^<>]*)?>|$)|<!--[\s\S]*?(?:--!?>|$)/gi,
      (match) => " ".repeat(match.length),
    );
  }

  static createInlineStyle(css: string): string {
    return `<style data-akan-css="active">\n${css.replace(/<\/style/gi, "<\\/style")}\n</style>`;
  }

  static async replaceModuleScriptSrc(
    html: string,
    loadScript: (src: string) => Promise<string> | string,
  ): Promise<string> {
    const scriptRe = /<script\b(?=[^>]*\btype=["']module["'])(?=[^>]*\bsrc=["']([^"']+)["'])[^>]*>\s*<\/script>/gi;
    let result = "";
    let lastIndex = 0;
    let matched = false;
    for (const match of html.matchAll(scriptRe)) {
      const full = match[0];
      const src = match[1];
      if (match.index === undefined || !src) continue;
      matched = true;
      result += html.slice(lastIndex, match.index);
      result += `<script type="module">\n${CsrArtifactBuilder.escapeInlineScript(await loadScript(src))}\n</script>`;
      lastIndex = match.index + full.length;
    }
    if (!matched) return html;
    return result + html.slice(lastIndex);
  }

  static escapeInlineScript(source: string): string {
    return source.replace(/<\/script/gi, "<\\/script");
  }

  static resolveHtmlAssetPath(htmlPath: string, src: string): string {
    if (/^[a-z][a-z0-9+.-]*:/i.test(src) || src.startsWith("//")) {
      throw new Error(`[csr-build] cannot inline external script: ${src}`);
    }
    const normalized = src.startsWith("/") ? src.slice(1) : src;
    return path.resolve(path.dirname(htmlPath), normalized);
  }
}
