# `akanjs/server/lifecycle/listenPort`

Generated from the declaration emit by `bun run api:report`. Do not edit it by hand.

```ts
/** @internal */
export declare class ListenPort {
    static readonly standard = 8282;
    static readonly highest = 65535;
    static of(set: number | string | undefined, unset: number): number;
    static isOne(port: number): boolean;
    static wsBaseOf(port: number): number;
    static wsOf(base: number, idx: number): number;
}
```
