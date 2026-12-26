# `akanjs/client/native/track`

Generated from the declaration emit by `bun run api:report`. Do not edit it by hand.

```ts
export interface TrackApi {
    start(options: TrackOptions): Promise<void>;
    stop(): Promise<void>;
    getState(): Promise<TrackState>;
    points(options?: TrackPointsOptions): Promise<{
        points: TrackPoint[];
    }>;
}

export interface TrackEvents {
    point: TrackPoint;
}

export interface TrackOptions {
    title: string;
    distance?: number;
    append?: boolean;
}

export interface TrackPoint {
    latitude: number;
    longitude: number;
    accuracy: number;
    altitude: null | number;
    altitudeAccuracy: null | number;
    heading: null | number;
    speed: null | number;
    timestamp: number;
}

export interface TrackPointsOptions {
    after?: number;
    limit?: number;
}

export interface TrackState {
    recording: boolean;
    since?: number;
    count: number;
}

export declare const track: import("akanjs/client/native.ts").Plugin<TrackApi, TrackEvents>;
```
