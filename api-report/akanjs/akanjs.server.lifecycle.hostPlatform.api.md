# `akanjs/server/lifecycle/hostPlatform`

Generated from the declaration emit by `bun run api:report`. Do not edit it by hand.

```ts
/** @internal */
export declare const gitTarOptions: (platform?: NodeJS.Platform) => string[];

/** @internal */
export declare const hasPosixSignals: (platform?: NodeJS.Platform) => boolean;

/** @internal */
export declare const isPlainShellWord: (word: string, platform?: NodeJS.Platform) => boolean;

/** @internal */
export declare const keepsModeBits: (platform?: NodeJS.Platform) => boolean;

/** @internal */
export declare const shellWord: (word: string, platform?: NodeJS.Platform) => string;

/** @internal */
export declare const system32Path: (...parts: string[]) => string;

/** @internal */
export declare const tarCommand: (platform?: NodeJS.Platform) => string;

/** @internal */
export declare const treeKillCommand: (pid: number) => string[];
```
