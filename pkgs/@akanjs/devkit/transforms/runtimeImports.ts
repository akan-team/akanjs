import path from "node:path";
import type { BunPlugin } from "bun";
import { KeptFiles } from "./keptFiles";

type Resolved = Bun.OnResolveResult | undefined;

//* `import X from "pkg"` of a CommonJS package that sets `__esModule` is its `default` where Bun runs the file, and the
//* whole `module.exports` where Bun bundles a file under `"type": "module"`, as every app and library is. The bundler
//* knows that type only of a file it resolved itself, so a file taking a package whole is resolved here instead.
export class RuntimeImports {
  static readonly #asked = Symbol("akan-runtime-imports");
  static readonly #specifier = /^(?:\.{1,2}(?:[\\/]|$)|[\\/]|[A-Za-z]:[\\/]|@(?:apps|libs)[\\/])/;
  static readonly #alias = /^@(?:apps|libs)[\\/]/;
  static readonly #workspaceFile = /[\\/](?:apps|libs)[\\/][^\\/]+[\\/](?!(?:.*[\\/])?node_modules[\\/])/;
  static readonly #script = /\.[jt]sx?$/;
  static readonly #statement = /\b(?:import|export)\b([^;="'`]*?)\bfrom\s*["']([^"'\n]+)["']/g;
  static readonly #lateImport = /\bimport\s*\(\s*(?:\/\*[\s\S]*?\*\/\s*)*["'`]([^"'`$\n]+)["'`]/g;
  static readonly #wholeClause = /^\s*(?!type\s+\S)[\w$]|\*|\bdefault\b/;
  static readonly #notPackage = /^(?:[./#]|[\w-]+:|bun$|akanjs(?:$|\/)|@(?:apps|libs)\/)/;

  static plugin(): BunPlugin {
    return {
      name: "akan-runtime-imports",
      setup(build) {
        const answers = new Map<string, Promise<Resolved>>();
        build.onResolve({ filter: RuntimeImports.#specifier }, (args) => {
          if (args.pluginData === RuntimeImports.#asked) return undefined;
          const isAlias = RuntimeImports.#alias.test(args.path);
          const asked = isAlias ? args.path : path.resolve(args.resolveDir, args.path);
          if (!isAlias && !RuntimeImports.#workspaceFile.test(asked)) return undefined;
          return answers.getOrInsertComputed(`${args.kind} ${asked}`, async () => {
            const { importer, namespace, resolveDir, kind } = args;
            const found = await build.resolve(args.path, {
              importer,
              namespace,
              resolveDir,
              kind,
              with: args.with,
              pluginData: RuntimeImports.#asked,
            });
            const isScript = !found.external && found.namespace === "file" && RuntimeImports.#script.test(found.path);
            if (!isScript || !RuntimeImports.#workspaceFile.test(found.path)) return undefined;
            const source = await KeptFiles.read(found.path);
            return source !== null && RuntimeImports.takesPackageWhole(source) ? found : undefined;
          });
        });
      },
    };
  }

  /** Whether a source imports a package by its default or its namespace, the two that CommonJS leaves open. */
  static takesPackageWhole(source: string): boolean {
    const isPackage = (specifier = "") => !RuntimeImports.#notPackage.test(specifier);
    for (const [, clause = "", specifier] of source.matchAll(RuntimeImports.#statement))
      if (RuntimeImports.#wholeClause.test(clause) && isPackage(specifier)) return true;
    for (const [, specifier] of source.matchAll(RuntimeImports.#lateImport)) if (isPackage(specifier)) return true;
    return false;
  }
}
