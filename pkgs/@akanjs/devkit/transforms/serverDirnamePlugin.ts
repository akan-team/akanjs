import path from "node:path";
import type { BunPlugin } from "bun";
import { VendorDirname } from "./vendorDirname";

const BUNDLE_DIR = "akan-bundle-dir";
const DIRNAME = "__akanDirname";
const FILENAME = "__akanFilename";

//* Bun writes `__dirname` / `__filename` into a server bundle as the absolute path the module was read from, so the file
//* holding it, and by its hash every file importing that one, was another in each checkout folder. A vendor module works
//* its path out from where the bundle lies instead, and still finds the files beside itself on the machine that built it.
//* Goes last, as Bun runs one onLoad per module, and only where every file is written into `outdir` itself.
export const createServerDirnamePlugin = (): BunPlugin => ({
  name: "akan-server-dirname",
  setup(build) {
    const outdir = path.resolve(build.config.outdir ?? ".");
    const fromBundle = (file: string) =>
      `require("${BUNDLE_DIR}").pathOf(${JSON.stringify(path.relative(outdir, file).split(path.sep).join("/"))})`;
    build.onResolve({ filter: new RegExp(`^${BUNDLE_DIR}$`) }, () => ({ path: BUNDLE_DIR, namespace: BUNDLE_DIR }));
    build.onLoad({ filter: /.*/, namespace: BUNDLE_DIR }, () => ({
      contents: `import path from "node:path";\nexport const pathOf = (file) => path.resolve(import.meta.dirname, file);\n`,
      loader: "js",
    }));
    build.onLoad({ filter: VendorDirname.script }, ({ path: file }) => {
      const code = VendorDirname.replaced(file, "bun", { __dirname: DIRNAME, __filename: FILENAME });
      if (!code) return undefined;
      const names = [
        ...(code.includes(DIRNAME) ? [`var ${DIRNAME} = ${fromBundle(path.dirname(file))};`] : []),
        ...(code.includes(FILENAME) ? [`var ${FILENAME} = ${fromBundle(file)};`] : []),
      ];
      return names.length ? { contents: `${names.join("\n")}\n${code}`, loader: "js" } : undefined;
    });
  },
});
