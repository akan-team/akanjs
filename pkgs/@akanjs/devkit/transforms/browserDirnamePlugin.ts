import path from "node:path";
import type { BunPlugin } from "bun";
import { VendorDirname } from "./vendorDirname";

//* Bun's browser build declares `__dirname` / `__filename` in each module naming them as the absolute path it read the
//* module from, so a CSR bundle carried the checkout location and its hash moved with it. A vendor module gets its path
//* from `node_modules` on instead. Not `define`: Bun applies that to the modules a macro imports and runs, where a
//* server module reading files beside itself would read `/`, while a plugin never sees the macro graph.
export const createBrowserDirnamePlugin = (): BunPlugin => ({
  name: "akan-browser-dirname",
  setup(build) {
    build.onLoad({ filter: VendorDirname.script }, (args) => {
      const posixPath = args.path.replaceAll("\\", "/");
      const filename = posixPath.slice(posixPath.indexOf("/node_modules/"));
      const source = VendorDirname.sourceOf(args.path);
      if (source === null) return undefined;
      const transpiler = new Bun.Transpiler({
        loader: "js",
        target: "browser",
        define: {
          __dirname: JSON.stringify(path.posix.dirname(filename)),
          __filename: JSON.stringify(filename),
          //? Undefined here, the transpiler reads it as development, before the bundle's own definition is applied.
          "process.env.NODE_ENV": "process.env.NODE_ENV",
        },
      });
      try {
        return { loader: "js", contents: transpiler.transformSync(source) };
      } catch {
        //? The bundler takes JSX in a `.js` file and the transpiler does not; it also names the place of a real fault.
        return undefined;
      }
    });
  },
});
