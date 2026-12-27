# `akanjs/client/native/incoming`

Generated from the declaration emit by `bun run api:report`. Do not edit it by hand.

```ts
/** @internal */
export declare const INCOMING_STORAGE_KEY = "akan:incoming";

export interface IncomingApi {
    list(): Promise<IncomingList>;
    done(args: {
        id: string;
    }): Promise<void>;
    takeArrived(): Promise<{
        count: number;
    }>;
    setTargets(args: {
        targets: IncomingTarget[];
    }): Promise<void>;
}

export interface IncomingEvents {
    changed: Record<string, never>;
}

export interface IncomingFile extends FileRef {
    name: string;
    document?: ReadDocument;
}

export interface IncomingItem {
    id: string;
    kind: IncomingKind;
    at: number;
    title?: string;
    text?: string;
    url?: string;
    target?: string;
    files: IncomingFile[];
    skipped: SkippedPart[];
}

export type IncomingKind = "open" | "share";

export interface IncomingList {
    items: IncomingItem[];
    receiving: number;
}

export interface IncomingTarget {
    id: string;
    title: string;
    icon?: string;
}

/** @internal */
export interface SharedText {
    text?: string;
    url?: string;
}

export type SkipReason = "count" | "size" | "type" | "unreadable";

export interface SkippedPart {
    name: string;
    reason: SkipReason;
}

export declare const incoming: import("akanjs/client/native.ts").Plugin<IncomingApi, IncomingEvents>;

/** @internal */
export declare const splitSharedText: (shared: string) => SharedText;
```

## Referenced, not exported

The declarations above name these, and no entry point exports them.

```ts
interface FileRef {
    url: string;
    mime: string;
    size: number;
}
```
