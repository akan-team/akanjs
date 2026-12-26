# `akanjs/common/facetBarrel.ts`

Generated from the declaration emit by `bun run api:report`. Do not edit it by hand.

```ts
/** @internal */
export declare const barrelFacetDirs: readonly [
    "ui",
    "webkit",
    "srvkit",
    "common",
    "plugin"
];

/** @internal */
export declare const compareExportNames: (a: string, b: string) => number;

/** @internal */
export declare const facetBarrelNamesOf: (facet: string, files: string[], dirs: string[]) => string[];

/** @internal */
export declare const facetBarrelOf: (facet: string, files: string[], dirs: string[]) => string;

/** @internal */
export declare const isFacetFolderIndex: (file: string) => boolean;
```
