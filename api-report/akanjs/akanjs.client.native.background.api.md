# `akanjs/client/native/background`

Generated from the declaration emit by `bun run api:report`. Do not edit it by hand.

```ts
export interface Background extends Omit<Plugin<BackgroundApi>, "run"> {
    run(kind: string, event?: object | string, call?: CallOptions): Ran;
    run(args: RunArgs, call?: CallOptions): Ran;
}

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

export declare const background: Background;
```

## Referenced, not exported

The declarations above name these, and no entry point exports them.

```ts
interface CallOptions {
    signal?: AbortSignal;
}

type Ran = ReturnType<BackgroundApi["run"]>;

type RunArgs = Parameters<BackgroundApi["run"]>[0];
```
