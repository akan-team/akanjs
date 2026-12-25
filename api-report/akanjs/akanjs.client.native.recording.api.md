# `akanjs/client/native/recording`

Generated from the declaration emit by `bun run api:report`. Do not edit it by hand.

```ts
export interface RecordingApi {
    begin(options: RecordingOptions): Promise<void>;
    end(): Promise<void>;
}

export interface RecordingOptions {
    title: string;
}

export declare const recording: import("akanjs/client/native.ts").Plugin<RecordingApi, Record<never, never>>;
```
