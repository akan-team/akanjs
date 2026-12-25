# `akanjs/server/lifecycle/hostPlatform`

Generated from the declaration emit by `bun run api:report`. Do not edit it by hand.

```ts
export declare const gitTarOptions: (platform?: NodeJS.Platform) => string[];

export declare const hasPosixSignals: (platform?: NodeJS.Platform) => boolean;

export declare const isPlainShellWord: (word: string, platform?: NodeJS.Platform) => boolean;

export declare const keepsModeBits: (platform?: NodeJS.Platform) => boolean;

export declare const shellWord: (word: string, platform?: NodeJS.Platform) => string;

export declare const system32Path: (...parts: string[]) => string;

export declare const tarCommand: (platform?: NodeJS.Platform) => string;

export declare const treeKillCommand: (pid: number) => string[];
```
