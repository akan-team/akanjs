import { type Dirent, existsSync, readdirSync, realpathSync, statSync } from "node:fs";
import path from "node:path";

export interface IndexedSources {
  setFile(fileName: string, text: string): unknown;
  removeFile(fileName: string): unknown;
}

export interface IndexedRoot {
  root: string;
  index: IndexedSources;
}

export interface WorkspaceIndexHostOptions {
  readText: (fileName: string) => string | undefined;
  list: (root: string) => string[] | Promise<string[]>;
  onError: (fileName: string, error: unknown) => void;
}

const systemKinds = ["apps", "libs"];

const isDirectory = (dir: string) => {
  try {
    return statSync(dir).isDirectory();
  } catch {
    return false;
  }
};

const yieldToLoop = () => new Promise<void>((resolve) => setImmediate(resolve));

export class WorkspaceIndexHost<Entry extends IndexedRoot = IndexedRoot> {
  static readonly sourceGlob = "{apps,libs}/**/*.{ts,tsx}";
  //? A folder that is deleted, renamed or moved in may be one event for the folder and none for its files.
  static readonly folderGlob = "{apps,libs}/**";
  static readonly excludeGlob = "**/{node_modules,dist,.*}/**";
  static readonly editDelayMs = 150;
  static readonly filesPerYield = 200;
  static readonly #indexedPath = /^(apps|libs)\/(?!(?:.*\/)?(?:node_modules|dist|\.[^/]*)\/).*\.tsx?$/;

  static isSkippedDir(name: string) {
    return name === "node_modules" || name === "dist" || name.startsWith(".");
  }

  static relativeIn(root: string, fileName: string) {
    const relative = path.relative(root, fileName);
    if (relative === "" || relative === ".." || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative))
      return null;
    return relative.split(path.sep).join("/");
  }

  static isIndexed(root: string, fileName: string) {
    const relative = WorkspaceIndexHost.relativeIn(root, fileName);
    return relative !== null && WorkspaceIndexHost.#indexedPath.test(relative);
  }

  static isAkanRoot(dir: string) {
    return systemKinds.some((kind) => {
      try {
        return readdirSync(path.join(dir, kind)).some((system) =>
          existsSync(path.join(dir, kind, system, "akan.config.ts")),
        );
      } catch {
        return false;
      }
    });
  }

  static workspaceRootOf(dir: string): string | null {
    const parent = path.dirname(dir);
    if (WorkspaceIndexHost.isAkanRoot(dir)) return dir;
    return parent === dir ? null : WorkspaceIndexHost.workspaceRootOf(parent);
  }

  static listSources(root: string, dirs = systemKinds.map((kind) => path.join(root, kind))) {
    const found: string[] = [];
    const visited = new Set<string>();
    const walk = (dir: string) => {
      let entries: Dirent[];
      try {
        const real = realpathSync(dir);
        if (visited.has(real)) return;
        visited.add(real);
        entries = readdirSync(dir, { withFileTypes: true });
      } catch {
        return;
      }
      for (const entry of entries) {
        const at = path.join(dir, entry.name);
        const isDir = entry.isDirectory() || (entry.isSymbolicLink() && isDirectory(at));
        if (isDir && !WorkspaceIndexHost.isSkippedDir(entry.name)) walk(at);
        else if (!isDir && /\.tsx?$/.test(entry.name)) found.push(at);
      }
    };
    for (const dir of dirs) walk(dir);
    return found;
  }

  readonly #options: WorkspaceIndexHostOptions;
  readonly #pendingEdits = new Map<string, ReturnType<typeof setTimeout>>();
  //? Kept here, not asked of the index: the editor extension may run on a workspace's older `@akanjs/language`.
  readonly #indexed = new WeakMap<IndexedSources, Set<string>>();
  #entries: Entry[] = [];

  constructor(options: WorkspaceIndexHostOptions) {
    this.#options = options;
  }

  get entries(): readonly Entry[] {
    return this.#entries;
  }

  use(entries: Entry[]) {
    this.#entries = entries.toSorted((a, b) => b.root.length - a.root.length);
  }

  entryOf(fileName: string) {
    return this.#entries.find(({ root }) => WorkspaceIndexHost.relativeIn(root, fileName) !== null);
  }

  indexedEntryOf(fileName: string, entry = this.entryOf(fileName)) {
    return entry && WorkspaceIndexHost.isIndexed(entry.root, fileName) ? entry : undefined;
  }

  sourcesAt(target: string, entry = this.entryOf(target)) {
    if (!entry) return [];
    if (WorkspaceIndexHost.isIndexed(entry.root, target)) return [target];
    const relative = WorkspaceIndexHost.relativeIn(entry.root, target);
    if (relative === null || relative.split("/").some((name) => WorkspaceIndexHost.isSkippedDir(name))) return [];
    const indexed = [...(this.#indexed.get(entry.index) ?? [])].filter((fileName) =>
      fileName.startsWith(`${target}${path.sep}`),
    );
    const listed = isDirectory(target) ? WorkspaceIndexHost.listSources(entry.root, [target]) : [];
    return [
      ...new Set([...indexed, ...listed.filter((fileName) => WorkspaceIndexHost.isIndexed(entry.root, fileName))]),
    ];
  }

  async sourcesOf(root: string) {
    return (await this.#options.list(root)).filter((fileName) => WorkspaceIndexHost.isIndexed(root, fileName));
  }

  async fill(index: IndexedSources, files: string[], isCurrent: () => boolean = () => true) {
    const failures: unknown[] = [];
    for (const [at, fileName] of files.entries()) {
      if (at % WorkspaceIndexHost.filesPerYield === WorkspaceIndexHost.filesPerYield - 1) {
        await yieldToLoop();
        if (!isCurrent()) return null;
      }
      const text = this.#options.readText(fileName);
      try {
        if (text !== undefined) this.#set(index, fileName, text);
      } catch (error) {
        failures.push(error);
      }
    }
    return { failures };
  }

  update(fileName: string, text: string | undefined, entry = this.indexedEntryOf(fileName)) {
    if (!entry) return false;
    try {
      if (text === undefined) {
        this.#indexed.get(entry.index)?.delete(fileName);
        entry.index.removeFile(fileName);
      } else this.#set(entry.index, fileName, text);
    } catch (error) {
      this.#options.onError(fileName, error);
    }
    return true;
  }

  #set(index: IndexedSources, fileName: string, text: string) {
    const indexed = this.#indexed.get(index) ?? new Set();
    this.#indexed.set(index, indexed.add(fileName));
    index.setFile(fileName, text);
  }

  refresh(fileName: string) {
    return this.update(fileName, this.#options.readText(fileName));
  }

  schedule(fileName: string, onUpdated?: () => void) {
    clearTimeout(this.#pendingEdits.get(fileName));
    this.#pendingEdits.set(
      fileName,
      setTimeout(() => {
        this.#pendingEdits.delete(fileName);
        this.refresh(fileName);
        onUpdated?.();
      }, WorkspaceIndexHost.editDelayMs),
    );
  }

  cancel(fileName: string) {
    clearTimeout(this.#pendingEdits.get(fileName));
    this.#pendingEdits.delete(fileName);
  }

  flush() {
    for (const [fileName, timer] of this.#pendingEdits) {
      clearTimeout(timer);
      this.refresh(fileName);
    }
    this.#pendingEdits.clear();
  }

  clear() {
    for (const timer of this.#pendingEdits.values()) clearTimeout(timer);
    this.#pendingEdits.clear();
  }
}
