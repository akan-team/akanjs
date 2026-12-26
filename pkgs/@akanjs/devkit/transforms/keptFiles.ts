import path from "node:path";
import { readModuleSource } from "../util/moduleSource";
import type { ModuleParts } from "./moduleParts";
import type { AskedStatement } from "./partImports";
import type { PartSource } from "./partModules";

interface Rewrite {
  source: string;
  perModule: boolean;
  made: Promise<PartSource>;
}

//* What the bundles of one build read of the files, which stay as they are while it runs: a build bundles its client
//* several times over, and a file differs between two of those bundles only by the runtime pieces it is given.
export class KeptFiles {
  /** By file and source text. */
  readonly parts = new Map<string, ModuleParts | null>();
  readonly asks = new Map<string, Promise<AskedStatement[]>>();
  readonly #sources = new Map<string, Promise<string | null>>();
  readonly #rewrites = new Map<string, Rewrite[]>();

  //? A build's `files` entry has no copy on disk: Bun loads it itself.
  static async read(absPath: string): Promise<string | null> {
    return (await Bun.file(absPath).exists()) ? readModuleSource(absPath) : null;
  }

  //? An entry the build writes under `.akan/` can hold something else in its next bundle.
  source(absPath: string): Promise<string | null> {
    if (absPath.includes(`${path.sep}.akan${path.sep}`)) return KeptFiles.read(absPath);
    return this.#sources.getOrInsertComputed(absPath, () => KeptFiles.read(absPath));
  }

  rewrite(
    absPath: string,
    { source, perModule }: Omit<Rewrite, "made">,
    make: () => Promise<PartSource>,
  ): Promise<PartSource> {
    const rewrites = this.#rewrites.getOrInsertComputed(absPath, () => []);
    const known = rewrites.find((held) => held.perModule === perModule && held.source === source);
    if (known) return known.made;
    const made = make();
    rewrites.push({ source, perModule, made });
    return made;
  }
}
