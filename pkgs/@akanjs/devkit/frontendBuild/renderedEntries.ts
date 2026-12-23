import path from "node:path";
import type { ExportReach, ReachedImport } from "../transforms/exportReach";
import type { DiscoverOptions, ScannedImport } from "./clientBuildTypes";

export interface RenderedFile {
  isClientEntry: boolean;
  imports: ScannedImport[];
  /** Null for a module whose exports cannot be read. */
  reach?: ExportReach | null;
}

export interface RenderedGraph {
  fileOf(file: string): Promise<RenderedFile | null>;
  resolve(specifier: string, fromDir: string): Promise<string | null>;
}

interface ExportAsk {
  file: string;
  name: string;
  how: "whole" | "always" | "named" | "starred";
  /** The asks its file passes on to answer it. */
  next?: ExportAsk[];
  /** The client exports it reaches in the end, a bit for each of `KnownAsks.rendered`. */
  reaches?: bigint;
}

interface KnownAsks {
  byKey: Map<string, ExportAsk>;
  /** The asks a client entry answers. */
  rendered: ExportAsk[];
}

type ImportsAs = NonNullable<DiscoverOptions["importsAs"]>;

interface RenderedWalk {
  serverModules: string[];
  within: string[];
  importsAs?: ImportsAs;
}

/**
 * The client entries a route can render. A server module asked for one export gives only what that export's
 * declaration reaches, and every server module the route evaluates gives what its top-level statements reach.
 */
export class RenderedEntries {
  #graph: RenderedGraph;
  //? Replaced on `forget`, never emptied: a walk still under way finishes on the asks it began with.
  #known = RenderedEntries.#nothingKnown();
  //? Keyed by a walk's `importsAs`: an ask's answer under swapped imports holds only for walks swapping the same ones.
  #knownUnder = new WeakMap<ImportsAs, KnownAsks>();

  constructor(graph: RenderedGraph) {
    this.#graph = graph;
  }

  forget(): void {
    this.#known = RenderedEntries.#nothingKnown();
    this.#knownUnder = new WeakMap();
  }

  async of(seeds: string[], options: RenderedWalk): Promise<string[]> {
    return [...(await this.asked(seeds, options)).keys()].sort();
  }

  //* The same entries with the export names the route's server modules ask of each: null where one asks for them all.
  async asked(
    seeds: string[],
    { serverModules, within, importsAs }: RenderedWalk,
  ): Promise<Map<string, string[] | null>> {
    const known = importsAs
      ? this.#knownUnder.getOrInsertComputed(importsAs, RenderedEntries.#nothingKnown)
      : this.#known;
    const asks = [
      ...seeds.map((seed) => RenderedEntries.#ask(known, path.resolve(seed), "whole")),
      ...serverModules.map((file) => RenderedEntries.#ask(known, file, "always")),
    ];
    await this.#answer(asks, known, importsAs);
    const reached = asks.reduce((bits, ask) => bits | RenderedEntries.#reachedFrom(ask), 0n);
    const reachable = new Set(within);
    const entries = new Map<string, string[] | null>();
    for (const [bit, { file, how, name }] of known.rendered.entries()) {
      if (!((reached >> BigInt(bit)) & 1n) || !reachable.has(file)) continue;
      const names = entries.get(file);
      if (how === "whole") entries.set(file, null);
      else if (names === undefined) entries.set(file, [name]);
      else if (names && !names.includes(name)) names.push(name);
    }
    return entries;
  }

  async #answer(asks: ExportAsk[], known: KnownAsks, importsAs?: ImportsAs): Promise<void> {
    const seen = new Set<ExportAsk>();
    const queue = [...asks];
    for (const ask of queue) {
      if (ask.reaches !== undefined || seen.has(ask)) continue;
      seen.add(ask);
      ask.next ??= await this.#nextOf(ask, known, importsAs);
      for (const next of ask.next) if (next.reaches === undefined && !seen.has(next)) queue.push(next);
    }
  }

  async #nextOf(ask: ExportAsk, known: KnownAsks, importsAs?: ImportsAs): Promise<ExportAsk[]> {
    const facts = await this.#graph.fileOf(ask.file);
    if (!facts) return [];
    if (facts.isClientEntry) {
      ask.reaches ??= ask.how === "always" ? 0n : 1n << BigInt(known.rendered.push(ask) - 1);
      return [];
    }
    const reached = RenderedEntries.#reachedBy(ask, facts);
    const swaps = importsAs?.get(ask.file);
    const next: ExportAsk[] = [];
    for (const { specifier, names } of reached.imports) {
      const swapped = swaps?.get(specifier);
      const spec = swapped === undefined ? specifier : swapped;
      if (!spec) continue;
      const resolved = await this.#graph.resolve(spec, path.dirname(ask.file));
      if (!resolved) continue;
      const file = path.resolve(resolved);
      if (names === null) next.push(RenderedEntries.#ask(known, file, "whole"));
      else
        for (const name of names)
          next.push(RenderedEntries.#ask(known, file, reached.starred ? "starred" : "named", name));
    }
    return next;
  }

  //* Every route asks almost the same things, so what an ask reaches is found once: Tarjan's components, where the asks
  //* of one import cycle close together, after every ask they lead to.
  static #reachedFrom(root: ExportAsk): bigint {
    if (root.reaches !== undefined) return root.reaches;
    const positions = new Map<ExportAsk, number>();
    const open: ExportAsk[] = [];
    const path: { ask: ExportAsk; position: number; earliest: number; followed: number; reaches: bigint }[] = [];
    const enter = (ask: ExportAsk) => {
      const position = positions.size;
      positions.set(ask, position);
      open.push(ask);
      path.push({ ask, position, earliest: position, followed: 0, reaches: 0n });
    };
    enter(root);
    for (let step = path.at(-1); step; step = path.at(-1)) {
      const next = step.ask.next?.[step.followed++];
      if (next) {
        const position = positions.get(next);
        if (next.reaches !== undefined) step.reaches |= next.reaches;
        else if (position === undefined) enter(next);
        else step.earliest = Math.min(step.earliest, position);
        continue;
      }
      path.pop();
      if (step.earliest === step.position)
        for (const ask of open.splice(open.lastIndexOf(step.ask))) ask.reaches = step.reaches;
      const above = path.at(-1);
      if (!above) continue;
      above.earliest = Math.min(above.earliest, step.earliest);
      above.reaches |= step.reaches;
    }
    return root.reaches ?? 0n;
  }

  //? A name asked through `export *` that the target does not hold is another target's, so it reaches nothing here.
  static #reachedBy(
    { name, how }: ExportAsk,
    { reach, imports }: RenderedFile,
  ): { imports: ReachedImport[]; starred?: boolean } {
    if (!reach) return { imports: imports.map((imported) => ({ specifier: imported.path, names: null })) };
    if (how === "whole") return { imports: reach.whole() };
    if (how === "always") return { imports: reach.always() };
    const reached = reach.of(name);
    if (reached.known) return { imports: reached.imports };
    if (reached.stars.length > 0)
      return { imports: reached.stars.map((specifier) => ({ specifier, names: [name] })), starred: true };
    return how === "starred" ? { imports: [] } : { imports: reach.whole() };
  }

  static #ask({ byKey }: KnownAsks, file: string, how: ExportAsk["how"], name = ""): ExportAsk {
    return byKey.getOrInsertComputed(`${file}\0${how}\0${name}`, () => ({ file, name, how }));
  }

  static #nothingKnown(): KnownAsks {
    return { byKey: new Map(), rendered: [] };
  }
}
