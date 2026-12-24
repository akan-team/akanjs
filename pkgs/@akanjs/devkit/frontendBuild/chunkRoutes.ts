export interface ChunkRoutesInput {
  /** The entries loading each chunk along with their own file. */
  loaders: ReadonlyMap<string, ReadonlySet<string>>;
  /** The entries each chunk opens with `import()`. */
  opens: ReadonlyMap<string, readonly string[]>;
  /** The routes loading an entry before they are live. */
  firstOf: (entry: string) => readonly string[];
  /** The routes that may load an entry once they are. */
  laterOf: (entry: string) => readonly string[];
}

export interface LoadedRoutes {
  /** The routes loading it before they are live. */
  first: ReadonlySet<string>;
  /** By the entry a page opens then, through an `import()` or a component rendered late: the routes it comes to later. */
  later: ReadonlyMap<string, ReadonlySet<string>>;
}

//* Which routes come to load each chunk: a page opening a common piece loads along whatever it was joined with.
export class ChunkRoutes {
  readonly #input: ChunkRoutesInput;
  readonly #reached = new Map<string, Set<string>>();
  readonly #laterOf = new Map<string, ReadonlySet<string>>();

  private constructor(input: ChunkRoutesInput) {
    this.#input = input;
    this.#reach();
  }

  static of(input: ChunkRoutesInput): Map<string, LoadedRoutes> {
    const routes = new ChunkRoutes(input);
    return new Map([...input.loaders.keys()].map((chunk) => [chunk, routes.#routesOf(chunk)]));
  }

  #reach(): void {
    const { loaders, opens, firstOf, laterOf } = this.#input;
    const chunksOf = new Map<string, string[]>();
    for (const [chunk, entries] of loaders) for (const entry of entries) chunksOf.getOrInsert(entry, []).push(chunk);
    for (const entry of chunksOf.keys()) this.#reached.set(entry, new Set([...firstOf(entry), ...laterOf(entry)]));
    const queue = [...chunksOf.keys()];
    for (const entry of queue) {
      const from = this.#reached.get(entry) ?? new Set();
      for (const opened of new Set((chunksOf.get(entry) ?? []).flatMap((chunk) => opens.get(chunk) ?? []))) {
        const known = this.#reached.getOrInsertComputed(opened, () => new Set());
        if (from.isSubsetOf(known)) continue;
        for (const route of from) known.add(route);
        queue.push(opened);
      }
    }
    for (const [entry, routes] of this.#reached) {
      const later = routes.difference(new Set(firstOf(entry)));
      if (later.size > 0) this.#laterOf.set(entry, later);
    }
  }

  #routesOf(chunk: string): LoadedRoutes {
    const entries = [...(this.#input.loaders.get(chunk) ?? [])];
    return {
      first: new Set(entries.flatMap((entry) => this.#input.firstOf(entry))),
      later: new Map(
        entries.flatMap((entry) => {
          const later = this.#laterOf.get(entry);
          return later ? [[entry, later] as const] : [];
        }),
      ),
    };
  }
}
