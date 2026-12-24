import { BitSet } from "./bitSet";
import type { LoadedRoutes } from "./chunkRoutes";

export interface MergeCandidate extends LoadedRoutes {
  chunk: string;
  /** Names it by what it is made of, the same from one build to the next whatever changed inside. */
  key: string;
  bytes: number;
  /** False for a file that has to stay one of its own, such as an entry. */
  joins: boolean;
}

interface MergeGroup {
  /** By the place of each candidate. */
  members: number[];
  size: number;
  first: BitSet;
  all: BitSet;
  /** Every chunk loaded along with it, its members included. */
  loads: BitSet;
}

interface Merge {
  a: MergeGroup;
  b: MergeGroup;
  gain: number;
}

//? A module gets a chunk for the exact routes loading it, so pages alike in all but a component or two share dozens of
//? files of a few hundred bytes. Those are joined where the requests outweigh the code some pages then load unused.
export class ChunkMergePlan {
  static readonly pieceBytes = 64 * 1024;
  static readonly joinedBytes = 128 * 1024;
  /** The most of a page's own code it may be given on top, unused. */
  static readonly unusedShare = 0.05;
  //? One request in bytes of minified JavaScript, about 2 KB served: its headers, a share of a round trip, the module a
  //? phone starts for it, and what brotli loses on a file with little text to look back on.
  static readonly requestBytes = 6 * 1024;
  static readonly #smallestSize = 256;

  readonly #candidates: readonly MergeCandidate[];
  readonly #routes: readonly string[];
  readonly #imports: readonly number[][];
  readonly #groups = new Set<MergeGroup>();
  readonly #groupOf = new Map<number, MergeGroup>();
  /** What each chunk loads, itself included, with the chunks it was joined with so far. */
  readonly #reach: readonly BitSet[];
  /** The routes each chunk reaches so far, before they are live and at any time. */
  readonly #first: readonly BitSet[];
  readonly #all: readonly BitSet[];
  readonly #unusedOf: number[];
  readonly #unusedLimitOf: number[];

  private constructor(candidates: readonly MergeCandidate[], importsOf: (chunk: string) => Iterable<string>) {
    //? A chunk's name changes with its content, so the plan never depends on it: a deploy would regroup other files.
    this.#candidates = candidates.toSorted((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
    this.#routes = [...new Set(candidates.flatMap(({ all, first }) => [...all, ...first]))].sort();
    const placeOf = new Map(this.#candidates.map(({ chunk }, place) => [chunk, place]));
    const routeOf = new Map(this.#routes.map((route, index) => [route, index]));
    const routesIn = (routes: ReadonlySet<string>) =>
      new BitSet(
        this.#routes.length,
        [...routes].flatMap((route) => routeOf.get(route) ?? []),
      );
    this.#imports = this.#candidates.map(({ chunk }) => [...importsOf(chunk)].flatMap((to) => placeOf.get(to) ?? []));
    this.#first = this.#candidates.map(({ first }) => routesIn(first));
    this.#all = this.#candidates.map(({ all, first }) => routesIn(all.union(first)));
    this.#reach = this.#imports.map((_, place) => {
      const loaded = new Set([place]);
      for (const at of loaded) for (const to of this.#imports[at] ?? []) loaded.add(to);
      return new BitSet(this.#candidates.length, loaded);
    });
    this.#unusedOf = this.#routes.map(() => 0);
    this.#unusedLimitOf = this.#routes.map(
      (_, route) =>
        ChunkMergePlan.unusedShare *
        this.#candidates.reduce((sum, { bytes }, place) => sum + (this.#first[place]?.has(route) ? bytes : 0), 0),
    );
  }

  /** `importsOf` must name every chunk that has to run before the one given. */
  static of(candidates: readonly MergeCandidate[], importsOf: (chunk: string) => Iterable<string>): string[][] {
    const plan = new ChunkMergePlan(candidates, importsOf);
    plan.#joinSame();
    plan.#joinNear();
    return [...plan.#groups]
      .filter(({ members }) => members.length > 1)
      .map(({ members }) => members.flatMap((place) => plan.#candidates[place]?.chunk ?? []));
  }

  //? In powers of two: a small change to one module would otherwise tip the plan and rename files it is not in.
  static #sizeOf(bytes: number): number {
    return bytes === 0 ? 0 : 2 ** Math.ceil(Math.log2(Math.max(bytes, ChunkMergePlan.#smallestSize)));
  }

  //? Ahead of the rest, which compares every pair: joining what the same routes load costs none of them anything.
  #joinSame(): void {
    const small = this.#candidates.flatMap(({ joins, first, all, bytes }, place) =>
      joins && first.size > 0 && bytes <= ChunkMergePlan.pieceBytes ? [{ place, first, all }] : [],
    );
    const same = Map.groupBy(small, ({ first, all }) =>
      [first, all].map((routes) => [...routes].sort().join("\n")).join("\n\n"),
    );
    for (const alike of same.values()) {
      const joined: MergeGroup[] = [];
      for (const { place } of alike) {
        const alone = this.#hold([place]);
        const at = joined.findIndex((into) => ChunkMergePlan.#fits(into, alone) && !this.#loops(into, alone));
        const into = joined[at];
        if (into) joined[at] = this.#hold([...into.members, place]);
        else joined.push(alone);
      }
    }
  }

  #joinNear(): void {
    let merges = [...this.#groups].flatMap((a, index, all) => all.slice(index + 1).flatMap((b) => this.#mergeOf(a, b)));
    while (merges.length > 0) {
      const best = merges.reduce((most, merge) => (merge.gain > most.gain ? merge : most));
      merges = merges.filter((merge) => merge !== best);
      const [now] = this.#mergeOf(best.a, best.b);
      if (!now) continue;
      if (now.gain < best.gain) {
        merges.push(now);
        continue;
      }
      if (this.#loops(now.a, now.b) || !this.#take(now)) continue;
      const joined = this.#hold([...now.a.members, ...now.b.members]);
      merges = merges.filter(({ a, b }) => this.#groups.has(a) && this.#groups.has(b));
      for (const other of this.#groups) if (other !== joined) merges.push(...this.#mergeOf(other, joined));
    }
  }

  static #fits(a: MergeGroup, b: MergeGroup): boolean {
    return a.size + b.size <= ChunkMergePlan.joinedBytes;
  }

  #hold(members: number[]): MergeGroup {
    const group: MergeGroup = {
      members,
      size: members.reduce((sum, place) => sum + this.#sizeAt(place), 0),
      first: new BitSet(this.#routes.length),
      all: new BitSet(this.#routes.length),
      loads: new BitSet(this.#candidates.length),
    };
    for (const place of members) {
      const known = this.#groupOf.get(place);
      if (known) this.#groups.delete(known);
      this.#groupOf.set(place, group);
      for (const [into, from] of [
        [group.first, this.#first[place]],
        [group.all, this.#all[place]],
        [group.loads, this.#reach[place]],
      ] as const)
        if (from) into.addAll(from);
    }
    this.#groups.add(group);
    if (members.length > 1) this.#settle(group);
    return group;
  }

  #settle(group: MergeGroup): void {
    const own = new BitSet(this.#candidates.length, group.members);
    for (const reach of this.#reach) if (reach.shared(own) > 0) reach.addAll(group.loads);
    for (const other of this.#groups) if (other.loads.shared(own) > 0) other.loads.addAll(group.loads);
    for (const place of group.loads) {
      this.#first[place]?.addAll(group.first);
      this.#all[place]?.addAll(group.all);
    }
  }

  #sizeAt(place: number): number {
    return ChunkMergePlan.#sizeOf(this.#candidates[place]?.bytes ?? 0);
  }

  #mergeOf(a: MergeGroup, b: MergeGroup): Merge[] {
    if (!ChunkMergePlan.#fits(a, b)) return [];
    const saved = a.first.shared(b.first) * ChunkMergePlan.requestBytes;
    const gain = saved - this.#broughtTo(a, b, saved);
    return gain > 0 ? [{ a, b, gain }] : [];
  }

  //? What a file imports comes along with it, and can be far larger than the file. A page coming to one of them only
  //? later is brought the other then.
  #broughtTo(a: MergeGroup, b: MergeGroup, most: number): number {
    let bytes = 0;
    for (const [to, group] of [
      [a, b],
      [b, a],
    ] as const) {
      const first = to.first.without(group.first);
      const later = to.all.without(to.first, group.all);
      const pages = first.size + later.size;
      if (pages === 0) continue;
      if (bytes + pages * group.size >= most) return most;
      for (const place of group.loads) {
        const [loadedFirst, loadedAll, size] = [this.#first[place], this.#all[place], this.#sizeAt(place)];
        if (!loadedFirst || !loadedAll || size === 0) continue;
        bytes += (first.sizeWithout(loadedFirst) + later.sizeWithout(loadedAll)) * size;
        if (bytes >= most) return most;
      }
    }
    return bytes;
  }

  //? Kept per page: a sum over every page would let one light page carry what the heavy ones save.
  #take({ a, b }: Merge): boolean {
    const unused = new Map<number, number>();
    for (const [to, group] of [
      [a, b],
      [b, a],
    ] as const) {
      const first = to.first.without(group.first);
      for (const place of group.loads) {
        const loaded = this.#first[place];
        if (!loaded) continue;
        for (const route of first.without(loaded)) unused.set(route, (unused.get(route) ?? 0) + this.#sizeAt(place));
      }
    }
    for (const [route, bytes] of unused)
      if ((this.#unusedOf[route] ?? 0) + bytes > (this.#unusedLimitOf[route] ?? 0)) return false;
    for (const [route, bytes] of unused) this.#unusedOf[route] = (this.#unusedOf[route] ?? 0) + bytes;
    return true;
  }

  //? A file outside that one of the two loads and that loads the other would import the joined file it is imported by.
  #loops(a: MergeGroup, b: MergeGroup): boolean {
    const own = new BitSet(this.#candidates.length, [...a.members, ...b.members]);
    for (const [from, to] of [
      [a, b],
      [b, a],
    ] as const) {
      const wanted = new BitSet(this.#candidates.length, to.members);
      for (const place of from.members)
        for (const imported of this.#imports[place] ?? [])
          for (const at of this.#groupOf.get(imported)?.members ?? [imported])
            if (!own.has(at) && (this.#reach[at]?.shared(wanted) ?? 0) > 0) return true;
    }
    return false;
  }
}
