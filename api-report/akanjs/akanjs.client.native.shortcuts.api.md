# `akanjs/client/native/shortcuts`

Generated from the declaration emit by `bun run api:report`. Do not edit it by hand.

```ts
export interface Shortcut {
    id: string;
    title: string;
    url: string;
    icon?: ShortcutIcon;
}

export interface ShortcutIcon {
    symbol?: string;
}

export interface ShortcutsApi {
    set(args: {
        shortcuts: Shortcut[];
    }): Promise<void>;
}

export declare const shortcuts: import("akanjs/client/native.ts").Plugin<ShortcutsApi, Record<never, never>>;
```
