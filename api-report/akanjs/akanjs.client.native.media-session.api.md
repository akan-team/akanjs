# `akanjs/client/native/media-session`

Generated from the declaration emit by `bun run api:report`. Do not edit it by hand.

```ts
export interface MediaSessionAction {
    action: MediaSessionActionName;
    seekTime?: number;
}

export type MediaSessionActionName = "nexttrack" | "pause" | "play" | "previoustrack" | "seekbackward" | "seekforward" | "seekto" | "stop";

export interface MediaSessionApi {
    update(state: MediaSessionState): Promise<void>;
    stop(): Promise<void>;
}

export interface MediaSessionEvents {
    action: MediaSessionAction;
}

export interface MediaSessionState {
    playing: boolean;
    title: string;
    artist: string;
    album: string;
    artwork?: string;
    actions: MediaSessionActionName[];
    duration?: number;
    position: number;
    rate: number;
}

export declare const mediaSession: import("akanjs/client/native.ts").Plugin<MediaSessionApi, MediaSessionEvents>;
```
