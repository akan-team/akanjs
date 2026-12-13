import { mkdir, readdir, readFile, rm, stat } from "node:fs/promises";
import path from "node:path";
import { barrelFacetDirs, facetBarrelOf, modulePathOf } from "akanjs/common";
import { FileSys } from "../util/fileSys";
import { ModuleLayout } from "../workspace/moduleLayout";

const BARREL_FACETS = new Set<string>(barrelFacetDirs);

export interface GeneratedIndexSyncResult {
  changedFiles: string[];
  errors: string[];
}

export interface DevGeneratedIndexSyncOptions {
  workspaceRoot: string;
}

export class DevGeneratedIndexSync {
  readonly #workspaceRoot: string;

  constructor({ workspaceRoot }: DevGeneratedIndexSyncOptions) {
    this.#workspaceRoot = path.resolve(workspaceRoot);
  }

  async syncForBatch(files: string[]): Promise<GeneratedIndexSyncResult> {
    const indexPaths = new Set<string>();
    const errors: string[] = [];

    for (const file of files) {
      const facetIndex = this.#facetIndexFor(file);
      if (facetIndex) indexPaths.add(facetIndex);
      const moduleIndex = await this.#moduleIndexForDirectoryEvent(file).catch((err) => {
        errors.push(`[generated-index] module detection failed for ${file}: ${formatError(err)}`);
        return null;
      });
      if (moduleIndex) indexPaths.add(moduleIndex);
    }

    const changedFiles: string[] = [];
    for (const indexPath of [...indexPaths].sort()) {
      try {
        const changed = await this.#syncIndex(indexPath);
        if (changed) changedFiles.push(indexPath);
      } catch (err) {
        errors.push(`[generated-index] sync failed for ${indexPath}: ${formatError(err)}`);
      }
    }

    return { changedFiles, errors };
  }

  #facetIndexFor(file: string): string | null {
    const abs = path.resolve(file);
    const rel = path.relative(this.#workspaceRoot, abs);
    if (rel.startsWith("..") || path.isAbsolute(rel)) return null;
    const parts = rel.split(path.sep).filter(Boolean);
    if (parts.length < 4) return null;
    const [scope, project, facet, child] = parts;
    if ((scope !== "apps" && scope !== "libs") || !project || !facet || !BARREL_FACETS.has(facet)) return null;
    if (!child || child.startsWith(".") || child === "index.ts" || child === "index.tsx") return null;
    return path.join(this.#workspaceRoot, scope, project, facet, "index.ts");
  }

  async #moduleIndexForDirectoryEvent(file: string): Promise<string | null> {
    const abs = path.resolve(file);
    const rel = path.relative(this.#workspaceRoot, abs);
    if (rel.startsWith("..") || path.isAbsolute(rel)) return null;
    const parts = rel.split(path.sep).filter(Boolean);
    if (parts.length !== 4 && parts.length !== 5) return null;
    const [scope, project, libSegment, moduleSegment, scalarSegment] = parts;
    if ((scope !== "apps" && scope !== "libs") || !project || libSegment !== "lib") return null;

    const isExistingDirectory = await stat(abs)
      .then((s) => s.isDirectory())
      .catch(() => false);
    const looksLikeDeletedDirectory = !path.extname(abs);
    if (!isExistingDirectory && !looksLikeDeletedDirectory) return null;

    if (moduleSegment === "__scalar" && scalarSegment) {
      return path.join(this.#workspaceRoot, scope, project, "lib", "__scalar", scalarSegment, "index.ts");
    }
    if (!moduleSegment || moduleSegment === "__scalar") return null;
    return path.join(this.#workspaceRoot, scope, project, "lib", moduleSegment, "index.ts");
  }

  async #syncIndex(indexPath: string): Promise<boolean> {
    const dir = path.dirname(indexPath);
    const content = await this.#contentForIndex(indexPath);
    if (content === null) {
      if (!(await exists(indexPath))) return false;
      await rm(indexPath, { force: true });
      return true;
    }

    const current = await readFile(indexPath, "utf8").catch(() => null);
    if (current === content) return false;
    await mkdir(dir, { recursive: true });
    await FileSys.writeTextAtomic(indexPath, content);
    return true;
  }

  async #contentForIndex(indexPath: string): Promise<string | null> {
    const parts = path.relative(this.#workspaceRoot, indexPath).split(path.sep).filter(Boolean);
    const facet = parts.at(-2);
    if (facet && BARREL_FACETS.has(facet)) return this.#facetContent(path.dirname(indexPath));
    return this.#moduleContent(path.dirname(indexPath));
  }

  async #facetContent(dir: string): Promise<string | null> {
    const entries = await readdir(dir, { withFileTypes: true }).catch(() => null);
    if (!entries) return null;
    const files = entries.filter((entry) => entry.isFile()).map((entry) => entry.name);
    const dirs = entries.filter((entry) => entry.isDirectory()).map((entry) => entry.name);
    return facetBarrelOf(path.basename(dir), files, dirs);
  }

  async #moduleContent(dir: string): Promise<string | null> {
    const module = modulePathOf(path.relative(this.#workspaceRoot, dir).split(path.sep).join("/"));
    return module && !module.file ? await ModuleLayout.uiIndexOf(dir, module.kind, module.name) : null;
  }
}

const exists = async (file: string) =>
  stat(file)
    .then(() => true)
    .catch(() => false);

const formatError = (err: unknown) => (err instanceof Error ? err.message : String(err));
