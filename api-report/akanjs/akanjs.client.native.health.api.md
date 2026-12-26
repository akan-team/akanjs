# `akanjs/client/native/health`

Generated from the declaration emit by `bun run api:report`. Do not edit it by hand.

```ts
export interface Health extends Omit<Plugin<HealthApi>, "readDaily" | "readSamples" | "writeSamples"> {
    requestAccess(options?: CallOptions): Promise<void>;
    readDaily<T extends HealthDailyType>(options: {
        type: T;
        from: string;
        to: string;
    }, call?: CallOptions): Promise<{
        days: HealthDays[T][];
    }>;
    readSamples<T extends HealthType>(options: {
        type: T;
        from: number;
        to: number;
        limit?: number;
    }, call?: CallOptions): Promise<{
        samples: HealthSamples[T][];
        more: boolean;
    }>;
    writeSamples<T extends HealthWriteType>(options: {
        type: T;
        samples: HealthWrites[T][];
    }, call?: CallOptions): Promise<void>;
}

export interface HealthApi {
    requestAccess(): Promise<void>;
    readDaily(options: {
        type: HealthDailyType;
        from: string;
        to: string;
    }): Promise<{
        days: RawDay[];
    }>;
    readSamples(options: {
        type: HealthType;
        from: number;
        to: number;
        limit: number;
    }): Promise<{
        samples: RawSample[];
        more: boolean;
    }>;
    writeSamples(options: {
        type: HealthWriteType;
        samples: RawWrite[];
    }): Promise<void>;
}

export type HealthDailyType = "heartRate" | "steps" | "weight";

export interface HealthDays {
    steps: {
        day: string;
        steps: number;
    };
    heartRate: {
        day: string;
        averageBpm: number;
        minBpm: number;
        maxBpm: number;
    };
    weight: {
        day: string;
        averageKg: number;
        minKg: number;
        maxKg: number;
    };
}

export interface HealthSamples {
    steps: HealthSample & {
        steps: number;
    };
    heartRate: HealthSample & {
        bpm: number;
    };
    weight: HealthSample & {
        kg: number;
    };
    sleep: HealthSample & {
        stage: SleepStage;
    };
    workouts: HealthSample & {
        activity: WorkoutActivity;
        meters: null | number;
    };
}

export type HealthType = "heartRate" | "sleep" | "steps" | "weight" | "workouts";

export type HealthWriteType = "weight" | "workouts";

export interface HealthWrites {
    weight: {
        key: string;
        start: number;
        kg: number;
    };
    workouts: {
        key: string;
        start: number;
        end: number;
        activity: WorkoutActivity;
        meters?: number;
    };
}

export interface RawDay {
    day: string;
    value: number;
    min?: number;
    max?: number;
}

export interface RawSample {
    id: string;
    start: number;
    end: number;
    source: string;
    own: boolean;
    key?: string;
    value?: number;
    stage?: SleepStage;
    activity?: WorkoutActivity;
    meters?: number;
}

export interface RawWrite {
    key: string;
    start: number;
    end: number;
    kg?: number;
    activity?: WorkoutActivity;
    meters?: number;
}

export type SleepStage = "asleep" | "awake" | "deep" | "inBed" | "light" | "rem";

export type WorkoutActivity = "badminton" | "basketball" | "cycling" | "dancing" | "elliptical" | "golf" | "hiit" | "hiking" | "other" | "pilates" | "rowing" | "running" | "soccer" | "stairs" | "strength" | "swimming" | "tennis" | "walking" | "yoga";

export declare const health: Health;
```

## Referenced, not exported

The declarations above name these, and no entry point exports them.

```ts
interface CallOptions {
    signal?: AbortSignal;
}

interface HealthSample {
    id: string;
    start: number;
    end: number;
    source: string;
    own: boolean;
    key: null | string;
}
```
