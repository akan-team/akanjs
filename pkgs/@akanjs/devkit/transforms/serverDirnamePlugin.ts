import path from "node:path";
import type { BunPlugin } from "bun";
import { VendorDirname } from "./vendorDirname";

const BUNDLE_DIR = "akan-bundle-dir";
const PATH_OF = "__akanPathOf";

//? The second place is for a copy of the build started on the machine that made it, where the package still lies.
const bundleDirSource = (distFromBundle: string) => `import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
const dist = path.resolve(import.meta.dirname, ${JSON.stringify(distFromBundle)});
let firstDist;
const readFirstDist = () => {
  try {
    return JSON.parse(readFileSync(path.join(dist, "akan.build.json"), "utf8")).distDir ?? dist;
  } catch {
    return dist;
  }
};
export const pathOf = (file) => {
  const here = path.resolve(import.meta.dirname, file);
  if (existsSync(here)) return here;
  firstDist ??= readFirstDist();
  const there = path.resolve(firstDist, path.relative(dist, import.meta.dirname), file);
  return existsSync(there) ? there : here;
};
`;

//* Bun writes `__dirname` / `__filename` into a server bundle as the absolute path the module was read from, so the file
//* holding it, and by its hash every file importing that one, was another in each checkout folder. A vendor module works
//* its path out from where the bundle lies instead, and still finds the files beside itself on the machine that built it.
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
      //? for its own `__dirname` where a declared function reads it, and writes the path at build time beside it.
      const lead = [
        declaresRequire
          ? `import { pathOf as ${PATH_OF} } from "${BUNDLE_DIR}";`
          : `const { pathOf: ${PATH_OF} } = require("${BUNDLE_DIR}");`,
        ...(dirname ? [`const __dirname = ${PATH_OF}(${JSON.stringify(fromBundle(path.dirname(file)))});`] : []),
        ...(filename ? [`const __filename = ${PATH_OF}(${JSON.stringify(fromBundle(file))});`] : []),
      ].join(" ");
      const shebang = /^#!.*\n?/.exec(source)?.[0] ?? "";
      return { contents: `${shebang}${lead} ${source.slice(shebang.length)}`, loader: "jsx" };
    });
  },
});
