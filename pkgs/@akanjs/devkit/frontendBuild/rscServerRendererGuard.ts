import { RscImportGraph } from "./rscImportGraph";

//? Every `react-dom/server` entry resolves to `server.react-server.js` under the react-server condition, which throws.
const SERVER_RENDERER_RE = /^react-dom\/(?:server|static)(?:\.\w+)?$/;

export class RscServerRendererGuard {
  static offenders(graph: RscImportGraph): { input: string; specifier: string }[] {
    return graph.externalImports(SERVER_RENDERER_RE);
  }

  static assert(metafile: Bun.BuildMetafile | undefined, workspaceRoot: string) {
    if (!metafile) return;
    const graph = new RscImportGraph(metafile, workspaceRoot);
    const [offender] = RscServerRendererGuard.offenders(graph);
    if (!offender) return;
    throw new Error(
      [
        `[PagesBundleBuilder] The server pages bundle imports ${offender.specifier} as it loads, and the RSC worker runs under the react-server condition, where that import throws. It is reached through:`,
        ...graph.lines(graph.chain(offender.input)),
        "A module in the page graph that imports the app's server entry, or anything that starts the server, brings the SSR renderer with it: import only what that module uses, or hand it in from the code that boots the server.",
      ].join("\n"),
    );
  }
}
