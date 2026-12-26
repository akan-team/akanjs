import { readModuleSource } from "./moduleSource";

interface Replacements {
  __dirname: string;
  __filename: string;
}

export class VendorDirname {
  static readonly script = /[\\/]node_modules[\\/].+\.[cm]?js$/;

  /** A vendor script with the free uses of the two names replaced, or null where Bun is to read it as it is. */
  static replaced(file: string, target: "browser" | "bun", define: Replacements): string | null {
    const source = readModuleSource(file);
    if (!source.includes("__dirname") && !source.includes("__filename")) return null;
    const transpiler = new Bun.Transpiler({
      loader: "js",
      target,
      //? Undefined here, the transpiler reads it as development, before the bundle's own definition is applied.
      define: { ...define, "process.env.NODE_ENV": "process.env.NODE_ENV" },
    });
    try {
      return transpiler.transformSync(source);
    } catch {
      //? The bundler takes JSX in a `.js` file and the transpiler does not; it also names the place of a real fault.
      return null;
    }
  }
}
