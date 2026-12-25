import { stat } from "node:fs/promises";
import path from "node:path";
import type { Logger } from "akanjs/common";
import { AppWorkerPath } from "akanjs/server/appWorkerPath";
import type { App } from "../command";
import { DevChangePlanner } from "../frontendBuild/devChangePlanner";
import type { SourceFingerprints } from "./sourceFingerprints";

const NON_SOURCE_EXT_RE = /\.(css|scss|sass|less|svg|png|jpe?g|webp|gif|avif|ico|woff2?|ttf|otf|mp3|mp4|wav|html)$/i;

const GRAPH_IMPORT_KINDS = new Set<Bun.ImportKind>([
  "import-statement",
  "require-call",
  "require-resolve",
  "dynamic-import",
]);

export class BackendImportGraph {
  readonly #app: App;
  readonly #logger: Logger;
  readonly #tsTranspiler = new Bun.Transpiler({ loader: "ts" });
  readonly #tsxTranspiler = new Bun.Transpiler({ loader: "tsx" });
  readonly #jsTranspiler = new Bun.Transpiler({ loader: "js" });
  readonly #jsxTranspiler = new Bun.Transpiler({ loader: "jsx" });
  #files = new Set<string>();
  // Specifiers, not resolved paths: a new file can change what an unchanged importer's specifier resolves to.
  #scanCache = new Map<string, { mtimeMs: number; size: number; specifiers: Bun.Import[] }>();
  #ready = false;

  constructor(app: App, logger: Logger) {
    this.#app = app;
    this.#logger = logger;
  }

  get ready() {
    return this.#ready;
  }

  has(file: string) {
    return this.#files.has(path.resolve(file));
  }

  async touchedBy(files: readonly string[]): Promise<string[] | null> {
    const loaded = files.filter((file) => this.has(file));
    if (!(await this.refresh()) || this.#files.size === 0) return null;
    return [...new Set([...loaded, ...files.filter((file) => this.has(file))])];
  }

  async fingerprint(): Promise<SourceFingerprints> {
    const stamps = await Promise.all(
      [...this.#files].map(async (file) => {
        const stats = await stat(file).catch(() => null);
        return [file, stats ? BackendImportGraph.#stampOf(stats) : "(gone)"] as const;
      }),
    );
    return new Map(stamps);
  }

  /** As of the last scan, which every backend start and every batch the host acts on makes. */
  get scanned(): SourceFingerprints {
    return new Map(
      [...this.#files].flatMap((file) => {
        const scan = this.#scanCache.get(file);
        return scan ? [[file, BackendImportGraph.#stampOf(scan)] as const] : [];
      }),
    );
  }

  static #stampOf({ mtimeMs, size }: { mtimeMs: number; size: number }): string {
    return `${Math.round(mtimeMs)}:${size}`;
  }

  async refresh(): Promise<boolean> {
    try {
      const files = await this.#build();
      this.#files = files;
      this.#ready = true;
      this.#logger.verbose(`[backend-graph] scanned ${files.size} files`);
      return true;
    } catch (err) {
      this.#ready = this.#files.size > 0;
      this.#logger.warn(
        `[backend-graph] scan failed; ${this.#ready ? "using previous graph" : "with no graph"}: ${err instanceof Error ? err.message : String(err)}`,
      );
      return this.#ready;
    }
  }

  async #build(): Promise<Set<string>> {
    const roots = await this.#entrypoints();
    const files = new Set<string>();
    const queue = [...roots];
    const workspaceRoot = path.resolve(this.#app.workspace.workspaceRoot);

    while (queue.length > 0) {
      const current = path.resolve(queue.pop() as string);
      if (files.has(current)) continue;
      if (!this.#isWorkspaceSource(current, workspaceRoot)) continue;
      const imports = await this.#importsOf(current);
      if (!imports) continue;

      files.add(current);
      const importerDir = path.dirname(current);
      for (const imp of imports) {
        if (!GRAPH_IMPORT_KINDS.has(imp.kind) || !imp.path || NON_SOURCE_EXT_RE.test(imp.path)) continue;
        const resolved = this.#resolve(imp.path, importerDir);
        if (!resolved || files.has(resolved)) continue;
        queue.push(resolved);
      }
    }
    // Files that dropped out of the graph would otherwise be cached for the life of the dev session.
    for (const cached of this.#scanCache.keys()) if (!files.has(cached)) this.#scanCache.delete(cached);
    return files;
  }

  async #importsOf(file: string): Promise<Bun.Import[] | null> {
    const stats = await stat(file).catch(() => null);
    if (!stats?.isFile()) return null;
    const mtimeMs = Math.round(stats.mtimeMs);
    const cached = this.#scanCache.get(file);
    if (cached && cached.mtimeMs === mtimeMs && cached.size === stats.size) return cached.specifiers;
    const specifiers = this.#scanImports(file, await Bun.file(file).text());
    this.#scanCache.set(file, { mtimeMs, size: stats.size, specifiers });
    return specifiers;
  }

  async #entrypoints(): Promise<string[]> {
    const roots = [
      `${this.#app.cwdPath}/main.ts`,
      `${this.#app.cwdPath}/server.ts`,
      ...Object.values(AppWorkerPath.sources()),
    ];
    const existing: string[] = [];
    for (const root of roots) {
      const abs = path.resolve(root);
      if (await Bun.file(abs).exists()) existing.push(abs);
    }
    return existing;
  }

  #resolve(specifier: string, importerDir: string): string | null {
    try {
      const resolved = Bun.resolveSync(specifier, importerDir);
      if (!path.isAbsolute(resolved)) return null;
      if (!BackendImportGraph.#isTracked(resolved)) return null;
      return path.resolve(resolved);
    } catch {
      return null;
    }
  }

  #isWorkspaceSource(file: string, workspaceRoot: string): boolean {
    const rel = path.relative(workspaceRoot, file);
    if (rel.startsWith("..") || path.isAbsolute(rel)) return false;
    if (rel.includes(`${path.sep}node_modules${path.sep}`) || rel.includes(`${path.sep}.akan${path.sep}`)) return false;
    return BackendImportGraph.#isTracked(file);
  }

  static #isTracked(file: string): boolean {
    return DevChangePlanner.isSourceFile(file) || DevChangePlanner.isDataFile(file);
  }

  #scanImports(file: string, source: string): Bun.Import[] {
    const ext = path.extname(file).toLowerCase();
    if (ext === ".json") return [];
    if (ext === ".tsx") return this.#tsxTranspiler.scanImports(source);
    if (ext === ".jsx") return this.#jsxTranspiler.scanImports(source);
    if (ext === ".js" || ext === ".mjs" || ext === ".cjs") return this.#jsTranspiler.scanImports(source);
    return this.#tsTranspiler.scanImports(source);
  }
}
