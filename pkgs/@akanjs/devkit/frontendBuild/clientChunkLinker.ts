import path from "node:path";
import { BundledChunk, type ChunkBinding, type ChunkImport } from "./bundledChunk";
import { ChunkJoiner } from "./chunkJoiner";
import { ChunkLoads } from "./chunkLoads";
import { ChunkMergePlan } from "./chunkMergePlan";
import { ChunkRoutes, type LoadedRoutes } from "./chunkRoutes";
import type { MetafileInput, MetafileOutput } from "./clientBuildTypes";
import { type ClientBundleRoot, ClientRouteRoots } from "./clientRouteRoots";
import { type ChunkExport, type ChunkHome, type LinkedChunk, LinkedChunkWriter } from "./linkedChunkWriter";
import { ModuleGraph } from "./moduleGraph";

export interface ClientChunkLinkerInput {
  /** Where Bun wrote the bundle, and where the linked files go. */
  builtDir: string;
  outdir: string;
  outputs: ReadonlyMap<string, MetafileOutput>;
  inputs: Record<string, MetafileInput>;
  absOf: (input: string) => string;
  /** The entry outputs something starts from: any other is only ever opened by a file that has run. */
  starts: ReadonlySet<string>;
  /** The entry output each root was written to. */
  roots: ReadonlyMap<string, ClientBundleRoot>;
  /** The routes loading each entry output that is not a root. */
  routesByEntry?: ReadonlyMap<string, readonly string[]>;
  /** The entry outputs whose `import()` brings their texts along, by the id it asks for them by. */
  lateTexts?: ReadonlyMap<string, string>;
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
  /** Every chunk that has to run before this one, in the order they run. */
  first: string[];
}

interface FoundReference extends ClientReferenceExport {
  /** What its own file needs loaded first that the chunk does not load by itself. */
  missing: string[];
  roots: Set<string>;
}

/**
 * Turns a bundle entered through one entry per route into the files a page loads: chunks nearly the same routes load are
 * joined, each client reference is found in the chunk holding it, and each chunk loads by itself what must run before it.
 */
export class ClientChunkLinker {
  readonly #input: ClientChunkLinkerInput;
  readonly #built = new Map<string, BuiltChunk>();
  readonly #graph: ModuleGraph;
  readonly #loads: ChunkLoads;
  readonly #linked = new Map<string, LinkedChunk>();
  /** The linked chunk each built one went into, and the name each of its exports has there. */
  readonly #home = new Map<string, ChunkHome>();
  #preload: ChunkExport | null = null;

  private constructor(input: ClientChunkLinkerInput) {
    this.#input = input;
    this.#graph = new ModuleGraph(input.inputs, input.absOf, input.outputs);
    const files = [...input.outputs.keys()].filter((file) => file.endsWith(".js"));
    this.#loads = new ChunkLoads({
      files,
      closures: new Map(
        files.filter((file) => input.outputs.get(file)?.entryPoint).map((entry) => [entry, this.#staticClosure(entry)]),
      ),
      opensOf: (file) => this.#opensOf(input.outputs.get(file)),
      isStart: (entry) => input.starts.has(entry),
    });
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
      this.#built.set(file, { file, source, read, info, imports, first: [] });
    });
    for (const built of this.#built.values()) {
      const { file, info, read } = built;
      const inBunOrder = info.entryPoint && !roots.has(file) ? read.imports.map(({ chunk }) => chunk) : [];
      const entry = info.entryPoint && !roots.has(file) ? this.#graph.inputsOf(info.entryPoint) : [];
      const needed = this.#graph.neededBy([...this.#graph.codeIn(file), ...entry], file);
      const loaders = this.#loads.loadersOf(file);
      //? Bun left a chunk out of an entry's files when nothing in it is used there, whatever the module graph says.
      built.first = [...new Set([...needed, ...inBunOrder])].filter((chunk) => this.#loads.isThereFor(chunk, loaders));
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
        .filter((chunk) => !loaded.has(chunk) && this.#loads.isThereFor(chunk, reference.roots));
      const holder = this.#built.get(reference.chunk);
      if (!holder) continue;
      const loaders = this.#loads.loadersOf(reference.chunk);
      const everywhere = reference.missing.filter((chunk) => this.#loads.isThereFor(chunk, loaders));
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
      loaders: new Map(built.map(({ file }) => [file, this.#loads.loadersOf(file)])),
      opens: new Map(built.map(({ file, info }) => [file, this.#opensOf(info)])),
      firstOf: (entry) => routesByEntry?.get(entry) ?? rootRoutes(entry, false),
      laterOf: (entry) => rootRoutes(entry, true),
    });
  }

  #opensOf(info: MetafileOutput | undefined): string[] {
    return (info?.imports ?? [])
      .filter(({ kind, path: imported }) => kind === "dynamic-import" && imported.endsWith(".js"))
      .map(({ path: imported }) => this.#absFromBuilt(imported));
  }

  //? Bun does not list a file among its own imports, though a part opened late can hold what opens it again.
  static #opensItself({ file, source }: BuiltChunk): string[] {
    return source.includes(`/${path.basename(file)}"`) ? [file] : [];
  }

  async #join(): Promise<void> {
    const routes = this.#routesByChunk();
    const groups = ChunkMergePlan.of(
      [...this.#built.values()].map(({ file, source, read, info }) => ({
        chunk: file,
        key: this.#graph.firstIn(file) ?? path.basename(file),
        bytes: info.bytes ?? source.length,
        ...(routes.get(file) ?? { first: new Set<string>(), later: new Map<string, Set<string>>() }),
        joins: !info.entryPoint && !source.includes("import.meta"),
        outside: read.outside,
      })),
      (chunk) => this.#mustRunBefore(chunk),
    );
    if (groups.length === 0) return;
    const ordered = groups.map((members) => this.#inRunOrder(members));
    const joined = await ChunkJoiner.join(ordered, {
      sourceOf: (file) => this.#built.get(file)?.source ?? "",
      exportsOf: (file) => this.#exportsOf(file),
      chunkOf: (from, specifier) => this.#chunkOf(from, specifier),
      minify: this.#input.minify,
    });
    for (const { key, members, read } of joined) {
      members.forEach((file, member) => {
        this.#home.set(file, {
          key,
          names: new Map(
            this.#exportsOf(file).map((imported, exported) => [imported, ChunkJoiner.nameOf(member, exported)]),
          ),
        });
      });
      this.#hold(key, members[0] ?? key, read, read.imports, members, ChunkJoiner.outside);
    }
  }

  #exportsOf(file: string): string[] {
    return this.#built.get(file)?.read.exports.map(({ imported }) => imported) ?? [];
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
    const lazy = new Set(
      infos.flatMap((built) => [...this.#opensOf(built.info), ...ClientChunkLinker.#opensItself(built)]),
    );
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

  async #write(references: ReadonlyMap<string, ClientReferenceExport>): Promise<LinkedClientChunks> {
    const { outputs, outputOf } = await new LinkedChunkWriter({
      outdir: this.#input.outdir,
      linked: this.#linked,
      home: this.#home,
      builtFiles: [...this.#built.keys()],
      preload: this.#preload,
      lateTexts: this.#input.lateTexts ?? new Map(),
    }).write();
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
}
