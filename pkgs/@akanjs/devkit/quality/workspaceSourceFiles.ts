import { readFile } from "node:fs/promises";
import path from "node:path";
import { listIgnoredFiles } from "../util/ignoredFiles";
import { parseSource, ts } from "../util/typescript";
import { AbstractDoc } from "./abstractDoc";
import type { SourceFileInfo } from "./qualityScanner";

export interface SourceLister {
  list(dir: string): Promise<string[]>;
  read(file: string): Promise<string>;
}

const byCodeUnit = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

class DiskSourceLister implements SourceLister {
  readonly #workspaceRoot: string;

  constructor(workspaceRoot: string) {
    this.#workspaceRoot = workspaceRoot;
  }

  async list(dir: string) {
    return await listIgnoredFiles(this.#workspaceRoot, dir);
  }

  async read(file: string) {
    return await readFile(path.join(this.#workspaceRoot, file), "utf8");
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
  readonly #lists = new Map<string, Promise<string[]>>();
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
    const files = new Set((await Promise.all(dirs.map((dir) => this.#list(dir)))).flat());
    return [...files].sort(byCodeUnit);
  }

  #list(dir: string) {
    const listed = this.#lists.get(dir) ?? this.#lister.list(dir);
    this.#lists.set(dir, listed);
    return listed;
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
    let sourceFile: ts.SourceFile | null = null;
    return {
      file,
      absolutePath: path.join(this.#workspaceRoot, file),
      content,
      get sourceFile() {
        sourceFile ??= parseSource(file, content, scriptKind);
        return sourceFile;
      },
    };
  }
}
