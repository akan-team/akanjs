import path from "node:path";
import type { App } from "../commandDecorators";
import { TsconfigPaths } from "../transforms/moduleResolution";

const CSS_IMPORT_EXTS = ["", ".css", "/styles.css", "/index.css"] as const;

export class CssImportResolver {
  #workspaceRoot: string;
  #paths: TsconfigPaths;

  constructor(workspaceRoot: string, paths: Record<string, string[]> = {}) {
    this.#workspaceRoot = workspaceRoot;
    this.#paths = new TsconfigPaths(workspaceRoot, paths);
  }

  static async create(app: App): Promise<CssImportResolver> {
    const tsconfig = await app.getTsConfig();
    return new CssImportResolver(app.workspace.workspaceRoot, tsconfig.compilerOptions.paths ?? {});
  }

  async resolve(id: string, fromBase: string): Promise<string | null> {
    for (const resolve of [
      () => this.#resolveWithTsconfig(id),
      () => this.#resolveCssWith(fromBase, (base) => Bun.resolveSync(id, base)),
      () => this.#resolveCssWith(fromBase, (base) => require.resolve(id, { paths: [base] })),
      () => this.#resolvePackageStyle(id, fromBase),
    ]) {
      const resolved = await resolve();
      if (resolved) return resolved;
    }
    return null;
  }

  #resolveCssWith(fromBase: string, resolveFrom: (base: string) => string): string | null {
    for (const base of this.#resolutionBases(fromBase)) {
      try {
        const resolved = resolveFrom(base);
        if (CssImportResolver.isCssFile(resolved)) return resolved;
      } catch {
        // Try the next known package resolution root.
      }
    }
    return null;
  }

  async #resolveWithTsconfig(id: string): Promise<string | null> {
    for (const candidate of [...this.#paths.exact(id), ...(this.#paths.wildcard(id) ?? [])]) {
      const resolved = await this.#firstExisting(candidate);
      if (resolved) return resolved;
    }
    return null;
  }

  async #resolvePackageStyle(id: string, fromBase: string): Promise<string | null> {
    const pkgName = CssImportResolver.getPackageName(id);
    if (!pkgName) return null;
    for (const base of this.#resolutionBases(fromBase)) {
      try {
        const pkgPath = require.resolve(`${pkgName}/package.json`, { paths: [base] });
        const resolved = await this.#resolvePackageStyleFromPackageJson(id, pkgName, pkgPath);
        if (resolved) return resolved;
      } catch {
        // Try the next known package resolution root.
      }
    }
    for (const pkgPath of this.#packageJsonCandidates(pkgName)) {
      const resolved = await this.#resolvePackageStyleFromPackageJson(id, pkgName, pkgPath);
      if (resolved) return resolved;
    }
    return null;
  }

  async #resolvePackageStyleFromPackageJson(id: string, pkgName: string, pkgPath: string): Promise<string | null> {
    try {
      if (!(await Bun.file(pkgPath).exists())) return null;
      const pkgDir = path.dirname(pkgPath);
      const pkg = await Bun.file(pkgPath).json();
      const subpath = id === pkgName ? "." : `.${id.slice(pkgName.length)}`;
      const exportValue = pkg.exports?.[subpath];
      const exportedEntry =
        typeof exportValue === "string"
          ? exportValue
          : exportValue?.style || exportValue?.import || exportValue?.default;
      if (exportedEntry) return await this.#firstExisting(path.resolve(pkgDir, exportedEntry));
      //* A subpath resolves literally: the package's own style entry would silently load a different stylesheet.
      if (subpath !== ".") return await this.#firstExisting(path.resolve(pkgDir, subpath));
      return await this.#firstExisting(path.resolve(pkgDir, pkg.exports?.["."]?.style || pkg.style || "index.css"));
    } catch {
      return null;
    }
  }

  #resolutionBases(fromBase: string): string[] {
    return [fromBase, this.#workspaceRoot, path.dirname(Bun.main), path.resolve(path.dirname(Bun.main), "../..")];
  }

  #packageJsonCandidates(pkgName: string): string[] {
    return [
      path.join(this.#workspaceRoot, "pkgs", pkgName, "package.json"),
      path.join(this.#workspaceRoot, "node_modules", pkgName, "package.json"),
      path.join(path.dirname(Bun.main), "node_modules", pkgName, "package.json"),
      path.join(path.dirname(Bun.main), "../../", pkgName, "package.json"),
    ];
  }

  async #firstExisting(basePath: string): Promise<string | null> {
    for (const suffix of CSS_IMPORT_EXTS) {
      const candidate = path.normalize(`${basePath}${suffix}`);
      if (await Bun.file(candidate).exists()) return candidate;
    }
    return null;
  }

  static getPackageName(id: string): string | null {
    const parts = id.split("/");
    if (id.startsWith("@")) return parts.length >= 2 ? `${parts[0]}/${parts[1]}` : null;
    return parts[0] ?? null;
  }

  static isCssFile(filePath: string): boolean {
    return path.extname(filePath) === ".css";
  }
}
