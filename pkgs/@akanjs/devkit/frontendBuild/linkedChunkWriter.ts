import path from "node:path";
import { lateTextsGlobal } from "akanjs/client/dictionaryTextGroup";
import { BundledChunk, type ChunkBinding } from "./bundledChunk";
import { ChunkNames } from "./chunkNames";
import type { MetafileOutput } from "./clientBuildTypes";

export interface LinkedChunk {
  key: string;
  /** The file name up to its hash. */
  prefix: string;
  code: string;
  imports: Map<string, ChunkBinding[]>;
  first: string[];
  exports: ChunkBinding[];
  lazy: string[];
  inputs: NonNullable<MetafileOutput["inputs"]>;
  entryPoint?: string;
}

/** The linked chunk a built one went into, and the name each of its exports has there. */
export interface ChunkHome {
  key: string;
  names: Map<string, string>;
}

export interface ChunkExport {
  chunk: string;
  name: string;
}

export interface LinkedChunkWriterInput {
  outdir: string;
  linked: ReadonlyMap<string, LinkedChunk>;
  home: ReadonlyMap<string, ChunkHome>;
  /** Every file Bun wrote: none of them may be named by the code once it is written. */
  builtFiles: readonly string[];
  /** The helper that registers what an `import()` needs, where the bundle has one. */
  preload: ChunkExport | null;
  /** The id an `import()` of each built file asks for its texts by; a file left out has none of its own. */
  lateTexts: ReadonlyMap<string, string>;
}

export interface WrittenChunks {
  outputs: Map<string, MetafileOutput>;
  outputOf: (key: string) => string;
}

/** Writes the linked chunks under names that change with what they hold and lead to, and links them by those. */
export class LinkedChunkWriter {
  readonly #input: LinkedChunkWriterInput;
  #builtNames?: Set<string>;

  constructor(input: LinkedChunkWriterInput) {
    this.#input = input;
  }

  #homeOf(built: string): string {
    return this.#input.home.get(built)?.key ?? built;
  }

  /** The linked chunks one imports, in the order they run, with what it takes from each. */
  #importsOf(chunk: LinkedChunk): Map<string, ChunkBinding[]> {
    const imports = new Map<string, ChunkBinding[]>();
    for (const built of [...chunk.first, ...chunk.imports.keys()]) {
      const key = this.#homeOf(built);
      if (!this.#input.linked.has(key))
        throw new Error(`[ClientChunkLinker] ${chunk.key} imports ${built}, which was left out`);
      if (key !== chunk.key) imports.getOrInsert(key, []);
    }
    for (const [built, bindings] of chunk.imports) {
      const names = this.#input.home.get(built)?.names;
      imports
        .get(this.#homeOf(built))
        ?.push(...bindings.map(({ imported, local }) => ({ imported: names?.get(imported) ?? imported, local })));
    }
    return imports;
  }

  async write(): Promise<WrittenChunks> {
    const { outdir } = this.#input;
    const chunks = [...this.#input.linked.values()];
    const indexOf = new Map(chunks.map(({ key }, index) => [key, index]));
    const importsOf = new Map(chunks.map((chunk) => [chunk.key, this.#importsOf(chunk)]));
    const closures = new Map<string, Set<string>>();
    const closureOf = (key: string) =>
      closures.getOrInsertComputed(key, () => {
        const reached = new Set([key]);
        for (const at of reached) for (const next of importsOf.get(at)?.keys() ?? []) reached.add(next);
        return reached;
      });
    const fileOf = (key: string) => {
      const index = indexOf.get(key) ?? -1;
      return `${chunks[index]?.prefix ?? ""}${ChunkNames.link(index)}.js`;
    };
    const texts = chunks.map((chunk) => {
      const linkTo = (key: string) => BundledChunk.specifier(fileOf(chunk.key), fileOf(key));
      const imports = importsOf.get(chunk.key) ?? new Map<string, ChunkBinding[]>();
      const loaded = new Set<string>();
      const head: string[] = [];
      for (const [key, bindings] of imports) {
        if (bindings.length > 0 || !loaded.has(key)) head.push(BundledChunk.importOf(linkTo(key), bindings));
        for (const next of closureOf(key)) loaded.add(next);
      }
      const table = this.#preloadTable(chunk, closureOf, linkTo, indexOf);
      const code = this.#relink(chunk, linkTo, indexOf);
      return [...head, ...(table ? [table.import] : []), code, ...(table ? [table.call] : [])]
        .filter(Boolean)
        .join("\n")
        .concat("\n", BundledChunk.exportOf(chunk.exports), "\n");
    });
    const names = ChunkNames.of(texts);
    const outputOf = (key: string) => path.join(outdir, ChunkNames.fill(fileOf(key), names));
    await Promise.all(
      chunks.map(({ key }, index) => Bun.write(outputOf(key), ChunkNames.fill(texts[index] ?? "", names))),
    );
    const outputs = new Map(
      chunks.map((chunk): [string, MetafileOutput] => [
        outputOf(chunk.key),
        {
          imports: [
            ...[...(importsOf.get(chunk.key)?.keys() ?? [])].map((key) => ({
              path: outputOf(key),
              kind: "import-statement",
            })),
            ...chunk.lazy.map((lazy) => ({ path: outputOf(this.#homeOf(lazy)), kind: "dynamic-import" })),
          ],
          exports: chunk.exports.map(({ imported }) => imported),
          inputs: chunk.inputs,
          ...(chunk.entryPoint ? { entryPoint: chunk.entryPoint } : {}),
        },
      ]),
    );
    return { outputs, outputOf };
  }

  /** The code with each lazy chunk it names, by URL or by the id Bun's preload helper takes, named as it is linked. */
  #relink(chunk: LinkedChunk, linkTo: (key: string) => string, indexOf: ReadonlyMap<string, number>): string {
    let code = chunk.code;
    for (const lazy of chunk.lazy) {
      const key = this.#homeOf(lazy);
      const id = lazy.match(/([^/\\-]+)\.js$/)?.[1] ?? "";
      const url = new RegExp(`\\bimport\\(\\s*"[^"\\n]*\\b${id}\\.js"\\s*\\)`, "g");
      const texts = this.#input.lateTexts.get(lazy);
      const opened = `import(${JSON.stringify(linkTo(key))})`;
      const withTexts = `Promise.all([${opened},globalThis.${lateTextsGlobal}?.(${JSON.stringify(texts)})]).then(([part])=>part)`;
      code = code
        .replace(url, () => (texts === undefined ? opened : withTexts))
        .replaceAll(JSON.stringify(id), JSON.stringify(ChunkNames.link(indexOf.get(key) ?? -1)));
    }
    const stale = [...code.matchAll(/\bimport\(\s*"(\.[^"\n]*\.js)"/g)].find(([, url = ""]) => this.#isBuilt(url));
    if (stale) throw new Error(`[ClientChunkLinker] ${chunk.key} still loads ${stale[1]}, which is not written`);
    return code;
  }

  #isBuilt(url: string): boolean {
    this.#builtNames ??= new Set(this.#input.builtFiles.map((file) => path.basename(file)));
    return this.#builtNames.has(path.basename(url));
  }

  //? Bun writes one table per entry, listing every file of it. No page loads those entries, so each chunk with an
  //? `import()` registers its own, holding only what the page has not loaded with that chunk.
  #preloadTable(
    chunk: LinkedChunk,
    closureOf: (key: string) => Set<string>,
    linkTo: (key: string) => string,
    indexOf: ReadonlyMap<string, number>,
  ): { import: string; call: string } | null {
    const { preload } = this.#input;
    const home = preload ? this.#input.home.get(preload.chunk) : undefined;
    if (!preload || !home) return null;
    const loaded = closureOf(chunk.key);
    if (!loaded.has(home.key)) return null;
    const rows = new Map<string, string[]>();
    for (const lazy of new Set(chunk.lazy.map((built) => this.#homeOf(built)))) {
      const needed = [...closureOf(lazy)].filter((key) => key !== lazy && !loaded.has(key));
      if (needed.length === 0) continue;
      rows.set(lazy, needed);
      for (const key of needed) if (!rows.has(key)) rows.set(key, []);
    }
    if (rows.size === 0) return null;
    const order = [...rows.keys()];
    const ids = order.map((key) => ChunkNames.link(indexOf.get(key) ?? -1));
    const nodes = order.map((key) => [linkTo(key), ...(rows.get(key) ?? []).map((needed) => order.indexOf(needed))]);
    const local = "__akanChunks";
    const imported = home.names.get(preload.name) ?? preload.name;
    return {
      import: BundledChunk.importOf(linkTo(home.key), [{ imported, local }]),
      call: `${local}(import.meta.url,${JSON.stringify(ids)},${JSON.stringify(nodes)});`,
    };
  }
}
