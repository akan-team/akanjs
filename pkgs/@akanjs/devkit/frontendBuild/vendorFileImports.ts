import fs from "node:fs";
import path from "node:path";
import type { BunPlugin } from "bun";
import { ModuleRecord } from "../util/moduleRecord";
import { VendorNarrowing } from "./vendorNarrowing";
import { VENDOR_SPECIFIERS, type VendorSpecifier } from "./vendorSpecifiers";

const scriptExtensions = [".ts", ".tsx", ".js", ".jsx"];
//? Only the vendor a page loaded twice: a file of another vendor reached by its path stays in the build, as before.
const fileVendors: readonly VendorSpecifier[] = ["akanjs/client"];

//? A route build bundles a file of a vendor package reached by its path, beside the copy the vendor carries and the
//? state that copy holds; a file the vendor's barrel re-exports whole, under the same names, comes from the vendor.
export class VendorFileImports {
  readonly specifiers: readonly VendorSpecifier[];
  readonly #akanjsRoots: readonly string[];
  readonly #specifierByModule: ReadonlyMap<string, VendorSpecifier>;
  readonly #realDirs = new Map<string, string>();

  static async of(workspaceRoot: string): Promise<VendorFileImports> {
    const akanServerPath = await VendorFileImports.#akanServerPath(workspaceRoot);
    return akanServerPath
      ? new VendorFileImports(path.dirname(akanServerPath), VendorFileImports.#shippedIn(akanServerPath))
      : new VendorFileImports(null, VENDOR_SPECIFIERS);
  }

  static async specifiersIn(workspaceRoot: string): Promise<readonly VendorSpecifier[]> {
    const akanServerPath = await VendorFileImports.#akanServerPath(workspaceRoot);
    return akanServerPath ? VendorFileImports.#shippedIn(akanServerPath) : VENDOR_SPECIFIERS;
  }

  //? Only the vendors this akanjs ships an entry for: an older one has no `akanjs/client` vendor to import from.
  static #shippedIn(akanServerPath: string): VendorSpecifier[] {
    return VendorNarrowing.entriesIn(akanServerPath).map(({ specifier }) => specifier);
  }

  static async #akanServerPath(workspaceRoot: string): Promise<string | null> {
    try {
      return await VendorNarrowing.akanServerPath(workspaceRoot);
    } catch {
      return null;
    }
  }

  constructor(akanjsRoot: string | null, specifiers: readonly VendorSpecifier[]) {
    this.specifiers = specifiers;
    this.#akanjsRoots = akanjsRoot ? [...new Set([path.resolve(akanjsRoot), fs.realpathSync(akanjsRoot)])] : [];
    this.#specifierByModule = akanjsRoot ? this.#mapModules(akanjsRoot) : new Map();
  }

  #mapModules(akanjsRoot: string): Map<string, VendorSpecifier> {
    const specifierByModule = new Map<string, VendorSpecifier>();
    const packaged = this.specifiers.filter((specifier) => fileVendors.includes(specifier));
    const entries = VendorNarrowing.entriesIn(path.join(akanjsRoot, "server"));
    for (const specifier of packaged) {
      const barrel = VendorFileImports.#fileOf(path.join(akanjsRoot, specifier.slice("akanjs/".length)));
      if (!barrel) continue;
      const entry = entries.find((vendor) => vendor.specifier === specifier)?.absPath;
      const held = [barrel, ...(entry ? [entry] : [])].flatMap((file) => VendorFileImports.wholeReexports(file));
      for (const file of [barrel, ...held])
        for (const root of this.#akanjsRoots)
          for (const key of VendorFileImports.#moduleKeys(path.join(root, path.relative(akanjsRoot, file))))
            if (!specifierByModule.has(key)) specifierByModule.set(key, specifier);
    }
    return specifierByModule;
  }

  vendorOf(request: string, importer: string): VendorSpecifier | null {
    const [akanjsRoot] = this.#akanjsRoots;
    if (!akanjsRoot) return null;
    const target = request.startsWith("akanjs/")
      ? path.join(akanjsRoot, request.slice("akanjs/".length))
      : request.startsWith(".") || path.isAbsolute(request)
        ? path.resolve(path.dirname(importer), request)
        : null;
    if (!target) return null;
    const extension = path.extname(target);
    const module = scriptExtensions.includes(extension) ? target.slice(0, -extension.length) : target;
    return this.#specifierByModule.get(module) ?? this.#specifierByModule.get(this.#realModule(module)) ?? null;
  }

  //? A linked install reaches akanjs through a symlink, so an entry's path need not be the one Bun resolved.
  #realModule(module: string): string {
    const dir = path.dirname(module);
    let realDir = this.#realDirs.get(dir);
    if (realDir === undefined) {
      realDir = fs.existsSync(dir) ? fs.realpathSync(dir) : dir;
      this.#realDirs.set(dir, realDir);
    }
    return path.join(realDir, path.basename(module));
  }

  //? A dynamic import stays a lazy chunk of the route build: `import("akanjs/client")` would load the whole vendor.
  plugin(): BunPlugin {
    return {
      name: "akan-vendor-file-imports",
      setup: (build) => {
        build.onResolve({ filter: /^(\.|\/|[A-Za-z]:[\\/]|akanjs\/)/ }, (args) => {
          if (args.kind !== "import-statement" || !args.importer) return undefined;
          const specifier = this.vendorOf(args.path, args.importer);
          return specifier && specifier !== args.path ? { path: specifier, external: true } : undefined;
        });
      },
    };
  }

  static wholeReexports(barrel: string): string[] {
    const record = ModuleRecord.ofFile(barrel);
    const sourceOfName = new Map<string, string | null>();
    const starred = new Map<string, string | null>();
    const files = new Set<string>();
    for (const { specifier, isType, names, namespace } of record.reexports) {
      if (isType) continue;
      const file = VendorFileImports.#fileOf(path.resolve(path.dirname(barrel), specifier));
      if (!file) continue;
      files.add(file);
      if (!names && !namespace)
        for (const name of VendorFileImports.#exportsOf(file) ?? [])
          if (name !== "default") starred.set(name, starred.has(name) && starred.get(name) !== file ? null : file);
      for (const { imported, local, isType: isTypeName } of names ?? [])
        if (!isTypeName) sourceOfName.set(local, imported === local ? file : null);
    }
    //? A name the barrel exports itself shadows the one an `export *` brings in, so no starred file owns it.
    for (const name of record.exports) if (!sourceOfName.has(name)) sourceOfName.set(name, null);
    const sourceOf = (name: string) => (sourceOfName.has(name) ? sourceOfName.get(name) : starred.get(name)) ?? null;
    return [...files].filter((file) => {
      const names = VendorFileImports.#exportsOf(file);
      return !!names && names.length > 0 && names.every((name) => sourceOf(name) === file);
    });
  }

  //? `null` for a file that re-exports with `export *`: its names are not all in its own source.
  static #exportsOf(file: string): string[] | null {
    const record = ModuleRecord.ofFile(file);
    return record.reexports.some(({ isType, names }) => !isType && !names) ? null : [...record.exports];
  }

  static #fileOf(base: string): string | null {
    for (const candidate of [...scriptExtensions.map((ext) => `${base}${ext}`), path.join(base, "index.ts")])
      if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) return candidate;
    return null;
  }

  static #moduleKeys(file: string): string[] {
    const withoutExtension = file.slice(0, -path.extname(file).length);
    return path.basename(withoutExtension) === "index"
      ? [withoutExtension, path.dirname(withoutExtension)]
      : [withoutExtension];
  }
}
