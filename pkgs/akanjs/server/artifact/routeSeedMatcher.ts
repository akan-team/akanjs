import { compareRouteSpecificity, matchPageParts, routeParts } from "../../common/routeConvention";
import { isServedLang } from "../shared/servedLang";
import type { MatchedRoute, RouteSeedEntry } from "./routeSeedIndexStore";

interface CompiledEntry {
  entry: RouteSeedEntry;
  parts: string[];
}

// Every page request matches its pathname against the whole index, so the patterns are split once per index instead
// of once per entry per request. A dev rebuild hands over a new `entries` array, which compiles a new matcher.
export class RouteSeedMatcher {
  static readonly #byEntries = new WeakMap<RouteSeedEntry[], RouteSeedMatcher>();

  static of(entries: RouteSeedEntry[]): RouteSeedMatcher {
    const cached = RouteSeedMatcher.#byEntries.get(entries);
    if (cached && cached.#size === entries.length) return cached;
    const matcher = new RouteSeedMatcher(entries);
    RouteSeedMatcher.#byEntries.set(entries, matcher);
    return matcher;
  }

  readonly #size: number;
  readonly #bySpecificity: CompiledEntry[];

  constructor(entries: RouteSeedEntry[]) {
    this.#size = entries.length;
    this.#bySpecificity = entries
      .map((entry) => ({ entry, parts: routeParts(entry.pattern) }))
      .sort((a, b) => compareRouteSpecificity(a.entry.pattern, b.entry.pattern));
  }

  match(pathname: string): MatchedRoute | null {
    const pathParts = routeParts(pathname);
    const matched = this.#first(pathParts, (parts) => parts.length === pathParts.length);
    return matched && isServedLang(matched.params.lang) ? matched : null;
  }

  matchPrefix(pathname: string): MatchedRoute | null {
    return this.#first(routeParts(pathname), () => true);
  }

  #first(pathParts: string[], isCandidate: (parts: string[]) => boolean): MatchedRoute | null {
    for (const { entry, parts } of this.#bySpecificity) {
      if (!isCandidate(parts)) continue;
      const params = matchPageParts(parts, pathParts);
      if (params) return { entry, params };
    }
    return null;
  }
}
