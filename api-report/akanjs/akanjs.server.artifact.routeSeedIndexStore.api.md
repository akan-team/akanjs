# `akanjs/server/artifact/routeSeedIndexStore`

Generated from the declaration emit by `bun run api:report`. Do not edit it by hand.

```ts
/** @internal */
export interface MatchedRoute {
    entry: RouteSeedEntry;
    params: Record<string, string>;
}

/** @internal */
export declare const ROUTE_SEED_INDEX_JSON = "route-seed-index.json";

/** @internal */
export interface RouteSeedEntry {
    routeId: string;
    pattern: string;
    seeds: string[];
}

/** @internal */
export interface RouteSeedIndex {
    entries: RouteSeedEntry[];
    globalLayoutFiles: string[];
}

/** @internal */
export declare class RouteSeedIndexStore {
    static load(artifactDir: string): Promise<RouteSeedIndex>;
    static normalize(index: SerializedRouteSeedIndex, artifactDir: string): RouteSeedIndex;
    static match(pathname: string, entries: RouteSeedEntry[]): MatchedRoute | null;
    static matchPrefix(pathname: string, entries: RouteSeedEntry[]): MatchedRoute | null;
}

/** @internal */
export type SerializedRouteSeedEntry = Pick<RouteSeedEntry, "routeId"> & Partial<Pick<RouteSeedEntry, "pattern" | "seeds">>;

/** @internal */
export interface SerializedRouteSeedIndex {
    entries: SerializedRouteSeedEntry[];
    globalLayoutFiles?: string[];
}
```
