# `akanjs/client/native/background`

Generated from the declaration emit by `bun run api:report`. Do not edit it by hand.

```ts
export interface BackgroundApi {
    task(): Promise<{
        task?: BackgroundTask;
    }>;
    done(args: {
        id: string;
        outcome: BackgroundOutcome;
    }): Promise<void>;
    run(args: {
        kind: string;
        name?: string;
        data?: Record<string, unknown>;
    }): Promise<{
        outcome: BackgroundOutcome;
        ms: number;
    }>;
}

export type BackgroundOutcome = "failed" | "new" | "none";

export interface BackgroundTask {
    id: string;
    kind: string;
    name?: string;
    data: Record<string, unknown>;
    limit: number;
}

export declare const background: import("akanjs/client/native.ts").Plugin<BackgroundApi, Record<never, never>>;
```
