import path from "node:path";
import { plugin } from "bun";

const akanjs = path.resolve(import.meta.dir, "..");
//? As the build does: a `"use client"` module is a reference on the server graph, named by its file.
plugin({
  name: "lazy-server-use-client",
  setup(build) {
    build.onLoad({ filter: /[\\/]akanjs[\\/]webkit[\\/].*\.tsx$/ }, async (args) => {
      const source = await Bun.file(args.path).text();
      if (!source.startsWith('"use client"')) return { contents: source, loader: "tsx" };
      const id = path.relative(akanjs, args.path).split(path.sep).join("/");
      const names = [...source.matchAll(/export const (\w+)/g)].map(([, name]) => name);
      const lines = names.map(
        (name) => `export const ${name} = registerClientReference(() => null, ${JSON.stringify(id)}, "${name}");`,
      );
      return {
        contents: [`import { registerClientReference } from "react-server-dom-webpack/server.node";`, ...lines].join(
          "\n",
        ),
        loader: "ts",
      };
    });
  },
});

await import("../server/worker/rscSegmentOutletReference");
const { renderToReadableStream } = await import("react-server-dom-webpack/server.node");
const { lazy } = await import("./lazy");

const Late = lazy(() => new Promise<{ default: () => null }>(() => undefined), { suspense: true });
const references = new Set<string>();
const clientManifest = new Proxy(
  {},
  {
    get: (_, key) => {
      const [id = "", name = ""] = String(key).split("#");
      references.add(String(key));
      return { id, chunks: [], name };
    },
  },
);
const stream = await renderToReadableStream(<Late />, clientManifest);
const { value } = await stream.getReader().read();
const boundaries = new TextDecoder().decode(value).split('"fallback"').length - 1;
process.stdout.write(JSON.stringify({ references: [...references], boundaries }));
process.exit(0);
