import { BitSet } from "./bitSet";
import type { LoadedRoutes } from "./chunkRoutes";

export interface MergeCandidate extends LoadedRoutes {
  chunk: string;
  /** Names it by what it is made of, the same from one build to the next whatever changed inside. */
  key: string;
  bytes: number;
  /** False for a file that has to stay one of its own, such as an entry. */
  joins: boolean;
  /** The names it imports that are files of another bundle, such as a package's own entries. */
  outside?: readonly string[];
}

interface MergeGroup {
  /** By the place of each candidate. */
  members: number[];
  size: number;
  first: BitSet;
  late: BitSet;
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
  /** The most an icon or a small helper weighs, of which a file can hold many for what a request costs. */
  static readonly tinyBytes = 1024;
  //? Tiny pieces have a share apart, this many times the other: larger ones would use it up before their turn, and a
  //? page that draws thirty icons of an app would load each of them as a file of its own.
  static readonly tinyShares = 2;
  /** The same for a part a page opens later, of the part's own code and next to the page's share; at least a request. */
  static readonly laterUnusedShare = 0.5;
  //? A page opens few of the parts it could, so a byte one of them brings weighs less than a byte of its start.
  static readonly laterWeight = 0.1;
  //? One request in bytes of minified JavaScript, about 2 KB served: its headers, a share of a round trip, the module a
  //? phone starts for it, and what brotli loses on a file with little text to look back on.
  static readonly requestBytes = 6 * 1024;
  static readonly #smallestSize = 256;

  readonly #candidates: readonly MergeCandidate[];
  readonly #routes: readonly string[];
  readonly #imports: readonly number[][];
  /** The places standing for files of another bundle. */
  readonly #outside: BitSet;
  readonly #groups = new Set<MergeGroup>();
  readonly #groupOf = new Map<number, MergeGroup>();
  /** What each chunk loads, itself included, with the chunks it was joined with so far. */
  readonly #reach: readonly BitSet[];
  /** The routes loading each chunk so far before they are live, and the openings that bring it later. */
  readonly #first: readonly BitSet[];
  readonly #late: readonly BitSet[];
  readonly #openings: readonly string[];
  /** The routes each opening may happen on. */
  readonly #openedOn: readonly BitSet[];
  /** By moment: a route's start, or one opening on it, see `#momentOf`. */
  readonly #unusedOf = new Map<number, number>();
  readonly #tinyUnusedOf = new Map<number, number>();
  readonly #unusedLimitOf = new Map<number, number>();

  private constructor(written: readonly MergeCandidate[], importsOf: (chunk: string) => Iterable<string>) {
    const outside = ChunkMergePlan.#outsideOf(written);
    const candidates = [...written, ...outside];
    //? A chunk's name changes with its content, so the plan never depends on it: a deploy would regroup other files.
    this.#candidates = candidates.toSorted((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
    const openedOn = new Map(candidates.flatMap(({ later }) => [...later]));
    this.#openings = [...openedOn.keys()].sort();
    this.#routes = [
      ...new Set([
        ...candidates.flatMap(({ first }) => [...first]),
        ...[...openedOn.values()].flatMap((on) => [...on]),
      ]),
    ].sort();
    const placeOf = new Map(this.#candidates.map(({ chunk }, place) => [chunk, place]));
    const routeOf = new Map(this.#routes.map((route, index) => [route, index]));
    const openingOf = new Map(this.#openings.map((opening, index) => [opening, index]));
    const routesIn = (routes: ReadonlySet<string>) =>
      new BitSet(
        this.#routes.length,
        [...routes].flatMap((route) => routeOf.get(route) ?? []),
      );
    this.#imports = this.#candidates.map(({ chunk, outside: names = [] }) =>
      [...importsOf(chunk), ...names.map(ChunkMergePlan.#outsideName)].flatMap((to) => placeOf.get(to) ?? []),
    );
    this.#outside = new BitSet(
      this.#candidates.length,
      outside.flatMap(({ chunk }) => placeOf.get(chunk) ?? []),
    );
    this.#first = this.#candidates.map(({ first }) => routesIn(first));
    this.#late = this.#candidates.map(
      ({ later }) =>
        new BitSet(
          this.#openings.length,
          [...later.keys()].flatMap((opening) => openingOf.get(opening) ?? []),
        ),
    );
    this.#openedOn = this.#openings.map((opening) => routesIn(openedOn.get(opening) ?? new Set()));
    this.#reach = this.#imports.map((_, place) => {
      const loaded = new Set([place]);
      for (const at of loaded) for (const to of this.#imports[at] ?? []) loaded.add(to);
      return new BitSet(this.#candidates.length, loaded);
    });
  }

  /** `importsOf` must name every chunk that has to run before the one given. */
  static of(candidates: readonly MergeCandidate[], importsOf: (chunk: string) => Iterable<string>): string[][] {
    const plan = new ChunkMergePlan(candidates, importsOf);
    plan.#joinSame();
    plan.#joinNear();
    return [...plan.#groups]
      .filter(({ members }) => members.length > 1)
      .map(({ members }) => members.toSorted((a, b) => a - b).flatMap((place) => plan.#candidates[place]?.chunk ?? []));
  }

  static #outsideName(this: void, name: string): string {
    return `outside ${name}`;
  }

  static #outsideOf(candidates: readonly MergeCandidate[]): MergeCandidate[] {
    const askers = new Map<string, MergeCandidate[]>();
    for (const candidate of candidates)
      for (const name of candidate.outside ?? []) askers.getOrInsert(name, []).push(candidate);
    return [...askers].map(([name, asking]) => {
      const later = new Map<string, Set<string>>();
      for (const [opening, routes] of asking.flatMap((candidate) => [...candidate.later]))
        for (const route of routes) later.getOrInsertComputed(opening, () => new Set()).add(route);
      const chunk = ChunkMergePlan.#outsideName(name);
      return {
        chunk,
        key: chunk,
        bytes: 0,
        joins: false,
        first: new Set(asking.flatMap(({ first }) => [...first])),
        later,
      };
    });
  }

  //? In powers of two: a small change to one module would otherwise tip the plan and rename files it is not in.
  static #sizeOf(bytes: number): number {
    return bytes === 0 ? 0 : 2 ** Math.ceil(Math.log2(Math.max(bytes, ChunkMergePlan.#smallestSize)));
  }

  //? Ahead of the rest, which compares every pair: joining what the same routes load costs none of them anything.
  #joinSame(): void {
    const small = this.#candidates.flatMap(({ joins, first, later, bytes }, place) =>
      joins && first.size + later.size > 0 && bytes <= ChunkMergePlan.pieceBytes ? [{ place, first, later }] : [],
    );
    const same = Map.groupBy(small, ({ first, later }) =>
      [first, later].map((moments) => [...moments.keys()].sort().join("\n")).join("\n\n"),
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
      late: new BitSet(this.#openings.length),
      loads: new BitSet(this.#candidates.length),
    };
    for (const place of members) {
      const known = this.#groupOf.get(place);
      if (known) this.#groups.delete(known);
      this.#groupOf.set(place, group);
      for (const [into, from] of [
        [group.first, this.#first[place]],
        [group.late, this.#late[place]],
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
      this.#late[place]?.addAll(group.late);
    }
  }

  #sizeAt(place: number): number {
    return ChunkMergePlan.#sizeOf(this.#candidates[place]?.bytes ?? 0);
  }

  #mergeOf(a: MergeGroup, b: MergeGroup): Merge[] {
    if (!ChunkMergePlan.#fits(a, b)) return [];
    const saved = this.#pagesSaved(a, b) * ChunkMergePlan.requestBytes;
    if (saved === 0) return [];
    const gain = saved - this.#broughtTo(a, b, saved);
    return gain > 0 ? [{ a, b, gain }] : [];
  }

  //? Where a page starts with one of the two, what a part opened later would save never pays for a larger start.
  #pagesSaved(a: MergeGroup, b: MergeGroup): number {
    if (a.first.size + b.first.size > 0) return a.first.shared(b.first);
    if (a.late.shared(b.late) === 0) return 0;
    return this.#pagesOpening(a.late.both(b.late)) * ChunkMergePlan.laterWeight;
  }

  //? What a file imports comes along with it, and can be far larger than the file. A page opening a part that loads one
  //? of them is brought the other then, unless it holds that from its start or the part loads it too. A file of another
  //? bundle is never brought: that bundle is made after this one, of the names asked for here, so its size is unknown.
  #broughtTo(a: MergeGroup, b: MergeGroup, most: number): number {
    let bytes = 0;
    for (const [to, group] of [
      [a, b],
      [b, a],
    ] as const) {
      const first = to.first.without(group.first);
      if (bytes + first.size * group.size >= most) return most;
      const late = to.late.without(group.late);
      const opening = this.#pagesOpening(late, to.first, group.first);
      const pages = first.size + opening * ChunkMergePlan.laterWeight;
      if (pages === 0) continue;
      if (bytes + pages * group.size >= most) return most;
      for (const place of group.loads) {
        const [loadedFirst, loadedLate, size] = [this.#first[place], this.#late[place], this.#sizeAt(place)];
        const isOutside = this.#outside.has(place);
        if (!loadedFirst || !loadedLate || (size === 0 && !isOutside)) continue;
        const isLater = opening > 0 && late.sizeWithout(loadedLate) > 0;
        const later = isLater ? this.#pagesOpening(late.without(loadedLate), to.first, loadedFirst) : 0;
        const brought = first.sizeWithout(loadedFirst) + later * ChunkMergePlan.laterWeight;
        bytes += brought * size;
        if (bytes >= most || (isOutside && brought > 0)) return most;
      }
    }
    return bytes;
  }

  /** How many routes one of the openings may happen on, without those that hold one of `held` from their start. */
  #pagesOpening(openings: BitSet, ...held: readonly BitSet[]): number {
    const routes = new BitSet(this.#routes.length);
    for (const opening of openings) {
      const on = this.#openedOn[opening];
      if (on) routes.addAll(on);
    }
    return routes.sizeWithout(...held);
  }

  #momentOf(route: number, opening = -1): number {
    return (opening + 1) * this.#routes.length + route;
  }

  #limitOf(moment: number): number {
    return this.#unusedLimitOf.getOrInsertComputed(moment, () => {
      const route = this.#routes[moment % this.#routes.length] ?? "";
      const opening = this.#openings[Math.floor(moment / this.#routes.length) - 1];
      const bytesOf = (loads: (candidate: MergeCandidate) => boolean) =>
        this.#candidates.reduce((sum, candidate) => sum + (loads(candidate) ? candidate.bytes : 0), 0);
      const share = ChunkMergePlan.unusedShare * bytesOf(({ first }) => first.has(route));
      if (opening === undefined) return share;
      const part = bytesOf(({ first, later }) => later.has(opening) && !first.has(route));
      return Math.max(ChunkMergePlan.requestBytes, share + ChunkMergePlan.laterUnusedShare * part);
    });
  }

  //? Kept per moment of each page: a sum over every page would let one light page carry what the heavy ones save, and
  //? one over all a page may open would let a part it opens bring the code of every other.
  #take({ a, b }: Merge): boolean {
    const unused = new Map<number, number>();
    const tiny = new Map<number, number>();
    for (const [to, group] of [
      [a, b],
      [b, a],
    ] as const) {
      const first = to.first.without(group.first);
      const late = to.late.without(group.late);
      for (const place of group.loads) {
        const [loadedFirst, loadedLate, size] = [this.#first[place], this.#late[place], this.#sizeAt(place)];
        if (!loadedFirst || !loadedLate) continue;
        const moments = [...first.without(loadedFirst)].map((route) => this.#momentOf(route));
        for (const opening of late.without(loadedLate))
          for (const route of this.#openedOn[opening]?.without(to.first, loadedFirst) ?? [])
            moments.push(this.#momentOf(route, opening));
        const brought = size <= ChunkMergePlan.tinyBytes ? tiny : unused;
        for (const moment of moments) brought.set(moment, (brought.get(moment) ?? 0) + size);
      }
    }
    const accounts = [
      { held: this.#unusedOf, brought: unused, shares: 1 },
      { held: this.#tinyUnusedOf, brought: tiny, shares: ChunkMergePlan.tinyShares },
    ];
    for (const { held, brought, shares } of accounts)
      for (const [moment, bytes] of brought)
        if ((held.get(moment) ?? 0) + bytes > this.#limitOf(moment) * shares) return false;
    for (const { held, brought } of accounts)
      for (const [moment, bytes] of brought) held.set(moment, (held.get(moment) ?? 0) + bytes);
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
