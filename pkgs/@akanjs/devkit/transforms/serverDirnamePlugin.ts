import path from "node:path";
import type { BunPlugin } from "bun";
import { VendorDirname } from "./vendorDirname";

const BUNDLE_DIR = "akan-bundle-dir";
const PATH_OF = "__akanPathOf";

//? The folder of the build goes first: a copy of it may lie in a checkout that has the package in another version. Both
//? names of a module go by the module's own file, or they could come from two folders.
const bundleDirSource = (distFromBundle: string) => `import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
const dist = path.resolve(import.meta.dirname, ${JSON.stringify(distFromBundle)});
const readFirstDist = () => {
  try {
    return JSON.parse(readFileSync(path.join(dist, "akan.build.json"), "utf8")).distDir ?? dist;
  } catch {
    return dist;
  }
};
const firstDir = path.resolve(readFirstDist(), path.relative(dist, import.meta.dirname));
export const pathOf = (file, fromFile = ".") => {
  const first = path.resolve(firstDir, file);
  return path.resolve(existsSync(first) ? first : path.resolve(import.meta.dirname, file), fromFile);
};
`;

//* Bun writes `__dirname` / `__filename` into a server bundle as the absolute path the module was read from, so the file
//* holding it, and by its hash every file importing that one, was another in each checkout folder. A vendor module works
//* its path out as it loads instead, and still finds the files beside itself on the machine that built it.
//* Its own text stays as it is: transpiled, an ES module declares a `require` of its own, which Bun does not follow.
//* Goes last, as Bun runs one onLoad per module, and only where every file is written into `outdir` itself.
export const createServerDirnamePlugin = (distDir: string): BunPlugin => ({
  name: "akan-server-dirname",
  setup(build) {
    const outdir = path.resolve(build.config.outdir ?? ".");
    const fromBundle = (file: string) => path.relative(outdir, file).split(path.sep).join("/");
    build.onResolve({ filter: new RegExp(`^${BUNDLE_DIR}$`) }, () => ({ path: BUNDLE_DIR, namespace: BUNDLE_DIR }));
    build.onLoad({ filter: /.*/, namespace: BUNDLE_DIR }, () => ({
      contents: bundleDirSource(fromBundle(distDir)),
      loader: "js",
    }));
    build.onLoad({ filter: VendorDirname.script }, ({ path: file }) => {
      const use = VendorDirname.useIn(file);
      if (!use) return undefined;
      const { source, dirname, filename, declaresRequire } = use;
      //? Not `import` everywhere: it takes the top-level `this` away from a CommonJS module. And not `var`: Bun takes one
      //? for its own `__dirname` where a declared function reads it, and writes the path at build time beside it. `let`, as
      //? some packages assign to the two names.
      const lead = [
        declaresRequire
          ? `import { pathOf as ${PATH_OF} } from "${BUNDLE_DIR}";`
          : `const { pathOf: ${PATH_OF} } = require("${BUNDLE_DIR}");`,
        ...(dirname ? [`let __dirname = ${PATH_OF}(${JSON.stringify(fromBundle(file))}, "..");`] : []),
        ...(filename ? [`let __filename = ${PATH_OF}(${JSON.stringify(fromBundle(file))});`] : []),
      ].join(" ");
      const shebang = /^#!.*[\r\n]*/.exec(source)?.[0] ?? "";
      return { contents: `${shebang}${lead} ${source.slice(shebang.length)}`, loader: "jsx" };
    });
  },
});
