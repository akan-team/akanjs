import { readModuleSource } from "../util/moduleSource";

const DIRNAME = "__akanDirname";
const FILENAME = "__akanFilename";
const REQUIRE = "__akanRequire";
const PROBE = "__akanProbe";

interface VendorPathUse {
  source: string;
  dirname: boolean;
  filename: boolean;
  /** Its `require` is a variable of its own, without a value until the line that declares it has run. */
  declaresRequire: boolean;
}

export class VendorDirname {
  static readonly script = /[\\/]node_modules[\\/].+\.[cm]?js$/;

  /** A vendor script naming `__dirname` or `__filename`, or null for one Bun is to read as it is. */
  static sourceOf(file: string): string | null {
    const source = readModuleSource(file);
    return source.includes("__dirname") || source.includes("__filename") ? source : null;
  }

  /** Which of the two names a script takes from outside itself, or null for one with neither. */
  static useIn(file: string): VendorPathUse | null {
    const source = VendorDirname.sourceOf(file);
    if (source === null) return null;
    const transpiler = new Bun.Transpiler({
      loader: "jsx",
      //? Otherwise a use in a branch for production or for a server goes unseen, and Bun writes the path into it.
      deadCodeElimination: false,
      define: { __dirname: DIRNAME, __filename: FILENAME, require: REQUIRE },
    });
    try {
      const code = transpiler.transformSync(`${source}\n;${PROBE}(require);`);
      const [dirname, filename] = [code.includes(DIRNAME), code.includes(FILENAME)];
      if (!dirname && !filename) return null;
      const declaresRequire = !code.includes(`${PROBE}(${REQUIRE})`);
      //? Only an `import` reaches past its own `require`, and would take the top-level `this` away from a CommonJS module.
      if (declaresRequire && /\bthis\b/.test(code) && !/^(?:import|export)\b(?!\()/m.test(code)) return null;
      return { source, dirname, filename, declaresRequire };
    } catch {
      //? The bundler names the place of the fault.
      return null;
    }
  }
}
