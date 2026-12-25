# `akanjs/client/native/schedule`

Generated from the declaration emit by `bun run api:report`. Do not edit it by hand.

```ts
export interface ScheduleApi {
    list(): Promise<{
        schedules: ScheduleState[];
    }>;
}

export interface ScheduleState {
    name: string;
    every: number;
    charging: boolean;
    last?: number;
}

export declare const schedule: import("akanjs/client/native.ts").Plugin<ScheduleApi, Record<never, never>>;
```
