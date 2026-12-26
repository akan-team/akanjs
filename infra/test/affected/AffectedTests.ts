import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";

interface SourceEdges {
  files: string[];
  folders: string[];
}

export interface AffectedTestsResult {
  /** Test files by the folder of the package, lib or app they belong to, both relative to the root. */
  tests: Map<string, string[]>;
  /** Changed files after which only the whole run is an answer. */
  unbounded: string[];
  /** Changed files no test reaches. */
  untested: string[];
}

/**
 * The test files a set of changed files can turn red: those that import one of them, over any number of steps, and
 * those that reach one by its path, as a guard over a folder, a spawned process and a recorded fixture do.
 */
export class AffectedTests {
  static readonly #code = /\.[cm]?[jt]sx?$/;
  static readonly #test = /\.(test|spec)\.tsx?$/;
  static readonly #skipped = new Set(["node_modules", "dist", "local", ".akan", ".git", "env"]);
  static readonly #packageOf = /^((?:pkgs\/@[^/]+|pkgs|libs|apps|infra|benchmarks)\/[^/]+)\//;
  static readonly #unbounded = /^(bun\.lock|bunfig\.toml|package\.json|tsconfig(\.[\w-]+)?\.json|patches\/.*)$/;
  static readonly #uiTest = /\.ui\.test\.tsx?$/;
  static readonly #signalPreload = "pkgs/akanjs/test/signalTest.preload.ts";
  static readonly #uiPreload = "pkgs/akanjs/test/uiTest.preload.ts";
  static readonly #transpiler = new Bun.Transpiler({ loader: "tsx" });

  readonly #root: string;
  readonly #sources: string[];
  readonly #edges = new Map<string, SourceEdges>();

  constructor(root: string) {
    this.#root = root;
    this.#sources = AffectedTests.#walk(root);
  }

  select(changed: string[]): AffectedTestsResult {
    const importers = new Map<string, string[]>();
    const folderReaders = new Map<string, string[]>();
    const add = (map: Map<string, string[]>, key: string, value: string) =>
      map.set(key, [...(map.get(key) ?? []), value]);
    for (const source of this.#sources) {
      const { files, folders } = this.#edgesOf(source);
      for (const file of files) add(importers, file, source);
      for (const folder of folders) add(folderReaders, folder, source);
    }
    const tests = new Set<string>();
    const untested: string[] = [];
    for (const file of changed) {
      const before = tests.size;
      const reached = new Set([file, ...this.#readersOf(file, folderReaders)]);
      for (const source of reached) for (const importer of importers.get(source) ?? []) reached.add(importer);
      const reachedTests = [...reached].filter((source) => this.#isTest(source));
      for (const test of reachedTests) tests.add(test);
      if (tests.size === before && !reachedTests.length) untested.push(file);
    }
    const byPackage = new Map<string, string[]>();
    for (const test of [...tests].toSorted()) {
      const folder = AffectedTests.#packageOf.exec(test)?.[1] ?? "";
      add(byPackage, folder, path.posix.relative(folder, test));
    }
    return { tests: byPackage, unbounded: changed.filter((file) => AffectedTests.#unbounded.test(file)), untested };
  }

  #isTest(source: string) {
    return AffectedTests.#test.test(source) && this.#isFile(source);
  }

  //? A source file that names a folder takes its assets from it, and a helper that names the whole repository starts
  //? processes there: only a test, or its fixture over a smaller folder, reads the code in it.
  *#readersOf(changed: string, folderReaders: Map<string, string[]>) {
    const isCode = AffectedTests.#code.test(changed);
    for (let folder = path.posix.dirname(changed); ; folder = path.posix.dirname(folder)) {
      for (const reader of folderReaders.get(folder) ?? []) {
        const isFixture = /\.fixture\.tsx?$/.test(reader);
        if (AffectedTests.#test.test(reader) || (folder !== "." && (isFixture || !isCode))) yield reader;
      }
      if (folder === ".") return;
    }
  }

  #edgesOf(source: string): SourceEdges {
    const known = this.#edges.get(source);
    if (known) return known;
    const text = readFileSync(path.join(this.#root, source), "utf8");
    const folder = path.posix.dirname(source);
    const files = new Set<string>();
    const folders = new Set<string>();
    for (const specifier of AffectedTests.#importsOf(text)) {
      const target = this.#targetOf(specifier, folder);
      if (target === null) continue;
      const candidates = AffectedTests.#modulesAt(target);
      const found = candidates.find((file) => this.#isFile(file));
      if (found) files.add(found);
      else if (existsSync(path.join(this.#root, target))) folders.add(target);
      // The change deleted what this still imports.
      else for (const candidate of candidates) files.add(candidate);
    }
    for (const target of AffectedTests.#pathsOf(text, source)) (this.#isFile(target) ? files : folders).add(target);
    const owner = AffectedTests.#packageOf.exec(source)?.[1];
    if (owner && /^(libs|apps)\//.test(owner) && AffectedTests.#test.test(source)) {
      files.add(AffectedTests.#signalPreload);
      if (AffectedTests.#uiTest.test(source)) files.add(AffectedTests.#uiPreload);
      folders.add(owner);
    }
    //? One leads to the other, which loads the client for a `*.ui.test.tsx` alone.
    if (source === AffectedTests.#signalPreload) files.delete(AffectedTests.#uiPreload);
    const edges = { files: [...files], folders: [...folders] };
    this.#edges.set(source, edges);
    return edges;
  }

  static #importsOf(text: string) {
    try {
      return AffectedTests.#transpiler.scanImports(text).map((found) => found.path);
    } catch {
      return [...text.matchAll(/(?:from|import|import\(|require\()\s*["']([^"']+)["']/g)].map(
        ([, specifier]) => specifier,
      );
    }
  }

  /** What the text names through `import.meta`: `path.join(import.meta.dir, "..", "x.ts")`, `${import.meta.dir}/x.ts`. */
  static #pathsOf(text: string, source: string) {
    const folder = path.posix.dirname(source);
    const targets: string[] = [];
    for (const [, parts] of text.matchAll(/(?<!\$\{)import\.meta\.dir(?:name)?\b((?:\s*,\s*["'][^"'\n]*["'])*)/g))
      targets.push(path.posix.join(folder, ...[...parts.matchAll(/["']([^"']*)["']/g)].map(([, part]) => part)));
    for (const [, rest] of text.matchAll(/\$\{import\.meta\.dir(?:name)?\}([\w@./-]*)/g))
      targets.push(path.posix.join(folder, rest));
    for (const [, relative] of text.matchAll(/["'](\.{1,2}\/[^"'\n]*)["']\s*,\s*import\.meta\.(?:url|dir)/g))
      targets.push(path.posix.join(folder, relative));
    return targets.map((target) => target.replace(/\/$/, ""));
  }

  #targetOf(specifier: string, folder: string) {
    const bare = specifier.replace(/\?.*$/, "");
    if (bare.startsWith(".")) return path.posix.join(folder, bare);
    const [scope, name = ""] = bare.split("/");
    if (scope === "@apps" || scope === "@libs") return `${scope.slice(1)}/${bare.slice(scope.length + 1)}`;
    const owner = scope.startsWith("@") ? `${scope}/${name}` : scope;
    return existsSync(path.join(this.#root, "pkgs", owner, "package.json")) ? `pkgs/${bare}` : null;
  }

  static #modulesAt(target: string) {
    return [target, `${target}.ts`, `${target}.tsx`, `${target}/index.ts`, `${target}/index.tsx`];
  }

  #isFile(target: string) {
    return statSync(path.join(this.#root, target), { throwIfNoEntry: false })?.isFile() ?? false;
  }

  static #walk(root: string) {
    const sources: string[] = [];
    const visit = (folder: string) => {
      for (const entry of readdirSync(path.join(root, folder), { withFileTypes: true })) {
        const child = `${folder}/${entry.name}`;
        if (entry.isDirectory()) {
          if (!AffectedTests.#skipped.has(entry.name)) visit(child);
        } else if (AffectedTests.#code.test(entry.name)) sources.push(child);
      }
    };
    for (const top of ["apps", "libs", "pkgs", "infra"]) if (existsSync(path.join(root, top))) visit(top);
    return sources;
  }
}
