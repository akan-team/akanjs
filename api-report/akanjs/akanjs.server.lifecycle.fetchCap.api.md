# `akanjs/server/lifecycle/fetchCap`

Generated from the declaration emit by `bun run api:report`. Do not edit it by hand.

```ts
/** @internal */
export declare class FetchCap {
    static readonly key = "BUN_CONFIG_MAX_HTTP_REQUESTS";
    static readonly most = 65535;
    static held(env?: Env): number;
    static handed(env?: Env): {
        [FetchCap.key]: string;
    };
    static restartWith(cap: string, proc?: NodeJS.Process): void;
}
```

## Referenced, not exported

The declarations above name these, and no entry point exports them.

```ts
type Env = Record<string, string | undefined>;
```
