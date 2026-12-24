import { closeSync, existsSync, openSync, readdirSync, readFileSync, readSync, realpathSync } from "node:fs";
import path from "node:path";
import type { App } from "../command";
import { RscServerRendererGuard } from "./rscServerRendererGuard";

interface PackageManifest {
  optionalDependencies?: Record<string, string>;
  os?: string[];
  cpu?: string[];
}

interface MissingNative {
  /** The package to keep out of the bundle: the native one, or the declared one that brings it. */
  keepOut: string;
  config: string;
  line: string;
}

interface NativeGuardOptions {
  workspaceRoot: string;
  /** The app's folder from the workspace root, `apps/<app>`. */
  app: string;
  /** The names the workspace's root package.json declares, the ones an image can install. */
  declared: ReadonlySet<string>;
}

const PACKAGE_DIR_RE = /^(.*[\\/]node_modules[\\/](?:@[^\\/]+[\\/])?[^\\/]+)[\\/]/;
const NATIVE_FILE_RE = /\.(node|dll|dylib|exe|so(\.\d+)*)$/;
//? A program often has no extension: ELF, then Mach-O of either word size and the one that holds several.
const PROGRAM_MAGIC = new Set(["7f454c46", "cffaedfe", "cefaedfe", "cafebabe"]);

/**
 * A bundle carries a package's code, and a native file only where the code names it in a plain `require`. A package that
 * works the path out as it runs finds nothing beside the bundle, and says so at the first call in the image.
 */
export class NativePackageGuard {
  static async optionsOf(app: App): Promise<NativeGuardOptions> {
    const { dependencies, devDependencies } = await app.workspace.getPackageJson();
    return {
      workspaceRoot: app.workspace.workspaceRoot,
      app: `apps/${app.name}`,
      declared: new Set(Object.keys({ ...dependencies, ...devDependencies })),
    };
  }

  static assert(metafiles: readonly (Bun.BuildMetafile | undefined)[], options: NativeGuardOptions) {
    const missing = new Map<string, MissingNative>();
    for (const metafile of metafiles)
      if (metafile)
        for (const found of NativePackageGuard.#missingIn(metafile, options)) missing.set(found.line, found);
    if (!missing.size) return;
    const namesByConfig = Map.groupBy(missing.values(), ({ config }) => config);
    throw new Error(
      [
        "The server bundle holds packages without their native files, so they fail where the build runs:",
        ...[...missing.keys()].map((line) => `  ${line}`),
        "Keep them out of the bundle, and the image installs them whole. Beside the names already there:",
        ...[...namesByConfig].map(([config, found]) => {
          const names = [...new Set(found.map(({ keepOut }) => JSON.stringify(keepOut)))];
          return `  ${config}: externalLibs: [${names.join(", ")}],`;
        }),
      ].join("\n"),
    );
  }

  static #missingIn(metafile: Bun.BuildMetafile, { workspaceRoot, app, declared }: NativeGuardOptions) {
    const inputsByPackage = new Map<string, string[]>();
    for (const output of Object.values(metafile.outputs))
      for (const [input, { bytesInOutput }] of Object.entries(output.inputs)) {
        const dir = bytesInOutput > 0 && PACKAGE_DIR_RE.exec(path.resolve(input))?.[1];
        if (dir) inputsByPackage.set(dir, [...(inputsByPackage.get(dir) ?? []), input]);
      }
    const root = realpathSync(workspaceRoot);
    return [...inputsByPackage].flatMap(([dir, inputs]): MissingNative[] => {
      const native = NativePackageGuard.#uncopiedOf(dir, inputs, inputsByPackage);
      if (!native) return [];
      const chain = RscServerRendererGuard.chain(metafile, inputs[0]).map(({ input }) => path.resolve(input));
      const first = chain.findIndex((input) => PACKAGE_DIR_RE.test(input));
      const importer = path.relative(root, chain[Math.max(first - 1, 0)]);
      const packages = [
        ...new Set(
          chain.slice(first).map((input) => NativePackageGuard.#nameOf(PACKAGE_DIR_RE.exec(input)?.[1] ?? dir)),
        ),
      ];
      const name = NativePackageGuard.#nameOf(dir);
      const via = packages.slice(0, -1).length ? ` through ${packages.slice(0, -1).join(" → ")}` : "";
      const owner = /^(?:apps|libs)[\\/][^\\/]+/.exec(importer)?.[0].replaceAll("\\", "/") ?? app;
      return [
        {
          keepOut: packages.findLast((candidate) => declared.has(candidate)) ?? name,
          config: `${owner}/akan.config.ts`,
          line: `${name} (${native}), imported by ${importer.replaceAll("\\", "/")}${via}`,
        },
      ];
    });
  }

  /** The native file of a bundled package that the bundle did not take along, or null. */
  static #uncopiedOf(dir: string, inputs: readonly string[], bundled: ReadonlyMap<string, unknown>): string | null {
    if (!inputs.some((input) => NATIVE_FILE_RE.test(input))) {
      const own = NativePackageGuard.#nativeFileIn(dir);
      if (own) return path.relative(dir, own).replaceAll("\\", "/");
    }
    for (const name of Object.keys(NativePackageGuard.#manifestOf(dir)?.optionalDependencies ?? {})) {
      const platformDir = NativePackageGuard.#installed(name, dir);
      if (!platformDir || bundled.has(platformDir)) continue;
      const manifest = NativePackageGuard.#manifestOf(platformDir);
      if ((manifest?.os ?? manifest?.cpu) && NativePackageGuard.#nativeFileIn(platformDir)) return name;
    }
    return null;
  }

  static #nameOf(dir: string) {
    return dir.replaceAll("\\", "/").split("/node_modules/").at(-1) ?? dir;
  }

  static #manifestOf(dir: string): PackageManifest | null {
    const file = path.join(dir, "package.json");
    return existsSync(file) ? (JSON.parse(readFileSync(file, "utf8")) as PackageManifest) : null;
  }

  static #installed(name: string, from: string): string | null {
    for (let dir = from; path.dirname(dir) !== dir; dir = path.dirname(dir)) {
      const candidate = path.join(dir, "node_modules", name);
      if (existsSync(candidate)) return realpathSync(candidate);
    }
    return null;
  }

  static #nativeFileIn(dir: string): string | null {
    const entries = readdirSync(dir, { withFileTypes: true });
    for (const entry of entries) {
      const file = path.join(dir, entry.name);
      if (entry.isFile() && (NATIVE_FILE_RE.test(entry.name) || NativePackageGuard.#isProgram(file))) return file;
    }
    for (const entry of entries) {
      if (!entry.isDirectory() || entry.name === "node_modules") continue;
      const found = NativePackageGuard.#nativeFileIn(path.join(dir, entry.name));
      if (found) return found;
    }
    return null;
  }

  static #isProgram(file: string) {
    if (path.extname(file)) return false;
    const head = Buffer.alloc(4);
    const opened = openSync(file, "r");
    try {
      readSync(opened, head, 0, 4, 0);
    } finally {
      closeSync(opened);
    }
    return PROGRAM_MAGIC.has(head.toString("hex"));
  }
}
