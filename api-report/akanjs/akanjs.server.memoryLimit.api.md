# `akanjs/server/memoryLimit`

Generated from the declaration emit by `bun run api:report`. Do not edit it by hand.

```ts
/** @internal */
export declare class MemoryLimit {
    static parsePositiveIntEnv(name: string): null | number;
    static parseBytesEnv(name: string): null | number;
    static readCgroupBytes(): null | number;
    static resolveMaxRssBytes({ megabytesEnv, bytesEnv, limitFraction, fallbackBytes, sharers, }: {
        megabytesEnv: string;
        bytesEnv: string;
        limitFraction: number;
        fallbackBytes: null | number;
        sharers?: number;
    }): null | number;
}
```
