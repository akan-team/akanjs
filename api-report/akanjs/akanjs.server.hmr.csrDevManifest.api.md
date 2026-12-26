# `akanjs/server/hmr/csrDevManifest`

Generated from the declaration emit by `bun run api:report`. Do not edit it by hand.

```ts
/** @internal */
export declare const CSR_DEV_APP_FILE = "app.js";

/** @internal */
export declare const CSR_DEV_ARMED_ENV = "AKAN_DEV_CSR_ARMED";

/** @internal */
export declare const CSR_DEV_DIRNAME = "csr-dev";

/** @internal */
export declare const CSR_DEV_KEPT_PATCHES = 40;

/** @internal */
export declare const CSR_DEV_MANIFEST_FILE = "manifest.json";

/** @internal */
export declare const CSR_DEV_PATCHING_MARKER = ".patching";

/** @internal */
export declare const CSR_DEV_ROUTE_PREFIX = "/_akan/csr-dev/";

/** @internal */
export interface CsrDevLayout {
    lineCount: number;
    modules: [
        id: string,
        line: number
    ][];
}

/** @internal */
export interface CsrDevManifest {
    version: 1;
    generation: number;
    appGeneration?: number;
    vendorFile: string;
    entries: Record<string, string>;
    epoch?: number;
}

/** @internal */
export declare const SSR_DEV_CHUNK = "ssr-dev";

/** @internal */
export declare const SSR_DEV_DIRNAME = "ssr-dev";

/** @internal */
export declare const SSR_DEV_ID_PREFIX = "ssr-dev:";

/** @internal */
export declare const SSR_DEV_ROUTE_PREFIX = "/_akan/ssr-dev/";

/** @internal */
export declare const appGenerationOf: (manifest: CsrDevManifest) => number;

/** @internal */
export declare const csrDevModuleFile: (id: string, extension: ".js" | ".js.map") => string;
```
