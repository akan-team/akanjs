import { readdir, readFile, stat } from "node:fs/promises";
import path from "node:path";
import ignore from "ignore";
import ts from "typescript";
import { AbstractDoc } from "./abstractDoc";
import type { SourceFileInfo } from "./qualityScanner";

type IgnoreFilter = ReturnType<typeof ignore>;

export interface SourceLister {
  list(dir: string): Promise<string[]>;
  read(file: string): Promise<string>;
}

interface ScopedIgnore {
  base: string;
  filter: IgnoreFilter;
}

const byCodeUnit = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

class DiskSourceLister implements SourceLister {
  readonly #workspaceRoot: string;

  constructor(workspaceRoot: string) {
    this.#workspaceRoot = workspaceRoot;
  }

  async list(dir: string) {
    const absoluteDir = path.join(this.#workspaceRoot, dir);
    if (!(await DiskSourceLister.#isDirectory(absoluteDir))) return [];
    const files: string[] = [];
    await this.#walk(absoluteDir, await this.#ignoresAbove(dir), files);
    return files;
  }

  async read(file: string) {
    return await readFile(path.join(this.#workspaceRoot, file), "utf8");
  }

  async #ignoresAbove(dir: string) {
    const parts = dir.split("/").filter(Boolean);
    const scopes: ScopedIgnore[] = [];
    for (let depth = 0; depth < parts.length; depth++) {
      const scope = await this.#ignoreIn(parts.slice(0, depth).join("/"));
      if (scope) scopes.push(scope);
    }
    return scopes;
  }

  async #ignoreIn(base: string): Promise<ScopedIgnore | null> {
    const gitIgnorePath = path.join(this.#workspaceRoot, base, ".gitignore");
    if (!(await Bun.file(gitIgnorePath).exists())) return null;
    return { base, filter: ignore().add((await readFile(gitIgnorePath, "utf8")).split(/\r?\n/)) };
  }

  async #walk(absoluteDir: string, scopes: ScopedIgnore[], files: string[]) {
    const dir = path.relative(this.#workspaceRoot, absoluteDir).split(path.sep).join("/");
    const own = await this.#ignoreIn(dir);
    const inScope = own ? [...scopes, own] : scopes;
    for (const entry of await readdir(absoluteDir, { withFileTypes: true })) {
      const relativePath = `${dir}/${entry.name}`;
      if (entry.name === ".git" || entry.name === "node_modules") continue;
      if (DiskSourceLister.#ignored(relativePath, entry.isDirectory(), inScope)) continue;
      if (entry.isDirectory()) await this.#walk(path.join(absoluteDir, entry.name), inScope, files);
      else files.push(relativePath);
    }
  }

  static #ignored(relativePath: string, isDirectory: boolean, scopes: ScopedIgnore[]) {
    return scopes.some(({ base, filter }) => {
      const scoped = base ? relativePath.slice(base.length + 1) : relativePath;
      return filter.ignores(scoped) || (isDirectory && filter.ignores(`${scoped}/`));
    });
  }

  static async #isDirectory(absolutePath: string) {
    try {
      return (await stat(absolutePath)).isDirectory();
    } catch {
      return false;
    }
  }
}

class TreeSourceLister implements SourceLister {
  readonly #tree: ReadonlyMap<string, string>;

  constructor(tree: ReadonlyMap<string, string>) {
    this.#tree = tree;
  }

  async list(dir: string) {
    return [...this.#tree.keys()].filter((file) => file.startsWith(`${dir}/`) && !file.includes("/node_modules/"));
  }

  async read(file: string) {
    return this.#tree.get(file) ?? "";
  }
}

export class WorkspaceSourceFiles {
  readonly #workspaceRoot: string;
  readonly #lister: SourceLister;
  readonly #parsed = new Map<string, Promise<SourceFileInfo>>();

  constructor(workspaceRoot: string, lister: SourceLister = new DiskSourceLister(workspaceRoot)) {
    this.#workspaceRoot = workspaceRoot;
    this.#lister = lister;
  }

  static ofTree(workspaceRoot: string, tree: ReadonlyMap<string, string>) {
    return new WorkspaceSourceFiles(workspaceRoot, new TreeSourceLister(tree));
  }

  static isSource(file: string) {
    return (
      ((file.endsWith(".ts") || file.endsWith(".tsx")) && !file.endsWith(".d.ts")) || AbstractDoc.isAbstractPath(file)
    );
  }

  async collect(dirs: string[] = ["apps", "libs"]) {
    return (await this.listAll(dirs)).filter(WorkspaceSourceFiles.isSource);
  }

  async listAll(dirs: string[]) {
    const files = new Set((await Promise.all(dirs.map((dir) => this.#lister.list(dir)))).flat());
    return [...files].sort(byCodeUnit);
  }

  async text(file: string) {
    return await this.#lister.read(file);
  }

  read(file: string): Promise<SourceFileInfo> {
    let parsed = this.#parsed.get(file);
    if (!parsed) {
      parsed = this.#parse(file);
      this.#parsed.set(file, parsed);
    }
    return parsed;
  }

  async #parse(file: string): Promise<SourceFileInfo> {
    const content = await this.#lister.read(file);
    const scriptKind = file.endsWith(".tsx") ? ts.ScriptKind.TSX : ts.ScriptKind.TS;
    return {
      file,
      absolutePath: path.join(this.#workspaceRoot, file),
      content,
      sourceFile: ts.createSourceFile(file, content, ts.ScriptTarget.Latest, true, scriptKind),
    };
  }
}
