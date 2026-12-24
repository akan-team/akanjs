import path from "node:path";
import { BundledChunk, type ChunkBinding, type ChunkImport } from "./bundledChunk";
import { ChunkMergePlan } from "./chunkMergePlan";
import { ChunkNames } from "./chunkNames";
import { ChunkRoutes, type LoadedRoutes } from "./chunkRoutes";
import type { MetafileInput, MetafileOutput } from "./clientBuildTypes";
import { type ClientBundleRoot, ClientRouteRoots } from "./clientRouteRoots";
import { ModuleGraph } from "./moduleGraph";

export interface ClientChunkLinkerInput {
  /** Where Bun wrote the bundle, and where the linked files go. */
  builtDir: string;
  outdir: string;
  outputs: ReadonlyMap<string, MetafileOutput>;
  inputs: Record<string, MetafileInput>;
  absOf: (input: string) => string;
  /** The entry output each root was written to. */
  roots: ReadonlyMap<string, ClientBundleRoot>;
  /** The routes loading each entry output that is not a root. */
  routesByEntry?: ReadonlyMap<string, readonly string[]>;
  minify: boolean;
}

export interface ClientReferenceExport {
  chunk: string;
  name: string;
}

export interface LinkedClientChunks {
  outputs: Map<string, MetafileOutput>;
  /** By `<build entry>#<export name>`. */
  references: Map<string, ClientReferenceExport>;
  /** The file each entry Bun wrote for something other than a root is now. */
  entries: Map<string, string>;
}

interface BuiltChunk {
  file: string;
  source: string;
  read: BundledChunk;
  info: MetafileOutput;
  /** What its code takes from other chunks: of a root, only what the code left in the root's own file uses. */
  imports: ChunkImport[];
  loaders: Set<string>;
  /** Every chunk that has to run before this one, in the order they run. */
  first: string[];
}

interface FoundReference extends ClientReferenceExport {
  /** What its own file needs loaded first that the chunk does not load by itself. */
  missing: string[];
  roots: Set<string>;
}

interface LinkedChunk {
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

const PIECE = "akan-piece:";
const JOINED = "akan-joined:";
const OTHER = "akan-chunk:";

/**
 * Turns a bundle entered through one entry per route into the files a page loads: chunks nearly the same routes load are
 * joined, each client reference is found in the chunk holding it, and each chunk loads by itself what must run before it.
 */
export class ClientChunkLinker {
  readonly #input: ClientChunkLinkerInput;
  readonly #built = new Map<string, BuiltChunk>();
  readonly #graph: ModuleGraph;
  readonly #linked = new Map<string, LinkedChunk>();
  /** The linked chunk each built one went into, and the name each of its exports has there. */
  readonly #home = new Map<string, { key: string; names: Map<string, string> }>();
  #preload: { chunk: string; name: string } | null = null;
  #builtNames?: Set<string>;

  private constructor(input: ClientChunkLinkerInput) {
    this.#input = input;
    this.#graph = new ModuleGraph(input.inputs, input.absOf, input.outputs);
  }

  static async link(input: ClientChunkLinkerInput): Promise<LinkedClientChunks> {
    const linker = new ClientChunkLinker(input);
    await linker.#read();
    const references = linker.#findReferences();
    await linker.#join();
    linker.#keepRest(references);
    const placed = linker.#placeReferences(references);
    linker.#recordEntries(placed);
    return await linker.#write(placed);
  }

  async #read(): Promise<void> {
    const { outputs, roots } = this.#input;
    const files = [...outputs.keys()].filter((file) => file.endsWith(".js"));
    const loaders = new Map(files.map((file) => [file, new Set<string>()]));
    for (const entry of files.filter((file) => outputs.get(file)?.entryPoint))
      for (const file of this.#staticClosure(entry)) loaders.get(file)?.add(entry);
    const sources = await Promise.all(files.map((file) => Bun.file(file).text()));
    files.forEach((file, index) => {
      const info = outputs.get(file);
      const source = sources[index];
      if (!info || source === undefined) return;
      const read = BundledChunk.read(source, (specifier) => this.#chunkOf(file, specifier));
      const imports = !roots.has(file)
        ? read.imports
        : read.imports
            .map(({ chunk, bindings }) => ({ chunk, bindings: bindings.filter(({ local }) => read.uses(local)) }))
            .filter(({ bindings }) => bindings.length > 0);
      this.#built.set(file, { file, source, read, info, imports, loaders: loaders.get(file) ?? new Set(), first: [] });
    });
    for (const built of this.#built.values()) {
      const { file, info, read } = built;
      const inBunOrder = info.entryPoint && !roots.has(file) ? read.imports.map(({ chunk }) => chunk) : [];
      const entry = info.entryPoint && !roots.has(file) ? this.#graph.inputsOf(info.entryPoint) : [];
      const needed = this.#graph.neededBy([...this.#graph.codeIn(file), ...entry], file);
      built.first = [...new Set([...needed, ...inBunOrder])].filter((chunk) =>
        this.#isLoadedWith(chunk, built.loaders),
      );
      if (read.preloadTable && !this.#preload) this.#preload = ClientChunkLinker.#preloadHelper(file, read);
    }
  }

  //? The helper is in the entry's own file where nothing else needs it, and has to be exported to be found there.
  static #preloadHelper(file: string, { preloadTable, imports, exports }: BundledChunk) {
    for (const { chunk, bindings } of imports)
      for (const { imported, local } of bindings) if (local === preloadTable) return { chunk, name: imported };
    if (!preloadTable) return null;
    const name = "akanChunks";
    exports.push({ imported: name, local: preloadTable });
    return { chunk: file, name };
  }

  #staticClosure(entry: string): Set<string> {
    const reached = new Set([entry]);
    for (const file of reached)
      for (const { path: imported, kind } of this.#input.outputs.get(file)?.imports ?? [])
        if (kind !== "dynamic-import" && imported.endsWith(".js")) reached.add(this.#absFromBuilt(imported));
    return reached;
  }

  #absFromBuilt(imported: string): string {
    return path.resolve(this.#input.builtDir, imported);
  }

  #chunkOf(from: string, specifier: string): string | null {
    if (!specifier.startsWith(".")) return null;
    const file = path.resolve(path.dirname(from), specifier);
    return this.#input.outputs.has(file) ? file : null;
  }

  //? Bun left a chunk out of an entry's files when nothing in it is used there, whatever the module graph says.
  #isLoadedWith(chunk: string, loaders: Set<string>): boolean {
    return loaders.isSubsetOf(this.#built.get(chunk)?.loaders ?? new Set());
  }

  #mustRunBefore(file: string): string[] {
    const built = this.#built.get(file);
    return built ? [...built.first, ...built.imports.map(({ chunk }) => chunk)] : [];
  }

  #findReferences(): Map<string, FoundReference> {
    const byReference = new Map<string, FoundReference>();
    for (const [file, root] of this.#input.roots) {
      const from = this.#built.get(file);
      if (!from) continue;
      const imported = new Map(
        from.read.imports.flatMap(({ chunk, bindings }) =>
          bindings.map(({ imported: name, local }) => [local, { chunk, name }] as const),
        ),
      );
      const locals = new Map(from.read.exports.map((binding) => [binding.imported, binding.local]));
      for (const [exported, reference] of ClientRouteRoots.exportsOf(root)) {
        const local = locals.get(exported);
        if (!local) continue;
        const key = `${reference.file}#${reference.name}`;
        const known = byReference.get(key);
        if (known) {
          known.roots.add(file);
          continue;
        }
        const { chunk, name } = imported.get(local) ?? { chunk: file, name: exported };
        byReference.set(key, { chunk, name, missing: [], roots: new Set([file]) });
      }
    }
    for (const [key, reference] of byReference) {
      const loaded = this.#reached(reference.chunk);
      reference.missing = this.#graph
        .neededBy(this.#graph.inputsOf(key.slice(0, key.lastIndexOf("#"))), "")
        .filter((chunk) => !loaded.has(chunk) && this.#isLoadedWith(chunk, reference.roots));
      const holder = this.#built.get(reference.chunk);
      if (!holder) continue;
      const everywhere = reference.missing.filter((chunk) => this.#isLoadedWith(chunk, holder.loaders));
      holder.first.push(...everywhere.filter((chunk) => !holder.first.includes(chunk)));
      reference.missing = reference.missing.filter((chunk) => !everywhere.includes(chunk));
    }
    return byReference;
  }

  #reached(file: string): Set<string> {
    const reached = new Set([file]);
    for (const at of reached) for (const next of this.#mustRunBefore(at)) reached.add(next);
    return reached;
  }

  #routesByChunk(): Map<string, LoadedRoutes> {
    const { roots, routesByEntry } = this.#input;
    const rootRoutes = (entry: string, isLate: boolean) => {
      const root = roots.get(entry);
      return root?.isLate === isLate ? root.routes : [];
    };
    const built = [...this.#built.values()];
    return ChunkRoutes.of({
      loaders: new Map(built.map(({ file, loaders }) => [file, loaders])),
      opens: new Map(built.map(({ file, info }) => [file, this.#opensOf(info)])),
      firstOf: (entry) => routesByEntry?.get(entry) ?? rootRoutes(entry, false),
      laterOf: (entry) => rootRoutes(entry, true),
    });
  }

  #opensOf({ imports }: MetafileOutput): string[] {
    return imports
      .filter(({ kind, path: imported }) => kind === "dynamic-import" && imported.endsWith(".js"))
      .map(({ path: imported }) => this.#absFromBuilt(imported));
  }

  async #join(): Promise<void> {
    const routes = this.#routesByChunk();
    const groups = ChunkMergePlan.of(
      [...this.#built.values()].map(({ file, source, info }) => ({
        chunk: file,
        key: this.#graph.firstIn(file) ?? path.basename(file),
        bytes: info.bytes ?? source.length,
        ...(routes.get(file) ?? { first: new Set<string>(), all: new Set<string>() }),
        joins: !info.entryPoint && !source.includes("import.meta"),
      })),
      (chunk) => this.#mustRunBefore(chunk),
    );
    if (groups.length === 0) return;
    const ordered = groups.map((members) => this.#inRunOrder(members));
    const groupOf = new Map(ordered.flatMap((members, index) => members.map((file) => [file, index] as const)));
    const nameOf = (member: number, exported: number) => `p${member}_${exported}`;
    const chunkOf = (from: string, specifier: string) => this.#chunkOf(from, specifier);
    const result = await Bun.build({
      entrypoints: ordered.map((_, index) => `${JOINED}${index}`),
      target: "browser",
      format: "esm",
      splitting: false,
      minify: this.#input.minify,
      naming: "[name].[ext]",
      plugins: [
        {
          name: "akan-join-chunks",
          setup: (build) => {
            build.onResolve({ filter: /.*/ }, ({ path: specifier, importer }) => {
              if (specifier.startsWith(JOINED))
                return { path: specifier.slice(JOINED.length), namespace: "akan-joined" };
              if (specifier.startsWith(PIECE)) return { path: specifier.slice(PIECE.length), namespace: "akan-piece" };
              const chunk = chunkOf(importer, specifier);
              if (!chunk) return { path: specifier, external: true };
              const group = groupOf.get(importer);
              return group !== undefined && groupOf.get(chunk) === group
                ? { path: chunk, namespace: "akan-piece" }
                : { path: `${OTHER}${chunk}`, external: true };
            });
            build.onLoad({ filter: /.*/, namespace: "akan-joined" }, ({ path: index }) => ({
              contents: (ordered[Number(index)] ?? [])
                .map((file, member) => {
                  const names = this.#built.get(file)?.read.exports ?? [];
                  const held = names.map(({ imported }, exported) => `${imported} as ${nameOf(member, exported)}`);
                  return `export{${held.join(",")}}from${JSON.stringify(`${PIECE}${file}`)};`;
                })
                .join("\n"),
              loader: "js",
            }));
            build.onLoad({ filter: /.*/, namespace: "akan-piece" }, ({ path: file }) => ({
              contents: this.#built.get(file)?.source ?? "",
              loader: "js",
            }));
          },
        },
      ],
    });
    if (!result.success) throw new AggregateError(result.logs, "[ClientChunkLinker] could not join the client chunks");
    const texts = new Map<string, string>(
      await Promise.all(
        result.outputs.map(async (output) => [path.basename(output.path, ".js"), await output.text()] as const),
      ),
    );
    ordered.forEach((members, index) => {
      const text = texts.get(String(index)) ?? texts.get(`${JOINED}${index}`);
      const [first] = members;
      if (text === undefined || !first)
        throw new Error(`[ClientChunkLinker] the joined chunk ${index} was not written`);
      const key = `${JOINED}${index}`;
      const read = BundledChunk.read(text, (specifier) =>
        specifier.startsWith(OTHER) ? specifier.slice(OTHER.length) : null,
      );
      members.forEach((file, member) => {
        const names = this.#built.get(file)?.read.exports ?? [];
        this.#home.set(file, {
          key,
          names: new Map(names.map(({ imported }, exported) => [imported, nameOf(member, exported)])),
        });
      });
      this.#hold(key, first, read, read.imports, members, OTHER);
    });
  }

  #inRunOrder(files: readonly string[]): string[] {
    const wanted = new Set(files);
    const seen = new Set<string>();
    const ordered: string[] = [];
    const visit = (file: string) => {
      if (seen.has(file)) return;
      seen.add(file);
      for (const next of this.#mustRunBefore(file)) visit(next);
      if (wanted.has(file)) ordered.push(file);
    };
    for (const file of files) visit(file);
    return ordered;
  }

  #hold(
    key: string,
    file: string,
    read: BundledChunk,
    taken: readonly ChunkImport[],
    members: readonly string[],
    lazyPrefix: string,
  ): void {
    const infos = members.flatMap((member) => this.#built.get(member) ?? []);
    const entryPoint = members.length === 1 ? infos[0]?.info.entryPoint : undefined;
    const isRoot = this.#input.roots.has(file);
    const base = path.relative(this.#input.builtDir, file).split(path.sep).join("/");
    const imports = new Map<string, ChunkBinding[]>();
    for (const { chunk, bindings } of taken) imports.getOrInsert(chunk, []).push(...bindings);
    const lazy = new Set(infos.flatMap(({ info }) => this.#opensOf(info)));
    this.#linked.set(key, {
      key,
      //? A root is named after the folders its files are in, which another machine has elsewhere.
      prefix: isRoot ? "" : base.replace(/[^/-]+\.js$/, ""),
      code: lazyPrefix ? read.code.replaceAll(lazyPrefix, "") : read.code,
      imports,
      first: [...new Set(infos.flatMap(({ first }) => first))],
      exports: isRoot ? [] : read.exports,
      lazy: [...lazy].filter((chunk) => this.#built.has(chunk)),
      inputs: Object.assign({}, ...infos.map(({ info }) => info.inputs)),
      ...(entryPoint && !isRoot ? { entryPoint } : {}),
    });
  }

  #keepRest(references: ReadonlyMap<string, FoundReference>): void {
    const holding = new Set([...references.values()].flatMap(({ chunk, missing }) => [chunk, ...missing]));
    for (const { file, read, imports } of this.#built.values()) {
      const isRoot = this.#input.roots.has(file);
      const helper = this.#preload?.chunk === file ? this.#preload.name : null;
      if (this.#home.has(file) || (isRoot && !holding.has(file) && !helper)) continue;
      this.#home.set(file, { key: file, names: new Map(read.exports.map(({ imported }) => [imported, imported])) });
      this.#hold(file, file, read, imports, [file], "");
      const linked = this.#linked.get(file);
      if (!linked || !isRoot) continue;
      const own = new Set([...references.values()].filter(({ chunk }) => chunk === file).map(({ name }) => name));
      linked.exports = read.exports.filter(({ imported }) => own.has(imported) || imported === helper);
    }
  }

  //? A file re-exporting another's component can need more loaded first than the chunk holding the component may ask
  //? for, since other routes load that chunk too. A file of its own then loads both.
  #placeReferences(references: ReadonlyMap<string, FoundReference>): Map<string, ClientReferenceExport> {
    const placed = new Map<string, ClientReferenceExport>();
    for (const [reference, { chunk, name, missing, roots }] of references) {
      const home = this.#home.get(chunk);
      if (!home) throw new Error(`[ClientChunkLinker] ${reference} is in ${chunk}, which was left out`);
      const exported = home.names.get(name) ?? name;
      if (missing.length === 0) {
        placed.set(reference, { chunk: home.key, name: exported });
        continue;
      }
      const key = `bridge:${[...roots].sort().join("\n")}`;
      const bridge = this.#linked.getOrInsertComputed(key, () => ({
        key,
        prefix: "chunks/",
        code: "",
        imports: new Map(),
        first: [],
        exports: [],
        lazy: [],
        inputs: {},
      }));
      const local = `b${bridge.exports.length}`;
      bridge.imports.getOrInsert(chunk, []).push({ imported: name, local });
      bridge.first.push(...missing.filter((needed) => !bridge.first.includes(needed)));
      bridge.exports.push({ imported: local, local });
      placed.set(reference, { chunk: key, name: local });
    }
    return placed;
  }

  //? Bun lists a file that only re-exports under a chunk of its choice; what loads it is the chunk its names are in.
  #recordEntries(references: ReadonlyMap<string, ClientReferenceExport>): void {
    const chunksByInput = new Map<string, Set<string>>();
    for (const [reference, { chunk }] of references)
      for (const input of this.#graph.inputsOf(reference.slice(0, reference.lastIndexOf("#"))))
        chunksByInput.getOrInsertComputed(input, () => new Set()).add(chunk);
    for (const { key, inputs } of this.#linked.values())
      for (const [input, chunks] of chunksByInput) {
        if (chunks.has(key)) inputs[input] ??= { bytesInOutput: 0 };
        else if (inputs[input]?.bytesInOutput === 0) delete inputs[input];
      }
  }

  #homeOf(built: string): string {
    return this.#home.get(built)?.key ?? built;
  }

  /** The linked chunks one imports, in the order they run, with what it takes from each. */
  #importsOf(chunk: LinkedChunk): Map<string, ChunkBinding[]> {
    const imports = new Map<string, ChunkBinding[]>();
    for (const built of [...chunk.first, ...chunk.imports.keys()]) {
      const key = this.#homeOf(built);
      if (!this.#linked.has(key))
        throw new Error(`[ClientChunkLinker] ${chunk.key} imports ${built}, which was left out`);
      if (key !== chunk.key) imports.getOrInsert(key, []);
    }
    for (const [built, bindings] of chunk.imports) {
      const names = this.#home.get(built)?.names;
      imports
        .get(this.#homeOf(built))
        ?.push(...bindings.map(({ imported, local }) => ({ imported: names?.get(imported) ?? imported, local })));
    }
    return imports;
  }

  async #write(references: Map<string, ClientReferenceExport>): Promise<LinkedClientChunks> {
    const { outdir } = this.#input;
    const chunks = [...this.#linked.values()];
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
    return {
      outputs,
      references: new Map([...references].map(([key, { chunk, name }]) => [key, { chunk: outputOf(chunk), name }])),
      entries: new Map(
        [...this.#built.values()]
          .filter(({ file, info }) => info.entryPoint && this.#linked.has(file))
          .map(({ file }) => [file, outputOf(file)]),
      ),
    };
  }

  /** The code with each lazy chunk it names, by URL or by the id Bun's preload helper takes, named as it is linked. */
  #relink(chunk: LinkedChunk, linkTo: (key: string) => string, indexOf: ReadonlyMap<string, number>): string {
    let code = chunk.code;
    for (const lazy of chunk.lazy) {
      const key = this.#homeOf(lazy);
      const id = lazy.match(/([^/\\-]+)\.js$/)?.[1] ?? "";
      const url = new RegExp(`\\bimport\\(\\s*"[^"\\n]*\\b${id}\\.js"\\s*\\)`, "g");
      code = code
        .replace(url, () => `import(${JSON.stringify(linkTo(key))})`)
        .replaceAll(JSON.stringify(id), JSON.stringify(ChunkNames.link(indexOf.get(key) ?? -1)));
    }
    const stale = [...code.matchAll(/\bimport\(\s*"(\.[^"\n]*\.js)"/g)].find(([, url = ""]) => this.#isBuilt(url));
    if (stale) throw new Error(`[ClientChunkLinker] ${chunk.key} still loads ${stale[1]}, which is not written`);
    return code;
  }

  #isBuilt(url: string): boolean {
    this.#builtNames ??= new Set([...this.#built.keys()].map((file) => path.basename(file)));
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
    const home = this.#preload ? this.#home.get(this.#preload.chunk) : undefined;
    if (!this.#preload || !home) return null;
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
    const imported = home.names.get(this.#preload.name) ?? this.#preload.name;
    return {
      import: BundledChunk.importOf(linkTo(home.key), [{ imported, local }]),
      call: `${local}(import.meta.url,${JSON.stringify(ids)},${JSON.stringify(nodes)});`,
    };
  }
}
