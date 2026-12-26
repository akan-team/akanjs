import { realpathSync } from "node:fs";
import path from "node:path";
import { RuntimeImports } from "../transforms/runtimeImports";

interface ImportEdge {
  from: string;
  dynamic: boolean;
}

export interface RscChainLink {
  input: string;
  dynamic: boolean;
}

/** What the server pages bundle imports from outside itself, and the way from a page to the module that does. */
export class RscImportGraph {
  readonly #metafile: Bun.BuildMetafile;
  readonly #root: string;

  constructor(metafile: Bun.BuildMetafile, workspaceRoot: string) {
    this.#metafile = metafile;
    this.#root = realpathSync(workspaceRoot);
  }

  //? Bun keeps an external `import` after tree-shaking drops its bindings, and hoists one out of a lazily wrapped module.
  externalImports(specifier: RegExp): { input: string; specifier: string }[] {
    const included = new Set(
      Object.values(this.#metafile.outputs).flatMap((output) =>
        Object.entries(output.inputs)
          .filter(([, { bytesInOutput }]) => bytesInOutput > 0)
          .map(([input]) => input),
      ),
    );
    return [...included].flatMap((input) =>
      (this.#metafile.inputs[input]?.imports ?? [])
        .filter((edge) => edge.external && edge.kind === "import-statement" && specifier.test(edge.path))
        .map((edge) => ({ input, specifier: edge.path })),
    );
  }

  chain(target: string): RscChainLink[] {
    const entries = Object.values(this.#metafile.outputs).flatMap((output) =>
      output.entryPoint ? [output.entryPoint] : [],
    );
    const reached = new Map<string, ImportEdge | null>(entries.map((entry) => [entry, null]));
    const queue = [...entries];
    for (let input = queue.shift(); input !== undefined && !reached.has(target); input = queue.shift())
      for (const edge of this.#metafile.inputs[input]?.imports ?? []) {
        if (edge.external || reached.has(edge.path)) continue;
        reached.set(edge.path, {
          from: input,
          dynamic: edge.kind === "dynamic-import" || edge.kind === "require-call",
        });
        queue.push(edge.path);
      }
    const chain: RscChainLink[] = [];
    for (let input: string | undefined = target; input !== undefined;) {
      const edge: ImportEdge | null | undefined = reached.get(input);
      chain.unshift({ input, dynamic: edge?.dynamic ?? false });
      input = edge?.from;
    }
    return chain;
  }

  shown(input: string): string {
    return path.relative(this.#root, path.resolve(input)).split(path.sep).join("/") || input;
  }

  lines(chain: RscChainLink[]): string[] {
    const files = chain.filter(({ input }) => !input.startsWith("akan-virtual:") && !RuntimeImports.isStandIn(input));
    return files.map(
      ({ input, dynamic }, idx) => `  ${idx === 0 ? "" : dynamic ? "→ import() " : "→ "}${this.shown(input)}`,
    );
  }
}
