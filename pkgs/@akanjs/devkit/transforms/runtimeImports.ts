import { realpathSync } from "node:fs";
import path from "node:path";
import type { BunPlugin } from "bun";
import { KeptFiles } from "./keptFiles";

//* `import X from "pkg"` of a CommonJS package that sets `__esModule` is its `default` where Bun runs the file, and the
//* whole `module.exports` where Bun bundles a file under `"type": "module"`, as every app and library is. The bundler
//* knows that type only of a file it resolved itself, so an app or a library reaches such a package through a module
//* made here, beside the package's own file, whose imports mean what they do where Bun runs them.
export class RuntimeImports {
  static readonly #asked = Symbol("akan-runtime-imports");
  static readonly #suffix = ".akan-runtime-import";
  static readonly #bare =
    /^(?!\.{1,2}(?:[\\/]|$)|[\\/]|[A-Za-z]:[\\/]|[\w-]{2,}:|bun$|akanjs(?:$|\/)|@(?:apps|libs)\/)/;
  static readonly #workspaceFile = /^(?:apps|libs)[\\/](?!(?:.*[\\/])?node_modules[\\/])/;
  static readonly #mark = /__esModule["']?\s*(?:[,:\]]|=(?!=))/;
  static readonly #forward = /\bmodule\.exports\s*=([^;{]*)/g;
  static readonly #require = /\brequire\(\s*["']([^"'\n]+)["']\s*\)/g;
  static readonly #transpiler = new Bun.Transpiler({ loader: "jsx" });

  static plugin(workspace: { readonly workspaceRoot: string }): BunPlugin {
    return {
      name: "akan-runtime-imports",
      setup(build) {
        const marked = new Map<string, Promise<boolean>>();
        let roots: string[] | undefined;
        const isWorkspaceFile = (file: string) => {
          roots ??= [workspace.workspaceRoot, realpathSync(workspace.workspaceRoot)];
          return roots.some((root) => RuntimeImports.#workspaceFile.test(path.relative(root, file)));
        };
        const resolve = async (specifier: string, from: Omit<Bun.PluginResolveOptions, "pluginData">) => {
          const found = await build.resolve(specifier, { ...from, pluginData: RuntimeImports.#asked });
          return found.external || found.namespace !== "file" ? null : found;
        };
        const isMarked = async (file: string) => {
          const files = new Set([file]);
          for (const held of files) {
            const source = (await KeptFiles.read(held)) ?? "";
            const hasMark = RuntimeImports.#mark.test(source);
            const forwards = RuntimeImports.#forwardsOf(source);
            //? An ES module a package forwards to is the whole namespace at runtime, as the bundler has it.
            if ((!hasMark && !forwards.length) || !RuntimeImports.#isCommonJs(source)) continue;
            if (hasMark) return !(await RuntimeImports.#isTypedModule(file));
            for (const specifier of forwards) {
              const from = { importer: held, resolveDir: path.dirname(held), kind: "require-call" } as const;
              const found = await resolve(specifier, from);
              if (found && /\.[cm]?js$/.test(found.path)) files.add(found.path);
            }
          }
          return false;
        };
        build.onResolve({ filter: RuntimeImports.#bare }, (args) => {
          const { importer, namespace, resolveDir, kind } = args;
          if (args.pluginData === RuntimeImports.#asked || args.with?.type) return undefined;
          if (kind !== "import-statement" && kind !== "dynamic-import") return undefined;
          if (!isWorkspaceFile(importer)) return undefined;
          return resolve(args.path, { importer, namespace, resolveDir, kind }).then(async (found) => {
            if (!found || !/\.c?js$/.test(found.path)) return undefined;
            if (!(await marked.getOrInsertComputed(found.path, isMarked))) return undefined;
            return { path: `${found.path}${RuntimeImports.#suffix}`, sideEffects: found.sideEffects };
          });
        });
        build.onLoad({ filter: /\.akan-runtime-import$/ }, ({ path: file }) => {
          const beside = JSON.stringify(`./${path.basename(file, RuntimeImports.#suffix)}`);
          return { contents: `export { default } from ${beside};\nexport * from ${beside};\n`, loader: "js" };
        });
      },
    };
  }

  /** Whether a bundle's input is a module made here, which no folder holds. */
  static isStandIn(input: string): boolean {
    return input.endsWith(RuntimeImports.#suffix);
  }

  //? Bun's runtime reads no mark in a package that says `"type": "module"`, though the file is CommonJS.
  static async #isTypedModule(file: string): Promise<boolean> {
    for (let dir = path.dirname(file); ; dir = path.dirname(dir)) {
      const manifest = await KeptFiles.read(path.join(dir, "package.json"));
      if (manifest !== null) return RuntimeImports.#typeOf(manifest) === "module";
      if (path.dirname(dir) === dir) return false;
    }
  }

  //? Bun takes a manifest with comments and an empty one, and names a broken one itself.
  static #typeOf(manifest: string): string | undefined {
    try {
      return (Bun.JSONC.parse(manifest) as { type?: string } | null)?.type;
    } catch {
      return undefined;
    }
  }

  static #forwardsOf(source: string): string[] {
    return [...source.matchAll(RuntimeImports.#forward)].flatMap(([, value = ""]) =>
      [...value.matchAll(RuntimeImports.#require)].flatMap(([, specifier]) => (specifier ? [specifier] : [])),
    );
  }

  static #isCommonJs(source: string): boolean {
    try {
      const { exports, imports } = RuntimeImports.#transpiler.scan(source);
      return !exports.length && !imports.some(({ kind }) => kind === "import-statement");
    } catch {
      //? The bundler refuses the same text, and names the line.
      return false;
    }
  }
}
