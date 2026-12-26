# `akanjs/common/routeConvention.ts`

Generated from the declaration emit by `bun run api:report`. Do not edit it by hand.

```ts
/** @internal */
export declare const GENERATED_ROOT_LAYOUT_EXPORTS: ReadonlySet<string>;

/** @internal */
export declare const LAYOUT_ROUTE_EXPORTS: ReadonlySet<string>;

/** @internal */
export declare const PAGE_ROUTE_EXPORTS: ReadonlySet<string>;

/** @internal */
export interface ParsedRouteModuleKey {
    key: string;
    kind: RouteModuleKind;
    routeSegments: string[];
    moduleSegments: string[];
    sourceRouteSegments: string[];
    ext: string;
    leaf: string;
    pattern: string;
    isInternalRootLayout: boolean;
}

/** @internal */
export declare const RESERVED_ROUTE_CONFIG_EXPORTS: ReadonlySet<string>;

/** @internal */
export declare const ROOT_LAYOUT_ROUTE_EXPORTS: ReadonlySet<string>;

/** @internal */
export type RouteModuleKind = "layout" | "overrides" | "page";

/** @internal */
export interface ValidatePageSourceFileOptions {
    filePath?: string;
}

/** @internal */
export interface ValidateSubRoutePageKeyOptions {
    appName?: string;
    filePath?: string;
}

/** @internal */
export declare function assertUniqueRoutePatterns(entries: {
    key: string;
    pattern: string;
}[]): void;

/** @internal */
export declare function compareRouteSpecificity(a: string, b: string): number;

/** @internal */
export declare const decodeRouteParam: (segment: string) => null | string;

/** @internal */
export declare const encodeRoutePath: (path: string) => string;

/** @internal */
export declare const encodeRouteSegment: (segment: string) => string;

/** @internal */
export declare function getPageSourceFileViolation(filePath: string): null | string;

/** @internal */
export declare function getRouteExports(kind: "layout" | "page", { rootLayout }?: {
    rootLayout?: boolean | undefined;
}): ReadonlySet<string>;

/** @internal */
export declare function isRouteSourceFile(filePath: string): boolean;

/** @internal */
export declare const isSameRouteSegment: (segment: string, requested: string) => boolean;

/** @internal */
export declare const matchPageParts: (patternParts: readonly string[], pathParts: readonly string[], decode?: Parameters<typeof matchParts>[2]) => Record<string, string> | null;

/** @internal */
export declare function matchParts(patternParts: readonly string[], pathParts: readonly string[], decode?: (value: string) => null | string): Record<string, string> | null;

/** @internal */
export declare function matchRoutePattern(pattern: string, pathname: string): Record<string, string> | null;

/** @internal */
export declare function matchRoutePrefix(pattern: string, pathname: string): Record<string, string> | null;

/** @internal */
export declare function normalizeRoutePattern(segments: string[]): string;

/** @internal */
export declare function parseRouteModuleKey(key: string): ParsedRouteModuleKey;

/** @internal */
export declare const routeParts: (pathOrPattern: string) => string[];

/** @internal */
export declare function routeSegmentToPatternPart(segment: string): string;

/** @internal */
export declare function routeSegmentToTreePath(segment: string): string;

/** @internal */
export declare function tryParseRouteModuleKey(key: string): ParsedRouteModuleKey | null;

/** @internal */
export declare function validatePageSourceFile(filePath: string, options?: ValidatePageSourceFileOptions): boolean;

/** @internal */
export declare function validateSubRoutePageKey(key: string, basePaths: Iterable<string>, options?: ValidateSubRoutePageKeyOptions): void;
```
