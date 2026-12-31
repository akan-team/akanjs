import path from "node:path";
import { Logger } from "akanjs/common";
import { type __unstable__loadDesignSystem, compile } from "tailwindcss";
import type { App } from "../command";
import { BarrelAnalyzer } from "../transforms/barrelAnalyzer";
import { createTsconfigPackageResolver, rewriteBarrelImports } from "../transforms/barrelImportsPlugin";
import { hasModuleExt, resolveFileCandidate } from "../transforms/moduleResolution";
import { ModuleRecord } from "../util/moduleRecord";
import { isNodeModule } from "../util/moduleSyntax";
import { CsrEntryFiles } from "./csrEntryFiles";
import { CssBlockParser } from "./cssBlockParser";
import { CssCandidateCache } from "./cssCandidateCache";
import { CssImportResolver } from "./cssImportResolver";
import { PlainStylesheet } from "./plainStylesheet";
import { StylesheetFiles } from "./stylesheetFiles";

const NON_SOURCE_EXT_RE = /\.(json|svg|png|jpe?g|webp|gif|avif|ico|woff2?|ttf|otf|mp3|mp4|wav)$/i;

interface CssDiscovery {
  cssPaths: string[];
  sourcePaths: string[];
}

export interface ImportedStylesheet {
  cssPath: string;
  declaredNames: string[];
}

interface CompiledStylesheet {
  cssPath: string;
  compiler: Awaited<ReturnType<typeof compile>> | null;
  plainCss: string;
  imported: Map<string, string>;
}

export class CssCompiler {
  #logger = new Logger("CssCompiler");
  #app: App;
  #cssImportResolver: CssImportResolver | null = null;
  constructor(app: App) {
    this.#app = app;
  }

  // Beside the sources, not in `dist`: the build and the dev server scan the same files, so they share one cache.
  get #candidateCachePath() {
    return path.join(this.#app.cwdPath, ".akan/cache/cssCandidates.json");
  }

  #cssText: string | null = null;
  #cssTextByBasePath: Record<string, string> | null = null;
  // Memoised for one compiler, i.e. one rebuild: nothing outlives it, so there is nothing to invalidate.
  #fileExistsCache = new Map<string, Promise<boolean>>();
  #resolvedFileCache = new Map<string, Promise<string | null>>();
  #resolvedSpecifierCache = new Map<string, Promise<string | null>>();
  #discoveredCssPaths = new Set<string>();
  importedStylesheetsByBasePath: Record<string, ImportedStylesheet[]> = {};
  readonly stylesheetFiles = new StylesheetFiles();

  #fileExists(absPath: string): Promise<boolean> {
    let cached = this.#fileExistsCache.get(absPath);
    if (!cached) {
      cached = Bun.file(absPath).exists();
      this.#fileExistsCache.set(absPath, cached);
    }
    return cached;
  }

  #resolveSourceFileCandidate(absPathNoExt: string): Promise<string | null> {
    let cached = this.#resolvedFileCache.get(absPathNoExt);
    if (cached) return cached;
    cached = resolveFileCandidate(absPathNoExt, (file) => this.#fileExists(file)).then((file) =>
      file && hasModuleExt(file) ? file : null,
    );
    this.#resolvedFileCache.set(absPathNoExt, cached);
    return cached;
  }
  async getCss({ refresh }: { refresh?: boolean } = {}) {
    if (this.#cssText !== null && !refresh) return this.#cssText;
    this.#discoveredCssPaths.clear();
    this.importedStylesheetsByBasePath = {};
    const { cssPaths, sourcePaths } = await this.discoverCssAndSources({ refresh });
    const { css, imported } = await this.#compileWithImports(cssPaths, sourcePaths);
    this.#cssText = css;
    this.importedStylesheetsByBasePath = { "": imported };
    await this.#warnUnreachableStylesheets();
    return this.#cssText;
  }

  async getCssByBasePath({ refresh }: { refresh?: boolean } = {}): Promise<Record<string, string>> {
    if (this.#cssTextByBasePath !== null && !refresh) return this.#cssTextByBasePath;
    this.#discoveredCssPaths.clear();
    this.importedStylesheetsByBasePath = {};
    const akanConfig = await this.#app.getConfig({ refresh });
    const pageKeys = await this.#app.getPageKeys({ refresh });
    const basePaths = [...akanConfig.basePaths];
    const rootPageKeys = pageKeys.filter((pageKey) => getPageKeyBasePath(pageKey, basePaths) === null);
    const compileBasePath = async (basePath: string, basePathPageKeys: string[], label = basePath) => {
      if (basePathPageKeys.length === 0) return [basePath, ""] as const;
      const started = Date.now();
      const { cssPaths, sourcePaths } = await this.discoverCssAndSources({ refresh, pageKeys: basePathPageKeys });
      const { css, imported } = await this.#compileWithImports(cssPaths, sourcePaths);
      this.importedStylesheetsByBasePath[basePath] = imported;
      this.#logger.verbose(
        `css base=${label} paths=${cssPaths.length} sources=${sourcePaths.length} in ${Date.now() - started}ms`,
      );
      return [basePath, css] as const;
    };
    const cssEntries = await Promise.all([
      compileBasePath("", rootPageKeys, "root"),
      ...basePaths.map((basePath) =>
        compileBasePath(
          basePath,
          pageKeys.filter((pageKey) => getPageKeyBasePath(pageKey, basePaths) === basePath),
        ),
      ),
    ]);
    this.#cssTextByBasePath = Object.fromEntries(cssEntries);
    await this.#warnUnreachableStylesheets();
    return this.#cssTextByBasePath;
  }

  async #warnUnreachableStylesheets() {
    const pageDir = path.join(this.#app.cwdPath, "page");
    const glob = new Bun.Glob("**/*.css");
    for await (const cssPath of glob.scan({ cwd: pageDir, absolute: true })) {
      // `(libs)` is a link farm: the same file is discovered under its real path in `libs/`, never this one.
      if (cssPath.includes(`${path.sep}(libs)${path.sep}`)) continue;
      if (this.#discoveredCssPaths.has(cssPath)) continue;
      this.#logger.warn(`css ${path.relative(this.#app.cwdPath, cssPath)} is imported by no route and never compiled`);
    }
  }

  async discoverCss({ refresh }: { refresh?: boolean } = {}): Promise<string[]> {
    const { cssPaths } = await this.discoverCssAndSources({ refresh });
    return cssPaths;
  }

  async discoverCssAndSources({
    refresh,
    pageKeys,
  }: {
    refresh?: boolean;
    pageKeys?: string[];
  } = {}): Promise<CssDiscovery> {
    pageKeys ??= await this.#app.getPageKeys({ refresh });
    const seeds = pageKeys.map((key) => path.resolve(this.#app.cwdPath, "page", key));
    const cssFiles = new Set<string>();
    const sourceFiles = new Set<string>();
    const queue = [...seeds];
    const resolvePackage = await createTsconfigPackageResolver(this.#app);
    const analyzer = new BarrelAnalyzer({ resolvePackage });
    const akanConfig = await this.#app.getConfig({ refresh });

    while (queue.length > 0) {
      const filePath = queue.shift();
      if (!filePath || sourceFiles.has(filePath) || isIgnoredNodeModuleSource(filePath)) continue;
      sourceFiles.add(filePath);

      let content: string;
      try {
        content = await Bun.file(filePath).text();
      } catch {
        continue;
      }

      let source = content;
      if (akanConfig.barrelImports.length > 0) {
        try {
          const rewritten = await rewriteBarrelImports(content, akanConfig.barrelImports, analyzer);
          if (rewritten !== null) source = rewritten;
        } catch {
          // best-effort: unresolved barrel rewrites should not stop CSS discovery
        }
      }

      let imports: readonly Bun.Import[];
      try {
        imports = ModuleRecord.of(filePath, source).followed;
      } catch {
        continue;
      }

      const importerDir = path.dirname(filePath);
      for (const imp of imports) {
        const spec = imp.path;
        if (!spec) continue;
        if (spec.endsWith(".css")) {
          const cssPath = await this.#resolveCssImport(spec, importerDir);
          cssFiles.add(cssPath);
          continue;
        }
        if (NON_SOURCE_EXT_RE.test(spec)) continue;
        const resolved = await this.#resolveSourceImport(spec, importerDir, resolvePackage);
        if (!resolved || sourceFiles.has(resolved) || isIgnoredNodeModuleSource(resolved)) continue;
        queue.push(resolved);
      }
    }

    const tokenPaths = await this.#libTokenStylesheets(sourceFiles);
    const cssPaths = [...new Set([...tokenPaths, ...cssFiles])];
    for (const cssPath of cssPaths) this.#discoveredCssPaths.add(cssPath);
    return { cssPaths, sourcePaths: [...sourceFiles] };
  }

  // Lib tokens go ahead of the app's stylesheets, so the app has the last word on a variable both declare.
  async #libTokenStylesheets(sourceFiles: Set<string>): Promise<string[]> {
    const libsRoot = path.join(this.#app.workspace.workspaceRoot, "libs");
    const libNames = new Set<string>();
    for (const filePath of sourceFiles) {
      const relPath = path.relative(libsRoot, filePath);
      if (relPath.startsWith("..") || path.isAbsolute(relPath)) continue;
      const [libName] = relPath.split(path.sep);
      if (libName) libNames.add(libName);
    }
    const tokenPaths = await Promise.all(
      [...libNames].sort().map(async (libName) => {
        const tokensPath = path.join(libsRoot, libName, "ui/tokens.css");
        return (await this.#fileExists(tokensPath)) ? tokensPath : null;
      }),
    );
    return tokenPaths.filter((tokensPath): tokensPath is string => !!tokensPath);
  }
  async compileCss(cssPaths: string[], sourcePaths: string[]): Promise<string> {
    const { css } = await this.#compileWithImports(cssPaths, sourcePaths);
    return css;
  }

  // A per-compile collector: getCssByBasePath compiles base paths concurrently, so instance state would mix them.
  async #compileWithImports(
    cssPaths: string[],
    sourcePaths: string[],
  ): Promise<{ css: string; imported: ImportedStylesheet[] }> {
    if (cssPaths.length === 0) return { css: "", imported: [] };

    const compileStarted = Date.now();
    const compilers = await Promise.all(cssPaths.map((cssPath) => this.#compileStylesheet(cssPath)));

    const sourceDirs = new Set<string>();
    for (const entry of compilers) {
      for (const s of (entry.compiler?.sources ?? []) as { base: string }[]) sourceDirs.add(s.base);
    }
    let candidates: string[] = [];
    if (compilers.some((entry) => entry.compiler)) {
      const scanStarted = Date.now();
      candidates = await this.#scanCandidates(sourcePaths, [...sourceDirs]);
      this.#logger.verbose(
        `css candidates scanned count=${candidates.length} sources=${sourcePaths.length} dirs=${sourceDirs.size} in ${Date.now() - scanStarted}ms`,
      );
    }
    const parts: string[] = [];
    const imported: ImportedStylesheet[] = [];
    for (const entry of compilers) {
      const part = entry.compiler ? askClassBeforeLastChild(entry.compiler.build(candidates)) : entry.plainCss;
      parts.push(part);
      for (const [cssPath, content] of entry.imported) {
        const declaredNames = declaredCustomProperties(content);
        imported.push({ cssPath, declaredNames });
        if (!entry.compiler || declaredNames.length === 0 || declaredNames.some((name) => part.includes(`${name}:`)))
          continue;
        this.#logger.warn(
          `css @import ${cssPath} was loaded by ${entry.cssPath} but none of its ${declaredNames.length} declaration(s) reached the compiled CSS`,
        );
      }
    }
    this.#logger.verbose(
      `css compiled paths=${cssPaths.length} candidates=${candidates.length} in ${Date.now() - compileStarted}ms`,
    );
    return { css: parts.join("\n"), imported };
  }

  // `compile()` stamps its banner on any stylesheet with an `@import`, so one that needs no Tailwind never reaches it.
  async #compileStylesheet(cssPath: string): Promise<CompiledStylesheet> {
    const css = await this.stylesheetFiles.rewrite(await Bun.file(cssPath).text(), cssPath);
    const base = path.dirname(cssPath);
    const imported = new Map<string, string>();
    const loadStylesheet = (id: string, fromBase: string) => this.#loadStylesheet(id, fromBase, imported);
    const plainCss = await PlainStylesheet.bundle(css, base, loadStylesheet);
    if (plainCss !== null) {
      this.#logger.verbose(`css ${cssPath} uses no Tailwind; passed through with ${imported.size} import(s) inlined`);
      return { cssPath, compiler: null, plainCss, imported };
    }
    imported.clear();
    const compiler = await compile(css, {
      base,
      loadStylesheet,
      loadModule: (id, fromBase) => this.#loadModule(id, fromBase),
    });
    return { cssPath, compiler, plainCss: "", imported };
  }

  async designs(): Promise<Awaited<ReturnType<typeof __unstable__loadDesignSystem>>[]> {
    //? Tailwind promises nothing of this export, and a static import of a missing name would take every build down.
    const { __unstable__loadDesignSystem: load } = await import("tailwindcss");
    if (typeof load !== "function") return [];
    const pageDir = path.join(this.#app.cwdPath, "page");
    const cssPaths = await Array.fromAsync(new Bun.Glob("**/*.css").scan({ cwd: pageDir, absolute: true }));
    const designs = await Promise.all(cssPaths.map(async (cssPath) => await this.#designOf(cssPath, load)));
    return designs.filter((design) => design !== null);
  }

  async #designOf(cssPath: string, load: typeof __unstable__loadDesignSystem) {
    const css = await Bun.file(cssPath).text();
    const base = path.dirname(cssPath);
    const loadStylesheet = (id: string, fromBase: string) => this.#loadStylesheet(id, fromBase);
    if ((await PlainStylesheet.bundle(css, base, loadStylesheet)) !== null) return null;
    const loadModule = (id: string, fromBase: string) => this.#loadModule(id, fromBase);
    return await load(css, { base, loadStylesheet, loadModule });
  }

  async #loadStylesheet(id: string, fromBase: string, imported?: Map<string, string>) {
    const p = await this.#resolveCssImport(id, fromBase);
    this.#discoveredCssPaths.add(p);
    const content = await this.stylesheetFiles.rewrite(await Bun.file(p).text(), p);
    imported?.set(p, content);
    this.#logger.verbose(`css import "${id}" from ${fromBase} -> ${p} (${content.length} bytes)`);
    return { path: p, base: path.dirname(p), content };
  }

  // An unresolvable @import throws: under vocabulary closure a missing token file just renders unstyled.
  async #resolveCssImport(id: string, fromBase: string): Promise<string> {
    if (id.startsWith(".") || id.startsWith("/")) {
      const filePath = path.resolve(fromBase, id);
      if (await this.#fileExists(filePath)) return filePath;
      throw new Error(`[css] failed to resolve stylesheet import "${id}" from ${fromBase} (no file at ${filePath})`);
    }
    this.#cssImportResolver ??= await CssImportResolver.create(this.#app);
    const resolved = await this.#cssImportResolver.resolve(id, fromBase);
    if (resolved) return resolved;
    throw new Error(`[css] failed to resolve stylesheet import "${id}" from ${fromBase}`);
  }

  async #loadModule(id: string, fromBase: string) {
    const p = require.resolve(id, { paths: [fromBase] });
    const mod = await import(p);
    return { path: p, base: path.dirname(p), module: mod.default ?? mod };
  }
  #resolveSourceImport(
    id: string,
    fromBase: string,
    resolvePackage: Awaited<ReturnType<typeof createTsconfigPackageResolver>>,
  ): Promise<string | null> {
    // Keyed by importer directory even for bare specifiers: the Bun/require fallbacks are directory-dependent.
    const cacheKey = `${fromBase}\0${id}`;
    let cached = this.#resolvedSpecifierCache.get(cacheKey);
    if (cached) return cached;
    cached = this.#resolveSourceImportUncached(id, fromBase, resolvePackage);
    this.#resolvedSpecifierCache.set(cacheKey, cached);
    return cached;
  }

  async #resolveSourceImportUncached(
    id: string,
    fromBase: string,
    resolvePackage: Awaited<ReturnType<typeof createTsconfigPackageResolver>>,
  ): Promise<string | null> {
    if (id.startsWith(".") || id.startsWith("/")) {
      const abs = id.startsWith("/") ? id : path.resolve(fromBase, id);
      return this.#resolveSourceFileCandidate(abs);
    }

    const pkg = await resolvePackage(id);
    if (pkg) return pkg.entryFile;

    for (const resolve of [() => resolveSourceWithBun(id, fromBase), () => resolveSourceWithRequire(id, fromBase)]) {
      const resolved = await resolve();
      if (resolved) return resolved;
    }
    return null;
  }
  async #scanCandidates(sourcePaths: string[], dirs: string[]): Promise<string[]> {
    const candidates = new Set<string>();
    const glob = new Bun.Glob("**/*.{tsx,ts,jsx,js,html}");
    const files = new Set<string>(sourcePaths);
    await Promise.all(
      dirs.map(async (dir) => {
        for await (const file of glob.scan({ cwd: dir, absolute: true })) {
          if (isIgnoredNodeModuleSource(file)) continue;
          files.add(file);
        }
      }),
    );
    const cache = await new CssCandidateCache(this.#candidateCachePath).load();
    await Promise.all(
      [...files].map(async (file) => {
        for (const candidate of await cache.candidatesFor(file)) candidates.add(candidate);
      }),
    );
    await cache.save(files);
    this.#logger.verbose(`css candidate cache reused=${cache.reused} rescanned=${cache.rescanned}`);
    return [...candidates];
  }
}

function resolveSourceWithBun(id: string, fromBase: string): string | null {
  try {
    const resolved = Bun.resolveSync(id, fromBase);
    return hasModuleExt(resolved) ? resolved : null;
  } catch {
    return null;
  }
}

function resolveSourceWithRequire(id: string, fromBase: string): string | null {
  try {
    const resolved = require.resolve(id, { paths: [fromBase] });
    return hasModuleExt(resolved) ? resolved : null;
  } catch {
    return null;
  }
}

export function isIgnoredNodeModuleSource(filePath: string): boolean {
  return isNodeModule(filePath);
}

/** Skips `@theme` blocks: Tailwind emits those variables only when a utility uses one. */
export function declaredCustomProperties(css: string): string[] {
  const names = new Set<string>();
  CssBlockParser.walk(CssBlockParser.parse(css), true, (node) => {
    if (node.kind === "block") return node.atRule === "@theme" ? null : true;
    if (node.property.startsWith("--")) names.add(node.property);
    return null;
  });
  return [...names];
}

const LAST_CHILD_RULE = /^( *):where\((.+) > :not\(:last-child\)\) \{$/gm;

/** WebKit asks `:last-child` of every element for Tailwind's `divide-*` and `space-*`, so an append restyled what stood before it. */
export function askClassBeforeLastChild(css: string): string {
  return css.replace(LAST_CHILD_RULE, (rule: string, indent: string, parent: string) =>
    isOneSelector(parent) ? `${indent}:where(${parent} > *):where(:not(:last-child)) {` : rule,
  );
}

/** A comma between selectors would end the `> *` that is put behind the last of them alone. */
function isOneSelector(selector: string): boolean {
  let outer = selector.replace(/\\./g, "");
  for (let inner = ""; inner !== outer; ) {
    inner = outer;
    outer = outer.replace(/\([^()]*\)/g, "");
  }
  return !outer.includes(",");
}

export function getPageKeyBasePath(pageKey: string, basePaths: string[]): string | null {
  return CsrEntryFiles.basePathOfPageKey(pageKey, basePaths);
}
