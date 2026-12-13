import path from "node:path";

export const MODULE_EXTS = [".ts", ".tsx", ".js", ".jsx", ".mjs", ".cjs"] as const;

const moduleExts = new Set<string>(MODULE_EXTS);

export const hasModuleExt = (file: string): boolean => moduleExts.has(path.extname(file));

export type FileExists = (absPath: string) => Promise<boolean>;

const onDisk: FileExists = (absPath) => Bun.file(absPath).exists();

export const resolveNamedFile = async (candidate: string, exists: FileExists = onDisk): Promise<string | null> => {
  if (await exists(candidate)) return candidate;
  if (hasModuleExt(candidate)) return null;
  for (const ext of MODULE_EXTS) {
    const file = `${candidate}${ext}`;
    if (await exists(file)) return file;
  }
  return null;
};

export const resolveIndexFile = async (dir: string, exists: FileExists = onDisk): Promise<string | null> => {
  for (const ext of MODULE_EXTS) {
    const file = path.join(dir, `index${ext}`);
    if (await exists(file)) return file;
  }
  return null;
};

export const resolveFileCandidate = async (candidate: string, exists: FileExists = onDisk): Promise<string | null> => {
  const named = await resolveNamedFile(candidate, exists);
  if (named || hasModuleExt(candidate)) return named;
  return await resolveIndexFile(candidate, exists);
};

export const resolveModuleFile = (fromFile: string, specifier: string, exists?: FileExists): Promise<string | null> =>
  resolveFileCandidate(path.resolve(path.dirname(fromFile), specifier), exists);

interface WildcardPath {
  prefix: string;
  targets: string[];
}

export class TsconfigPaths {
  readonly #root: string;
  readonly #exact = new Map<string, string[]>();
  readonly #wildcards: WildcardPath[] = [];

  constructor(workspaceRoot: string, paths: Record<string, string[]> = {}) {
    this.#root = workspaceRoot;
    for (const [pattern, targets] of Object.entries(paths)) {
      const listed = targets.filter(Boolean);
      if (pattern.endsWith("/*"))
        this.#wildcards.push({
          prefix: pattern.slice(0, -1),
          targets: listed.map((target) => (target.endsWith("/*") ? target.slice(0, -1) : target)),
        });
      else this.#exact.set(pattern, listed);
    }
    this.#wildcards.sort((a, b) => b.prefix.length - a.prefix.length);
  }

  exact(specifier: string): string[] {
    return (this.#exact.get(specifier) ?? []).map((target) => path.resolve(this.#root, target));
  }

  exactEntries(): [pattern: string, files: string[]][] {
    return [...this.#exact.keys()].map((pattern) => [pattern, this.exact(pattern)]);
  }

  wildcard(specifier: string): string[] | null {
    const matched = this.#wildcards.find(({ prefix }) => specifier.startsWith(prefix));
    if (!matched) return null;
    const rest = specifier.slice(matched.prefix.length);
    return matched.targets.map((target) => path.resolve(this.#root, target + rest));
  }
}
