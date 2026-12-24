import type { LoadedRoutes } from "./chunkRoutes";

export interface MergeCandidate extends LoadedRoutes {
  chunk: string;
  bytes: number;
  /** False for a file that has to stay one of its own, such as an entry. */
  joins: boolean;
}

interface MergeGroup {
  members: string[];
  bytes: number;
  all: ReadonlySet<string>;
  /** Every chunk loaded along with it, its members included. */
  loads: ReadonlySet<string>;
}

interface Merge {
  a: MergeGroup;
  b: MergeGroup;
  gain: number;
}

//? A module both routes and lazy code load gets a chunk per set of lazy entries, mostly tiny. Joining those the same
//? routes load first costs those routes nothing and saves each a request; a route that comes to one of them later, by
//? opening a common piece, loads the others along with it, so they are joined only where the requests outweigh that.
export class ChunkMergePlan {
  static readonly pieceBytes = 16 * 1024;
  static readonly joinedBytes = 32 * 1024;
  //? One request in bytes of minified JavaScript, about 1 KB served: its headers and a share of a round trip.
  static readonly requestBytes = 3 * 1024;

  readonly #groupOf = new Map<string, MergeGroup>();
  readonly #candidates: ReadonlyMap<string, MergeCandidate>;
  readonly #importsOf: (chunk: string) => Iterable<string>;

  private constructor(candidates: readonly MergeCandidate[], importsOf: (chunk: string) => Iterable<string>) {
    this.#candidates = new Map(candidates.map((candidate) => [candidate.chunk, candidate]));
    this.#importsOf = importsOf;
  }

  /** `importsOf` must name every chunk that has to run before the one given. Members come smallest first. */
  static of(candidates: readonly MergeCandidate[], importsOf: (chunk: string) => Iterable<string>): string[][] {
    const plan = new ChunkMergePlan(candidates, importsOf);
    const alike = Map.groupBy(
      candidates.filter(({ first }) => first.size > 0),
      ({ first }) => [...first].sort().join("\n"),
    );
    return [...alike.values()]
      .flatMap((held) => plan.#join(held))
      .map(({ members }) => members)
      .filter((members) => members.length > 1);
  }

  #join(held: readonly MergeCandidate[]): MergeGroup[] {
    const sameRoutes = new Set(held.map(({ chunk }) => chunk));
    const small = held
      .filter(({ joins, bytes }) => joins && bytes <= ChunkMergePlan.pieceBytes)
      .toSorted((a, b) => a.bytes - b.bytes || (a.chunk < b.chunk ? -1 : 1));
    const groups = new Set<MergeGroup>();
    const sameLater = Map.groupBy(small, ({ all }) => [...all].sort().join("\n"));
    for (const pieces of sameLater.values()) for (const group of this.#joinAlike(pieces, sameRoutes)) groups.add(group);
    const saved = (held[0]?.first.size ?? 0) * ChunkMergePlan.requestBytes;
    let merges = [...groups].flatMap((a, index, all) =>
      all.slice(index + 1).flatMap((b) => this.#mergeOf(a, b, saved)),
    );
    while (merges.length > 0) {
      const best = merges.reduce((most, merge) => (merge.gain > most.gain ? merge : most));
      if (this.#loops([...best.a.members, ...best.b.members], sameRoutes)) {
        merges = merges.filter((merge) => merge !== best);
        continue;
      }
      const joined = this.#hold([...best.a.members, ...best.b.members]);
      groups.delete(best.a);
      groups.delete(best.b);
      merges = merges.filter(({ a, b }) => groups.has(a) && groups.has(b));
      for (const other of groups) merges.push(...this.#mergeOf(other, joined, saved));
      groups.add(joined);
    }
    return [...groups];
  }

  #joinAlike(pieces: readonly MergeCandidate[], sameRoutes: ReadonlySet<string>): MergeGroup[] {
    const groups: MergeGroup[] = [];
    for (const { chunk, bytes } of pieces) {
      const at = groups.findIndex(
        (group) => ChunkMergePlan.#fits(group.bytes + bytes) && !this.#loops([...group.members, chunk], sameRoutes),
      );
      const into = groups[at];
      const joined = this.#hold([...(into?.members ?? []), chunk]);
      groups.splice(into ? at : groups.length, into ? 1 : 0, joined);
    }
    return groups;
  }

  #hold(members: string[]): MergeGroup {
    const held = members.flatMap((member) => this.#candidates.get(member) ?? []);
    const loads = new Set(members);
    for (const chunk of loads) for (const imported of this.#importsOf(chunk)) loads.add(imported);
    const group: MergeGroup = {
      members,
      bytes: held.reduce((sum, { bytes }) => sum + bytes, 0),
      all: held.reduce((routes, { all }) => routes.union(all), new Set<string>()),
      loads,
    };
    for (const member of members) this.#groupOf.set(member, group);
    return group;
  }

  static #fits(bytes: number): boolean {
    return bytes <= ChunkMergePlan.joinedBytes;
  }

  #mergeOf(a: MergeGroup, b: MergeGroup, saved: number): Merge[] {
    if (!ChunkMergePlan.#fits(a.bytes + b.bytes)) return [];
    const gain = saved - this.#broughtTo(b.all.difference(a.all), a) - this.#broughtTo(a.all.difference(b.all), b);
    return gain > 0 ? [{ a, b, gain }] : [];
  }

  //? What a file imports comes along with it, and can be far larger than the file.
  #broughtTo(routes: ReadonlySet<string>, { loads }: MergeGroup): number {
    if (routes.size === 0) return 0;
    let bytes = 0;
    for (const chunk of loads) {
      const loaded = this.#candidates.get(chunk);
      if (loaded) bytes += routes.difference(loaded.all).size * loaded.bytes;
    }
    return bytes;
  }

  //? A file outside that a member loads and that loads another member would import the joined file it is imported by.
  //? It can only be among the chunks of the same routes: what more routes load never imports what fewer do.
  #loops(members: readonly string[], sameRoutes: ReadonlySet<string>): boolean {
    const own = new Set(members);
    const beside = (chunk: string) =>
      [...this.#importsOf(chunk)]
        .filter((imported) => sameRoutes.has(imported))
        .flatMap((imported) => (own.has(imported) ? [imported] : (this.#groupOf.get(imported)?.members ?? [imported])));
    const outside = new Set(members.flatMap(beside).filter((chunk) => !own.has(chunk)));
    for (const chunk of outside)
      for (const imported of beside(chunk)) {
        if (own.has(imported)) return true;
        outside.add(imported);
      }
    return false;
  }
}
