import { mkdir, readFile, rm } from "node:fs/promises";
import path from "node:path";
import { barrelFacetDirs, generatedModuleUiIndexPattern, modulePathOf, moduleUiRoleOf } from "akanjs/common";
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
      const indexPath = this.#facetIndexFor(file) ?? this.#moduleIndexFor(file);
      if (indexPath) indexPaths.add(indexPath);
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

  #moduleIndexFor(file: string): string | null {
    const module = this.#modulePathOf(path.resolve(file));
    if (!module?.file || module.file.includes("/") || !moduleUiRoleOf(module.file)) return null;
    return path.join(this.#workspaceRoot, module.dir, "index.ts");
  }

  #modulePathOf(abs: string) {
    return modulePathOf(path.relative(this.#workspaceRoot, abs).split(path.sep).join("/"));
  }

  async #syncIndex(indexPath: string): Promise<boolean> {
    const dir = path.dirname(indexPath);
    const module = this.#modulePathOf(dir);
    const current = await readFile(indexPath, "utf8").catch(() => null);
    const content = module
      ? await ModuleLayout.uiIndexOf(dir, module.kind, module.name)
      : await this.#facetContent(dir);
    if (content === null) {
      //? An `index.ts` a person wrote in a module without components is git-ignored, so it has no other copy.
      if (current === null || !generatedModuleUiIndexPattern.test(current)) return false;
      await rm(indexPath, { force: true });
      return true;
    }

    if (current === content) return false;
    await mkdir(dir, { recursive: true });
    await FileSys.writeTextAtomic(indexPath, content);
    return true;
  }

  async #facetContent(dir: string): Promise<string | null> {
    return (await ModuleLayout.isDir(dir)) ? await ModuleLayout.facetIndexOf(dir) : null;
  }
}

const formatError = (err: unknown) => (err instanceof Error ? err.message : String(err));
