import fs from "node:fs";
import path from "node:path";
import { Logger } from "akanjs/common";
import { parseSourceWithoutParents, ts } from "../util/typescript";
import { MODULE_EXTS, resolveModuleFile } from "./moduleResolution";
import { readModuleSource } from "./moduleSource";
import { isUseClient, type NamedItem } from "./moduleSyntax";

export interface BarrelExportTarget {
  subpath: string;
  originalName: string;
  /** `export * as name from`: an import of the name binds the whole module at `subpath`. */
  namespace?: boolean;
}

export type BarrelExportMap = Map<string, BarrelExportTarget>;

export interface PackageEntry {
  pkgName: string;
  /** Absolute path of the barrel entry file. */
  entryFile: string;
  /** Absolute base directory for subpath computation, typically `dirname(entryFile)`. */
  pkgDir: string;
  /** Emit absolute file paths: an installed package's exports name its barrels, never the files behind them. */
  preserveFilePath?: boolean;
  /** The installed package's own folder: its entry may re-export a file beside the entry's folder (`../vendor/x`). */
  rootDir?: string;
}

export interface BarrelAnalyzerOptions {
  resolvePackage: (pkgName: string) => Promise<PackageEntry | null>;
  /** Resolves to an absolute file path on disk. */
  resolveRelative?: (fromFile: string, relSpec: string) => Promise<string | null>;
  /** Maps a name the barrel entry re-exports from a package to that package, when it resolves the same from here. */
  packageRoot?: string;
}

// `Transpiler.scan` gives the export names but not their sources, which takes a parse; most files behind a barrel
// re-export nothing, and this spares them one.
const REEXPORT_RE = /(?:^|\n)\s*export\s+(?:type\s+)?[*{]/;

// `Transpiler.scan` has no file path to resolve a macro import from, so a module calling one fails as "Parse error".
const MACRO_ATTR_RE = /\swith\s*\{\s*type\s*:\s*["']macro["']\s*\}/g;

interface Reexport {
  spec: string;
  namespace?: string;
  named?: NamedItem[];
}

interface BarrelWalk {
  visited: Set<string>;
  read: Set<string>;
  /** The subpaths of the `"use client"` files read so far. */
  client: Set<string>;
  following: Set<string>;
}

export class BarrelAnalyzer {
  readonly #logger = new Logger("BarrelAnalyzer");
  readonly #opts: BarrelAnalyzerOptions;
  readonly #cache = new Map<string, Promise<BarrelExportMap | null>>();
  readonly #read = new Map<string, Set<string>>();
  readonly #realDirs = new Map<string, string>();
  readonly #tsTranspiler = new Bun.Transpiler({ loader: "ts" });
  readonly #tsxTranspiler = new Bun.Transpiler({ loader: "tsx" });

  constructor(opts: BarrelAnalyzerOptions) {
    this.#opts = opts;
  }

  analyze(pkgName: string): Promise<BarrelExportMap | null> {
    const cached = this.#cache.get(pkgName);
    if (cached) return cached;
    const promise = this.#analyzeSafe(pkgName);
    this.#cache.set(pkgName, promise);
    return promise;
  }

  async filesOf(pkgName: string): Promise<string[]> {
    await this.analyze(pkgName);
    return [...(this.#read.get(pkgName) ?? [])];
  }

  //? A file beside one the analysis read counts too: created, it can take over a star export's specifier (`Foo.tsx`
  //? beside `Foo/index.tsx`) with no read file changed. Both sides by realpath: a watcher names a symlinked lib's
  //? files by their real path, where the walk went through the link.
  forget(files: string[]): Map<string, Promise<BarrelExportMap | null>> {
    const dirs = new Set(files.map((file) => realDirOf(file)));
    const forgotten = new Map<string, Promise<BarrelExportMap | null>>();
    for (const [pkgName, read] of this.#read) {
      const analysis = this.#cache.get(pkgName);
      if (!analysis || ![...read].some((file) => dirs.has(this.#realDirOf(file)))) continue;
      forgotten.set(pkgName, analysis);
      this.#cache.delete(pkgName);
      this.#read.delete(pkgName);
    }
    return forgotten;
  }

  #realDirOf(file: string): string {
    let dir = this.#realDirs.get(file);
    if (dir === undefined) {
      dir = realDirOf(file);
      this.#realDirs.set(file, dir);
    }
    return dir;
  }

  async #analyzeSafe(pkgName: string): Promise<BarrelExportMap | null> {
    try {
      const pkg = await this.#opts.resolvePackage(pkgName);
      if (!pkg) return null;
      const map: BarrelExportMap = new Map();
      const read = new Set<string>();
      this.#read.set(pkgName, read);
      const following = new Set([pkg.entryFile]);
      await this.#walk(pkg.entryFile, pkg, map, { visited: new Set(), read, client: new Set(), following });
      return map;
    } catch (err) {
      this.#logger.error(`analyze failed for ${pkgName}: ${(err as Error).message}`);
      return null;
    }
  }

  async #walk(absFile: string, pkg: PackageEntry, map: BarrelExportMap, walk: BarrelWalk): Promise<void> {
    if (walk.visited.has(absFile)) return;
    walk.visited.add(absFile);
    walk.read.add(absFile);
    const file = Bun.file(absFile);
    if (!(await file.exists())) return;
    const source = readModuleSource(absFile);
    const currentSubpath = this.#subpathFor(pkg, absFile);
    if (!currentSubpath) return;
    const useClient = isUseClient(source);
    if (useClient) walk.client.add(currentSubpath);

    // scan leaves out `export *` names (they surface only as imports), so star re-exports are walked below.
    const authoritative = this.#scanExports(source, absFile);
    // Barrels rarely proxy defaults, and rewriting `import X from "pkg"` needs different semantics.
    authoritative.delete("default");

    const attributed = new Set<string>();
    const attribute = (items: NamedItem[], subpath: string, source?: BarrelExportMap | null) => {
      for (const item of items) {
        if (item.isType || item.imported === "default" || !authoritative.has(item.local)) continue;
        const target = source?.get(item.imported) ?? { subpath, originalName: item.imported };
        //? Only the file passing the name on makes it client code: imported from its own file, it would run on the server.
        if (useClient && !walk.client.has(target.subpath)) continue;
        attributed.add(item.local);
        if (!map.has(item.local)) map.set(item.local, target);
      }
    };

    // A module's own exports shadow the names its stars bring (ES), so every one is mapped before a star is walked.
    const starSpecs: string[] = [];
    for (const { spec, namespace, named } of REEXPORT_RE.test(source) ? reexportsOf(absFile, source) : []) {
      if (!isRelative(spec)) {
        if (named && absFile === pkg.entryFile && this.#isSamePackage(spec, absFile)) attribute(named, spec);
        continue;
      }

      if (namespace !== undefined) {
        if (!authoritative.has(namespace)) continue;
        attributed.add(namespace);
        const targetAbs = await this.#resolveRel(absFile, spec);
        const targetSubpath = targetAbs ? this.#subpathFor(pkg, targetAbs) : null;
        if (targetSubpath && !map.has(namespace))
          map.set(namespace, { subpath: targetSubpath, originalName: namespace, namespace: true });
        continue;
      }

      if (!named) {
        starSpecs.push(spec);
        continue;
      }
      const targetAbs = await this.#resolveRel(absFile, spec);
      if (!targetAbs) continue;
      const targetSubpath = this.#subpathFor(pkg, targetAbs);
      if (targetSubpath) attribute(named, targetSubpath, await this.#exportsOf(targetAbs, pkg, walk));
    }

    for (const name of authoritative) {
      if (attributed.has(name)) continue;
      if (map.has(name)) continue;
      map.set(name, { subpath: currentSubpath, originalName: name });
    }

    for (const spec of starSpecs) {
      const targetAbs = await this.#resolveRel(absFile, spec);
      if (targetAbs) await this.#walk(targetAbs, pkg, map, walk);
    }
  }

  //? A name re-exported by name from a barrel is mapped to the file that declares it, as a star walk would map it:
  //? a rewrite to the barrel itself would load every module behind it.
  async #exportsOf(absFile: string, pkg: PackageEntry, walk: BarrelWalk): Promise<BarrelExportMap | null> {
    if (walk.following.has(absFile)) return null;
    const map: BarrelExportMap = new Map();
    const following = new Set([...walk.following, absFile]);
    await this.#walk(absFile, pkg, map, { ...walk, visited: new Set(), following });
    return map;
  }

  #scanExports(source: string, absFile: string): Set<string> {
    try {
      const transpiler = [".tsx", ".jsx"].includes(path.extname(absFile)) ? this.#tsxTranspiler : this.#tsTranspiler;
      const { exports } = transpiler.scan(source.replaceAll(MACRO_ATTR_RE, ""));
      return new Set(exports);
    } catch (err) {
      this.#logger.error(`scan failed for ${absFile}: ${(err as Error).message}`);
      return new Set();
    }
  }

  #subpathFor(pkg: PackageEntry, absFile: string): string | null {
    const rel = path.relative(pkg.pkgDir, absFile);
    if (!rel || path.isAbsolute(rel)) return null;
    if (rel.startsWith("..")) {
      const inPackage = pkg.preserveFilePath && pkg.rootDir ? path.relative(pkg.rootDir, absFile) : "..";
      if (inPackage.startsWith("..") || path.isAbsolute(inPackage)) return null;
    }
    if (pkg.preserveFilePath) return absFile.split(path.sep).join("/");
    const ext = MODULE_EXTS.find((candidate) => rel.endsWith(candidate));
    const parts = (ext ? rel.slice(0, -ext.length) : rel).split(path.sep);
    // `xxx/index` collapses to `xxx`: callers import `@pkg/xxx`, never `@pkg/xxx/index`.
    if (parts[parts.length - 1] === "index") parts.pop();
    const tail = parts.join("/");
    return tail === "" ? pkg.pkgName : `${pkg.pkgName}/${tail}`;
  }

  #isSamePackage(spec: string, absFile: string): boolean {
    const root = this.#opts.packageRoot;
    if (!root) return false;
    try {
      return Bun.resolveSync(spec, path.dirname(absFile)) === Bun.resolveSync(spec, root);
    } catch {
      return false;
    }
  }

  async #resolveRel(fromFile: string, relSpec: string): Promise<string | null> {
    if (this.#opts.resolveRelative) return this.#opts.resolveRelative(fromFile, relSpec);
    return resolveModuleFile(fromFile, relSpec);
  }
}

const reexportsOf = (absFile: string, source: string): Reexport[] =>
  parseSourceWithoutParents(absFile, source).statements.flatMap((statement): Reexport[] => {
    if (!ts.isExportDeclaration(statement) || !statement.moduleSpecifier) return [];
    if (!ts.isStringLiteral(statement.moduleSpecifier)) return [];
    const spec = statement.moduleSpecifier.text;
    const clause = statement.exportClause;
    if (!clause) return [{ spec }];
    if (ts.isNamespaceExport(clause)) return [{ spec, namespace: clause.name.text }];
    const named = clause.elements.map(({ name, propertyName, isTypeOnly }) => ({
      imported: (propertyName ?? name).text,
      local: name.text,
      isType: isTypeOnly,
    }));
    return [{ spec, named }];
  });

const realDirOf = (file: string): string => {
  const dir = path.dirname(path.resolve(file));
  try {
    return fs.realpathSync.native(dir);
  } catch {
    // A directory removed with the file keeps its own path.
    return dir;
  }
};

const isRelative = (spec: string): boolean => {
  return spec.startsWith("./") || spec.startsWith("../") || spec === "." || spec === "..";
};
