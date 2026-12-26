import type { RouteCacheInvalidation, RouteCacheMetadata } from "./cachePolicy";

export interface RouteCacheSite {
  locales: readonly string[];
  basePaths: readonly string[];
}

type DropMatcher = (page: RouteCacheMetadata) => boolean;

interface DroppableCache {
  invalidate(matches: (key: string, page: RouteCacheMetadata) => boolean): number;
}

/** Takes pages out of a server's page caches, and keeps out a render that began before they were taken. */
export class RouteCacheDrops {
  //? A render that outlasts this many drops counts as dropped, whatever they named.
  static readonly #remembered = 256;
  readonly #siteOf: () => RouteCacheSite;
  readonly #recent: DropMatcher[] = [];
  #count = 0;

  constructor(siteOf: () => RouteCacheSite = () => ({ locales: [], basePaths: [] })) {
    this.#siteOf = siteOf;
  }

  /** Read when a render begins, and handed to `dropped` when it is to be stored. */
  get count() {
    return this.#count;
  }

  /** One that names no tag and no path takes every page. */
  drop(invalidation: RouteCacheInvalidation, ...caches: DroppableCache[]) {
    const matches = this.#matcherOf(invalidation);
    this.#count += 1;
    this.#recent.push(matches);
    if (this.#recent.length > RouteCacheDrops.#remembered) this.#recent.shift();
    for (const cache of caches) cache.invalidate((_key, page) => matches(page));
  }

  dropped(page: RouteCacheMetadata, since: number): boolean {
    const missed = this.#count - since;
    if (missed > this.#recent.length) return true;
    return this.#recent.slice(this.#recent.length - missed).some((matches) => matches(page));
  }

  #matcherOf({ tags = [], paths = [] }: RouteCacheInvalidation): DropMatcher {
    if (!tags.length && !paths.length) return () => true;
    const names = new Set(tags);
    const places = paths.map((path) => RouteCacheDrops.#segmentsOf(path));
    return (page) =>
      !!page.tags?.some((tag) => names.has(tag)) ||
      (places.length > 0 &&
        this.#placesOf(page).some((segments) =>
          places.some((place) => place.every((segment, idx) => segment === segments[idx])),
        ));
  }

  /** Every way a drop may name the page: as routed, without its language, without its base path, by its route. */
  #placesOf({ pathname, routeId }: RouteCacheMetadata): string[][] {
    const { locales, basePaths } = this.#siteOf();
    const routed = RouteCacheDrops.#segmentsOf(pathname);
    const [first = "", ...rest] = routed;
    const path = locales.includes(first) ? rest : routed;
    return [
      routed,
      path,
      ...(basePaths.includes(path[0] ?? "") ? [path.slice(1)] : []),
      ...(routeId ? [RouteCacheDrops.#segmentsOf(routeId)] : []),
    ];
  }

  static #segmentsOf(path: string): string[] {
    const [pathname = ""] = path.split(/[?#]/, 1);
    return pathname.split("/").filter(Boolean).map(RouteCacheDrops.#decoded);
  }

  //? A URL writes `한글` percent-encoded and a service names it as it is stored.
  static #decoded(segment: string): string {
    try {
      return decodeURIComponent(segment);
    } catch {
      return segment;
    }
  }
}
